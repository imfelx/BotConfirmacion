const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const ExcelJS = require('exceljs');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { numero, respuesta, textoMensaje } = require('./util');
const { crearMensajesLibres, inicioModoLibre } = require('./mensajes-libres');
const { crearCRM, iniciarPanel } = require('./crm');

const root = __dirname;
const dir = path.join(root, 'datos');
fs.mkdirSync(dir, { recursive: true });
const dbFile = path.join(dir, 'registro.json');
const db = fs.existsSync(dbFile) ? JSON.parse(fs.readFileSync(dbFile, 'utf8')) : { clientes: {} };
function save() {
  const temp = dbFile + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, dbFile);
}
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => rl.question(q);
const confirmar = async (pregunta, palabra) => (await ask(pregunta)).trim().toUpperCase() === palabra;
const clientes = () => Object.values(db.clientes);
const conectado = () => ready && !exit;
const invitado = c => !!(c.envio || c.intento);
const obtenerChat = async c => c.chatId || (await client.getNumberId(c.telefono))?._serialized;
function leerPlantilla(archivo, porDefecto) {
  const texto = fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8').trim() : porDefecto;
  if (!texto) throw new Error('El mensaje está vacío: ' + path.basename(archivo));
  return texto;
}
const client = new Client({
  authStrategy: new LocalAuth({ dataPath: path.join(root, '.wwebjs_auth') }),
  // Codespaces puede tardar más de 30 segundos en cargar WhatsApp Web.
  authTimeoutMs: 120000,
  puppeteer: { timeout: 120000, protocolTimeout: 180000, args: ['--disable-dev-shm-usage'] },
  // Evita reutilizar una versión HTML antigua sin borrar la sesión vinculada.
  webVersionCache: { type: 'none' }
});
let ready = false;
let started = false;
let exit = false;
let colaSeguimiento = Promise.resolve();
let colaRecuperacion = Promise.resolve();
const libres = crearMensajesLibres({ db, save, ask, confirmar, clientes, conectado, obtenerChat, client, dir, MessageMedia, ExcelJS });
const crmApi = crearCRM({db,save,client,dir,MessageMedia,libres,conectado,clientes,obtenerChat,exportarAsistencia:exportar});
const panel = iniciarPanel(crmApi);
const revisarEnvios = async () => { await crmApi.revisarProgramadas(); await crmApi.eventos.revisar(); };
const relojCRM = setInterval(() => revisarEnvios().catch(console.error), 15000);
relojCRM.unref();
client.on('message_ack', (m, ack) => crmApi.registrarAck(m, ack));

async function importar() {
  const file = (await ask('Archivo [clientes.txt o clientes.xlsx]: ')).trim() || 'clientes.txt';
  const full = path.resolve(root, file);
  let rows = [];
  if (file.toLowerCase().endsWith('.xlsx')) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(full);
    const s = book.worksheets[0];
    if (!s) throw new Error('Excel sin hojas.');
    const header = s.getRow(1).values.map(x => String(x ?? '').trim().toLowerCase());
    const ti = header.findIndex(x => ['telefono', 'teléfono', 'numero', 'número'].includes(x));
    const ni = header.indexOf('nombre');
    if (ti < 1) throw new Error('La primera fila necesita una columna Telefono.');
    s.eachRow((row, i) => { if (i > 1) rows.push([row.getCell(ti).text, ni > 0 ? row.getCell(ni).text : '']); });
  } else {
    rows = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(x => x.trim()).map(x => x.split(';', 2));
  }
  let added = 0, invalid = 0, dupe = 0;
  if (!await confirmar('¿Todos estos clientes autorizaron mensajes de asistencia? Escribe SI: ', 'SI')) return;
  for (const [tel, nombre] of rows) {
    const n = numero(tel);
    if (!n) { invalid++; continue; }
    if (db.clientes[n]) { dupe++; continue; }
    db.clientes[n] = { telefono: n, nombre: String(nombre || '').trim(), estado: 'Por enviar', autorizado: true };
    added++;
  }
  save();
  console.log('Importados:', added, '| inválidos:', invalid, '| existentes:', dupe);
}
const defaultMsg = '¡Hola, {nombre}! Estamos confirmando tu asistencia a nuestro evento.\n\nResponde 1 si asistirás o 2 si no podrás asistir.\nSi no deseas recibir mensajes, responde BAJA.\n¡Gracias!';
async function enviar() {
  const pending = clientes().filter(c => c.estado === 'Por enviar' && c.autorizado);
  if (!pending.length) return console.log('No hay clientes nuevos pendientes.');
  const messagePath = path.join(root, 'mensaje.txt');
  const plantilla = leerPlantilla(messagePath, defaultMsg);
  console.log('\nVista previa:\n' + textoMensaje(plantilla, pending[0].nombre));
  console.log('\nDestinatarios:', pending.length);
  if (!await confirmar('Escribe ENVIAR para confirmar el envío: ', 'ENVIAR')) return;
  for (const c of pending) {
    if (!conectado()) break;
    if (c.estado !== 'Por enviar' || !c.autorizado) continue;
    try {
      const id = await client.getNumberId(c.telefono);
      if (!id) { c.estado = 'Sin WhatsApp'; save(); continue; }
      if (c.estado !== 'Por enviar' || !c.autorizado) continue;
      c.chatId = id._serialized;
      c.estado = 'En proceso';
      c.intento = new Date().toISOString();
      save();
      const sent = await client.sendMessage(c.chatId, textoMensaje(plantilla, c.nombre));
      c.mensajeId = sent.id?._serialized || '';
      if (Number.isInteger(sent.ack)) c.ack = sent.ack;
      if (c.estado === 'En proceso') c.estado = 'Pendiente de respuesta';
      c.envio = new Date().toISOString();
      save();
      console.log('Enviado:', c.telefono);
    } catch (e) {
      if (c.estado === 'En proceso') c.estado = 'Revisar envío';
      else if (c.estado === 'Por enviar') c.estado = 'Error';
      c.error = String(e.message || e);
      save();
      console.log('Error:', c.telefono, c.error);
      break;
    }
  }
}

const mensajesSeguimiento = {
  'Confirmado': { archivo: 'respuesta-si.txt', texto: '¡Muchas gracias por confirmar su asistencia! Nos alegra contar con su presencia. ¡Le esperamos!' },
  'No asistirá': { archivo: 'respuesta-no.txt', texto: 'Gracias por informarnos. Esperamos contar con su presencia en una próxima ocasión.' }
};
function plantillaSeguimiento(estado) {
  const config = mensajesSeguimiento[estado];
  const archivo = path.join(dir, config.archivo);
  return leerPlantilla(archivo, config.texto);
}
function puedeResponder(c, estado = c.estado) {
  return c.autorizado === true && c.estado === estado && !!mensajesSeguimiento[estado] &&
    invitado(c) && !c.seguimientos?.[estado];
}
// Los envíos de seguimiento y ubicación comparten la misma cola y registro
// para impedir duplicados incluso cuando llegan varias respuestas juntas.
async function enviarRegistrado(c, { permitido, mensaje, registrar, etiqueta }) {
  if (!conectado() || !permitido()) return;
  try {
    const texto = mensaje();
    const chatId = await obtenerChat(c);
    if (!chatId || !conectado() || !permitido()) return;
    const registro = { resultado: 'En proceso', fecha: new Date().toISOString() };
    registrar(registro);
    save();
    try {
      const enviado = await client.sendMessage(chatId, texto);
      registro.resultado = 'Enviado';
      registro.mensajeId = enviado?.id?._serialized || '';
      if (Number.isInteger(enviado?.ack)) registro.ack = enviado.ack;
      console.log(etiqueta + ' enviado:', c.telefono);
    } catch (error) {
      registro.resultado = 'Revisar envío';
      registro.error = String(error.message || error);
      console.error(etiqueta + ' pendiente de revisión:', c.telefono, registro.error);
    }
    save();
  } catch (error) {
    console.error('No se pudo preparar ' + etiqueta.toLowerCase() + ':', error.message);
  }
}
function encolarEnvio(c, config) {
  colaSeguimiento = colaSeguimiento.then(() => enviarRegistrado(c, config)).catch(console.error);
  return colaSeguimiento;
}
function programarSeguimiento(c, estado = c.estado) {
  return encolarEnvio(c, {
    permitido: () => db.autoRespuesta && puedeResponder(c, estado),
    mensaje: () => textoMensaje(plantillaSeguimiento(estado), c.nombre),
    registrar: registro => { (c.seguimientos ??= {})[estado] = registro; },
    etiqueta: 'Agradecimiento (' + estado + ')'
  });
}
async function activarRespuestas() {
  const candidatos = clientes();
  // Recuperar respuestas textuales claras que la versión anterior marcó para revisión.
  let recuperados = 0;
  for (const c of candidatos) {
    if (c.estado !== 'Revisar respuesta' || !c.fechaRespuesta || !c.autorizado || !c.envio) continue;
    const estado = respuesta(c.texto);
    if (mensajesSeguimiento[estado]) { c.estado = estado; recuperados++; }
  }
  if (recuperados) save();
  const previos = candidatos.filter(c => puedeResponder(c));
  console.log('\nConfirmados: ' + plantillaSeguimiento('Confirmado'));
  console.log('No asistirán: ' + plantillaSeguimiento('No asistirá'));
  console.log('Clientes ya registrados sin agradecimiento del bot:', previos.length);
  console.log('Si ya agradeciste manualmente, el bot no puede saberlo.');
  if (!await confirmar('Escribe ACTIVAR para responder automáticamente a las nuevas respuestas: ', 'ACTIVAR')) return;
  db.autoRespuesta = true;
  save();
  if (previos.length && await confirmar('¿Enviar también a quienes ya respondieron? Escribe SI: ', 'SI')) {
    for (const c of previos) {
      if (!conectado() || !db.autoRespuesta) break;
      await programarSeguimiento(c);
    }
  }
  console.log('Respuestas automáticas activadas.');
}

function puedeEnviarUbicacion(c) {
  return c.autorizado === true && c.estado === 'Confirmado' && invitado(c) && !c.ubicacionEnvio;
}
function mensajeUbicacion(enlace) {
  return '¡Le compartimos la ubicación del evento! 📍\n\n' + enlace + '\n\n¡Le esperamos!';
}
function enlaceValido(valor) {
  try {
    const url = new URL(valor);
    return url.protocol === 'https:' && ['maps.app.goo.gl', 'www.google.com', 'maps.google.com', 'google.com'].includes(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}
function programarUbicacion(c) {
  return encolarEnvio(c, {
    permitido: () => db.autoUbicacion && enlaceValido(db.enlaceUbicacion) && puedeEnviarUbicacion(c),
    mensaje: () => mensajeUbicacion(db.enlaceUbicacion),
    registrar: registro => { c.ubicacionEnvio = registro; },
    etiqueta: 'Ubicación'
  });
}
async function activarUbicacion() {
  let enlace = db.enlaceUbicacion;
  if (!enlaceValido(enlace)) {
    enlace = (await ask('Pega el enlace de Google Maps de la ubicación: ')).trim();
    if (!enlaceValido(enlace)) return console.log('Enlace inválido. Usa un enlace HTTPS de Google Maps.');
  }
  console.log('\nVista previa:\n' + mensajeUbicacion(enlace));
  console.log('Confirmados sin envío de ubicación:', clientes().filter(puedeEnviarUbicacion).length);
  if (!await confirmar('Escribe ENVIAR para compartir la ubicación a los confirmados actuales y futuros: ', 'ENVIAR')) return;
  db.enlaceUbicacion = enlace;
  db.autoUbicacion = true;
  save();
  for (const c of clientes()) {
    if (!conectado() || !db.autoUbicacion) break;
    if (puedeEnviarUbicacion(c)) await programarUbicacion(c);
  }
  console.log('Ubicación automática activada para nuevas confirmaciones.');
}

function buscarRespuestaHistorica(mensajes, cliente) {
  const inicio = Date.parse(cliente.intento || cliente.envio);
  if (!Number.isFinite(inicio)) return null;
  const limite = Math.floor(inicio / 1000);
  const finLibre = inicioModoLibre(cliente);
  const fin = finLibre === null ? Infinity : Math.floor(finLibre / 1000);
  const ordenados = mensajes
    .filter(m => m && !m.fromMe && Number.isFinite(m.timestamp) && m.timestamp >= limite && m.timestamp < fin &&
      (m.type === 'chat' || !m.type))
    .sort((a, b) => a.timestamp - b.timestamp);
  let encontrada = null;
  for (const m of ordenados) {
    const estado = respuesta(m.body);
    if (estado === 'Revisar respuesta') continue;
    const candidata = { estado, texto: m.body, fecha: new Date(m.timestamp * 1000).toISOString() };
    if (estado === 'Baja') return candidata;
    encontrada = candidata;
  }
  return encontrada;
}
function estadoRecuperable(c) {
  return ['Revisar respuesta', 'Pendiente de respuesta'].includes(c.estado) && c.autorizado && invitado(c);
}
async function recuperarRespuestas(automatico = false, seleccion = null) {
  if (automatico && !db.autoRecuperacion) return;
  const pendientes = (seleccion || clientes()).filter(estadoRecuperable);
  if (!pendientes.length) { if (!automatico) console.log('No hay clientes en revisión ni pendientes de respuesta.'); return; }
  console.log('Revisando historial de', pendientes.length, 'clientes; no se enviarán mensajes.');
  const propuestas = [];
  let errores = 0;
  for (const c of pendientes) {
    if (!conectado() || (automatico && !db.autoRecuperacion)) break;
    const estadoAnterior = c.estado;
    const fechaAnterior = c.fechaRespuesta;
    const textoAnterior = c.texto;
    if (!estadoRecuperable(c)) continue;
    try {
      const chatId = await obtenerChat(c);
      if (!chatId) continue;
      const chat = await client.getChatById(chatId);
      const mensajes = await chat.fetchMessages({ limit: 100, fromMe: false });
      const resultado = buscarRespuestaHistorica(mensajes, c);
      if (resultado && estadoRecuperable(c) && c.estado === estadoAnterior &&
          c.fechaRespuesta === fechaAnterior && c.texto === textoAnterior) {
        propuestas.push({ c, resultado, estadoAnterior, fechaAnterior, textoAnterior });
      }
    } catch (e) {
      errores++;
      console.error('No se pudo revisar el historial:', c.telefono, e.message);
    }
  }
  if (!propuestas.length) return console.log('No se encontraron respuestas claras para recuperar. Errores:', errores);
  if (!automatico) console.table(propuestas.map(({c, resultado}) => ({
    telefono: c.telefono, nombre: c.nombre, estado: resultado.estado,
    respuesta: resultado.texto, fecha: resultado.fecha
  })));
  console.log('Propuestas:', propuestas.length, '| Sin propuesta:', pendientes.length - propuestas.length, '| Errores:', errores);
  if (!conectado() || (automatico && !db.autoRecuperacion)) return;
  if (!automatico && !await confirmar('Revisa la tabla. Escribe RECUPERAR para aplicar los cambios: ', 'RECUPERAR')) return;
  let aplicados = 0;
  for (const {c, resultado, estadoAnterior, fechaAnterior, textoAnterior} of propuestas) {
    if (!estadoRecuperable(c) || c.estado !== estadoAnterior ||
        c.fechaRespuesta !== fechaAnterior || c.texto !== textoAnterior) continue;
    c.ultimoTexto = c.texto;
    c.estado = resultado.estado;
    c.texto = resultado.texto;
    c.fechaRespuesta = resultado.fecha;
    if (resultado.estado === 'Baja') c.autorizado = false;
    aplicados++;
  }
  save();
  console.log(automatico ? 'Recuperados automáticamente:' : 'Recuperados:', aplicados, '| No se enviaron mensajes.');
  if (!automatico) resumen();
}
function programarRecuperacion(automatico = false, clientes = null) {
  colaRecuperacion = colaRecuperacion.then(() => recuperarRespuestas(automatico, clientes)).catch(console.error);
  return colaRecuperacion;
}
async function activarRecuperacion() {
  console.log('Solo se consultarán los chats de clientes en revisión o pendientes, y se recuperarán respuestas claras. No se enviarán mensajes.');
  if (!await confirmar('Escribe ACTIVAR para recuperar confirmaciones automáticamente: ', 'ACTIVAR')) return;
  db.autoRecuperacion = true;
  save();
  await programarRecuperacion(true);
  console.log('Recuperación automática activada.');
}

async function exportar() {
  const book = new ExcelJS.Workbook();
  const s = book.addWorksheet('Asistencia');
  s.columns = [
    { header: 'Teléfono', key: 'telefono', width: 20 },
    { header: 'Nombre', key: 'nombre', width: 30 },
    { header: 'Estado', key: 'estado', width: 26 },
    { header: 'Enviado', key: 'envio', width: 30 },
    { header: 'Respuesta', key: 'texto', width: 45 },
    { header: 'Fecha respuesta', key: 'fechaRespuesta', width: 30 },
    { header: 'Seguimiento de asistencia', key: 'seguimientoSi', width: 27 },
    { header: 'Seguimiento de no asistencia', key: 'seguimientoNo', width: 27 },
    { header: 'Ubicación', key: 'ubicacion', width: 25 }
  ];
  s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  s.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF206D57' } };
  s.views = [{ state: 'frozen', ySplit: 1 }];
  clientes().filter(c=>!c.eventosSolo).forEach(c => s.addRow({ ...c, seguimientoSi: c.seguimientos?.['Confirmado']?.resultado || '', seguimientoNo: c.seguimientos?.['No asistirá']?.resultado || '', ubicacion: c.ubicacionEnvio?.resultado || '' }));
  const dest = path.join(dir, 'asistencia.xlsx');
  await book.xlsx.writeFile(dest);
  console.log('Reporte guardado:', dest);
}
function resumen() {
  const stats = {};
  for (const c of clientes().filter(c=>!c.eventosSolo)) stats[c.estado] = (stats[c.estado] || 0) + 1;
  console.table(stats);
}
function pausar(campo, nombre) {
  db[campo] = false;
  save();
  console.log(nombre + ' pausada.');
}
const opciones = {
  1: ['Importar clientes', importar],
  2: ['Enviar confirmación', enviar],
  3: ['Ver resumen', resumen],
  4: ['Exportar Excel', exportar],
  5: ['Salir', cerrar],
  6: ['Activar respuestas automáticas y atender respuestas anteriores', activarRespuestas],
  7: ['Pausar respuestas automáticas', () => pausar('autoRespuesta', 'Respuesta automática')],
  8: ['Enviar ubicación a confirmados y activar ubicación automática', activarUbicacion],
  9: ['Pausar ubicación automática', () => pausar('autoUbicacion', 'Ubicación automática')],
  10: ['Recuperar confirmaciones desde historial (manual)', () => programarRecuperacion()],
  11: ['Activar recuperación automática', activarRecuperacion],
  12: ['Pausar recuperación automática', () => pausar('autoRecuperacion', 'Recuperación automática')],
  13: ['Enviar mensajes libres (texto, imagen, video, audio o documento)', libres.enviar],
  14: ['Ver historial y exportar envíos libres', libres.historial]
};
async function menu() {
  while (conectado()) {
    console.log('\n' + Object.entries(opciones).map(([n, opcion]) => n + '. ' + opcion[0]).join('\n'));
    console.log('El bot registra las respuestas mientras esté abierto.');
    console.log('Respuestas automáticas:', db.autoRespuesta ? 'ACTIVAS' : 'PAUSADAS');
    console.log('Ubicación automática:', db.autoUbicacion ? 'ACTIVA' : 'PAUSADA');
    console.log('Recuperación automática:', db.autoRecuperacion ? 'ACTIVA' : 'PAUSADA');
    let opt;
    try { opt = (await ask('Opción: ')).trim(); } catch { break; }
    try {
      if (Object.hasOwn(opciones, opt)) await opciones[opt][1]();
      else console.log('Opción inválida.');
    } catch (e) { console.error(e.message); }
  }
}
async function cerrar() {
  if (exit) return;
  exit = true; ready = false; rl.close();
  clearInterval(relojCRM);
  if(panel) panel.close();
  await client.destroy().catch(() => {});
  process.exit(0);
}
for (const c of clientes()) {
  if (c.estado === 'En proceso') c.estado = 'Revisar envío';
  if (c.ubicacionEnvio?.resultado === 'En proceso') c.ubicacionEnvio.resultado = 'Revisar envío';
  for (const seguimiento of Object.values(c.seguimientos || {})) {
    if (seguimiento.resultado === 'En proceso') seguimiento.resultado = 'Revisar envío';
  }
}
save();
client.on('qr', qr => {
  console.log('Escanea el QR en WhatsApp Business > Dispositivos vinculados > Vincular dispositivo');
  qrcode.generate(qr, { small: true });
});
client.on('authenticated', () => console.log('Sesión autenticada. Esperando sincronización de WhatsApp...'));
client.on('ready', () => {
  ready = true;
  console.log('WhatsApp conectado.');
  revisarEnvios().catch(console.error);
  if (db.autoRecuperacion) programarRecuperacion(true);
  if (!started) { started = true; menu().catch(console.error); }
});
client.on('auth_failure', m => console.error('Error de autenticación:', m));
client.on('disconnected', reason => { ready = false; console.log('Desconectado:', reason); });
client.on('message', async m => {
  if (!m || m.fromMe || m.from.endsWith('@g.us') || m.from === 'status@broadcast') return;
  try {
    const direct = clientes().find(c => c.chatId === m.from);
    let c = direct;
    if (!c) {
      const contact = await m.getContact();
      c = db.clientes[numero(contact.number)];
    }
    if (await crmApi.atender(m,c)) return;
    if (!c) return;
    const status = respuesta(m.body);
    if (c.estado === 'Baja') return;
    if (status !== 'Baja' && inicioModoLibre(c) !== null) return;
    if (status !== 'Baja' && !c.envio && c.estado !== 'En proceso') return;
    if (status === 'Revisar respuesta' && mensajesSeguimiento[c.estado]) {
      // Un saludo, agradecimiento o pregunta posterior no invalida la asistencia registrada.
      c.ultimoTexto = m.body;
      save();
      return;
    }
    c.estado = status;
    if (status === 'Baja') c.autorizado = false;
    c.texto = m.body;
    c.fechaRespuesta = new Date().toISOString();
    save();
    console.log('\nRespuesta:', c.telefono, '→', status);
    if (db.autoRespuesta && mensajesSeguimiento[status]) await programarSeguimiento(c, status);
    if (db.autoUbicacion && status === 'Confirmado') await programarUbicacion(c);
    if (db.autoRecuperacion && status === 'Revisar respuesta') programarRecuperacion(true, [c]);
  } catch (e) { console.error('No se pudo registrar respuesta:', e.message); }
});
process.on('SIGINT', cerrar);
async function diagnosticarWhatsApp() {
  const page = client.pupPage;
  if (!page || page.isClosed()) return;
  let timer;
  try {
    const info = await Promise.race([
      page.evaluate(() => {
        let socket = 'no disponible';
        try { socket = window.require?.('WAWebSocketModel')?.Socket?.state || socket; } catch {}
        return {
          origen: location.origin,
          documento: document.readyState,
          versionWeb: window.Debug?.VERSION || 'no disponible',
          estadoSocket: socket,
          navegadorOnline: navigator.onLine
        };
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('sin respuesta del navegador')), 5000); })
    ]);
    console.log('Diagnóstico WhatsApp:', JSON.stringify(info));
  } catch (err) { console.log('Diagnóstico WhatsApp:', err.message); }
  finally { clearTimeout(timer); }
}
try { console.log('Versión whatsapp-web.js:', require('whatsapp-web.js/package.json').version); } catch {}
console.log('Iniciando WhatsApp Web. La autenticación puede tardar hasta dos minutos...');
const relojDiagnostico = setInterval(() => { if (!ready && !exit) diagnosticarWhatsApp(); }, 20000);
relojDiagnostico.unref();
client.once('ready', () => clearInterval(relojDiagnostico));
client.initialize().catch(async e => {
  console.error('No se pudo iniciar WhatsApp:', e?.stack || e?.message || String(e));
  clearInterval(relojDiagnostico);
  await diagnosticarWhatsApp();
  if (/timeout|exceeded/i.test(e?.message || String(e))) {
    console.error('Verifica la conexión de Codespaces con WhatsApp Web y vuelve a ejecutar npm start. No borres datos/ ni .wwebjs_auth/.');
  }
  exit = true; ready = false;
  rl.close(); clearInterval(relojCRM); if (panel) panel.close();
  await client.destroy().catch(() => {});
  process.exitCode = 1;
});

