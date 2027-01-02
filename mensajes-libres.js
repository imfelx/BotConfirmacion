const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { numero, textoMensaje } = require('./util');

const FORMATOS = new Set(['.jpg','.jpeg','.png','.webp','.gif','.mp4','.mp3','.ogg','.m4a','.wav','.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx','.txt','.zip']);
const IMAGEN_VIDEO = new Set(['.jpg','.jpeg','.png','.webp','.gif','.mp4']);
const AUDIO = new Set(['.mp3','.ogg','.m4a','.wav']);
const MAX_BYTES = 20 * 1024 * 1024;
const autorizado = c => c?.autorizado === true && c.estado !== 'Baja';
const fecha = () => new Date().toISOString();

function inicioModoLibre(c) {
  const actual = Date.parse(c.mensajeLibreDesde);
  const invitacion = Date.parse(c.intento || c.envio);
  return Number.isFinite(actual) && (!Number.isFinite(invitacion) || actual >= invitacion) ? actual : null;
}

function seleccionarDestinatarios(lista, grupo, numeros = '') {
  const estados = {
    2: ['Confirmado'],
    3: ['No asistirá'],
    4: ['Pendiente de respuesta', 'Revisar respuesta'],
    5: ['Por enviar']
  };
  const especificos = new Set(numeros.split(/[,;\n]+/).map(numero).filter(Boolean));
  return lista.filter(c => autorizado(c) &&
    (grupo === '1' || grupo === '6' && especificos.has(c.telefono) || estados[grupo]?.includes(c.estado)));
}

function prepararArchivo(carpeta, nombre, MessageMedia) {
  if (!nombre) return null;
  if (path.basename(nombre) !== nombre || nombre === '.' || nombre === '..') throw Error('Escribe solo el nombre del archivo en datos/adjuntos.');
  const base = fs.realpathSync(carpeta);
  const archivo = fs.realpathSync(path.join(base, nombre));
  if (path.dirname(archivo) !== base) throw Error('El archivo debe estar dentro de datos/adjuntos.');
  const extension = path.extname(archivo).toLowerCase();
  if (!FORMATOS.has(extension)) throw Error('Formato de archivo no admitido.');
  const stat = fs.statSync(archivo);
  if (!stat.isFile() || stat.size > MAX_BYTES || stat.size === 0) throw Error('El archivo debe existir, tener contenido y pesar como máximo 20 MB.');
  const media = MessageMedia.fromFilePath(archivo);
  const huella = createHash('sha256').update(media.data).digest('hex');
  return { media, huella, nombre, extension, tipo: IMAGEN_VIDEO.has(extension) ? 'visual' : AUDIO.has(extension) ? 'audio' : 'documento' };
}

function crearDestinatarios(lista, texto, archivo) {
  return Object.fromEntries(lista.map(c => [c.telefono, {
    partes: {
      ...(texto && archivo?.tipo !== 'visual' ? { texto: 'Pendiente' } : {}),
      ...(archivo ? { archivo: 'Pendiente' } : {})
    }
  }]));
}
function estadoRegistro(registro) {
  const partes = Object.values(registro.partes);
  if (partes.every(p => p === 'Enviado')) return 'Enviado';
  if (partes.some(p => p === 'Revisar envío' || p === 'En proceso')) return 'Revisar envío';
  if (partes.some(p => p === 'Pendiente')) return 'Pendiente';
  return partes.includes('Sin WhatsApp') ? 'Sin WhatsApp' : 'Excluido';
}
function recuperarInterrumpidos(campanas) {
  for (const campana of campanas) {
    for (const registro of Object.values(campana.destinatarios)) {
      for (const parte of Object.keys(registro.partes)) {
        if (registro.partes[parte] === 'En proceso') registro.partes[parte] = 'Revisar envío';
      }
    }
  }
}

function crearMensajesLibres(ctx) {
  const { db, save, ask, confirmar, clientes, conectado, obtenerChat, client, dir, MessageMedia, ExcelJS } = ctx;
  const carpeta = path.join(dir, 'adjuntos');
  fs.mkdirSync(carpeta, { recursive: true });
  const campanas = () => db.campanasLibres ??= [];
  recuperarInterrumpidos(campanas());
  save();

  let colaCampanas = Promise.resolve();
  function ejecutarCampana(campana, archivo) {
    const tarea = colaCampanas.then(() => ejecutarCampanaInterna(campana, archivo));
    colaCampanas = tarea.catch(console.error);
    return tarea;
  }
  async function ejecutarCampanaInterna(campana, archivo) {
    for (const [telefono, registro] of Object.entries(campana.destinatarios)) {
      if (!conectado()) break;
      if (estadoRegistro(registro) !== 'Pendiente') continue;
      const c = db.clientes[telefono];
      if (!autorizado(c)) {
        for (const p of Object.keys(registro.partes)) if (registro.partes[p] === 'Pendiente') registro.partes[p] = 'Excluido';
        save(); continue;
      }
      let chatId;
      try { chatId = await obtenerChat(c); }
      catch (e) { console.error('No se pudo verificar el chat:', telefono, e.message); break; }
      if (!conectado()) break;
      if (!chatId) {
        for (const p of Object.keys(registro.partes)) if (registro.partes[p] === 'Pendiente') registro.partes[p] = 'Sin WhatsApp';
        save(); continue;
      }
      c.chatId ||= chatId;
      for (const parte of Object.keys(registro.partes)) {
        if (!conectado() || !autorizado(c)) break;
        if (registro.partes[parte] !== 'Pendiente') continue;
        // Desde el primer envío libre, las respuestas de este chat no se interpretan
        // como respuestas de la invitación anterior (pero BAJA siempre se respeta).
        if (inicioModoLibre(c) === null) c.mensajeLibreDesde = fecha();
        registro.partes[parte] = 'En proceso';
        registro.fecha = fecha();
        save();
        try {
          const texto = textoMensaje(campana.texto, c.nombre);
          let enviado;
          if (parte === 'texto') {
            enviado = await client.sendMessage(chatId, texto);
          } else {
            const opciones = archivo.tipo === 'visual'
              ? { caption: texto }
              : archivo.tipo === 'documento' ? { sendMediaAsDocument: true } : {};
            enviado = await client.sendMessage(chatId, archivo.media, opciones);
          }
          registro.partes[parte] = 'Enviado';
          if (enviado?.id?._serialized) (registro.ids ??= {})[parte] = enviado.id._serialized;
          if (Number.isInteger(enviado?.ack)) (registro.acks ??= {})[parte] = enviado.ack;
          console.log('Enviado:', telefono, '—', parte);
        } catch (e) {
          registro.partes[parte] = 'Revisar envío';
          registro.error = String(e.message || e);
          console.error('Envío incierto; no se repetirá automáticamente:', telefono, registro.error);
          save(); return;
        }
        save();
      }
    }
  }
  async function enviar() {
    const nombre = (await ask('Nombre del envío (ej. ofertas-enero): ')).trim();
    if (!nombre) return console.log('Envío cancelado.');
    let campana = campanas().find(x => x.nombre.toLowerCase() === nombre.toLowerCase());
    let archivo = null;
    if (campana) {
      if (campana.programacion?.estado === 'Programada' || campana.programacion?.estado === 'Enviando' || campana.programacion?.estado === 'Cancelada') return console.log('Administra esta campaña desde el panel CRM.');
      if (campana.archivo) {
        archivo = prepararArchivo(carpeta, campana.archivo.nombre, MessageMedia);
        if (archivo.huella !== campana.archivo.huella) throw Error('El archivo cambió. Crea otro nombre de envío.');
      }
      console.log('Se retomará el envío anterior. No se repetirán partes ya enviadas ni inciertas.');
    } else {
      console.log('1. Todos los autorizados\n2. Confirmados\n3. No asistirán\n4. Pendientes o en revisión\n5. Por enviar\n6. Números específicos registrados');
      const grupo = (await ask('Grupo: ')).trim();
      if (!['1','2','3','4','5','6'].includes(grupo)) return console.log('Grupo inválido.');
      const numeros = grupo === '6' ? await ask('Números separados por coma: ') : '';
      const lista = seleccionarDestinatarios(clientes(), grupo, numeros);
      if (!lista.length) return console.log('No hay destinatarios autorizados en este grupo. Importa los números con la opción 1.');
      let texto = (await ask('Texto (ARCHIVO para cargar datos/mensaje-libre.txt, Enter para enviar solo adjunto): ')).trim();
      if (texto.toUpperCase() === 'ARCHIVO') texto = fs.readFileSync(path.join(dir, 'mensaje-libre.txt'), 'utf8').trim();
      console.log('Adjunta archivos en datos/adjuntos (máximo 20 MB).');
      const nombreArchivo = (await ask('Nombre del archivo (Enter si no hay): ')).trim();
      archivo = prepararArchivo(carpeta, nombreArchivo, MessageMedia);
      if (!texto && !archivo) return console.log('No hay texto ni archivo.');
      campana = { nombre, fecha: fecha(), texto, archivo: archivo ? { nombre: archivo.nombre, huella: archivo.huella, tipo: archivo.tipo } : null,
        destinatarios: crearDestinatarios(lista, texto, archivo) };
    }
    const pendientes = Object.entries(campana.destinatarios).filter(([tel,r])=>estadoRegistro(r)==='Pendiente' && autorizado(db.clientes[tel]));
    if (!pendientes.length) return console.log('No hay destinatarios nuevos pendientes en este envío.');
    console.log('\nVista previa:\n' + (campana.texto || '(sin texto)'));
    if (archivo) console.log('Adjunto:', archivo.nombre, '| tipo:', archivo.tipo, archivo.tipo!=='visual' && campana.texto ? '| texto separado' : '');
    console.log('Destinatarios autorizados pendientes:', pendientes.length);
    console.log('Los destinatarios de mensajes libres dejan de clasificarse automáticamente para la invitación anterior.');
    if (!await confirmar('Confirma que autorizaron recibir ESTE contenido. Escribe SI: ', 'SI')) return;
    if (!await confirmar('Escribe ENVIAR para iniciar: ', 'ENVIAR')) return;
    if (!campanas().includes(campana)) { campanas().push(campana); save(); }
    await ejecutarCampana(campana, archivo);
    resumenCampana(campana);
  }
  function resumenCampana(campana) {
    const stats = {};
    for (const r of Object.values(campana.destinatarios)) {
      const estado = estadoRegistro(r);
      stats[estado] = (stats[estado] || 0) + 1;
    }
    console.log('Envío:', campana.nombre);
    console.table(stats);
  }
  async function historial() {
    if (!campanas().length) return console.log('Todavía no hay envíos libres.');
    for (const campana of campanas()) resumenCampana(campana);
    const libro = new ExcelJS.Workbook();
    const hoja = libro.addWorksheet('Envíos libres');
    hoja.columns = [
      { header:'Envío', key:'campana', width:30 }, { header:'Teléfono', key:'telefono', width:20 },
      { header:'Estado', key:'estado', width:24 }, { header:'Texto', key:'texto',width:20 },
      { header:'Adjunto', key:'archivo',width:20 }, { header:'Fecha', key:'fecha',width:30 }
    ];
    for (const campana of campanas()) for (const [telefono,r] of Object.entries(campana.destinatarios)) {
      hoja.addRow({campana:campana.nombre,telefono,estado:estadoRegistro(r),texto:r.partes.texto||'',archivo:r.partes.archivo||'',fecha:r.fecha||''});
    }
    const destino=path.join(dir,'envios-libres.xlsx');
    await libro.xlsx.writeFile(destino);
    console.log('Reporte guardado:', destino);
  }
  return { enviar, historial, ejecutarCampana };
}
module.exports = { crearMensajesLibres, inicioModoLibre, seleccionarDestinatarios, prepararArchivo, crearDestinatarios, estadoRegistro, recuperarInterrumpidos };