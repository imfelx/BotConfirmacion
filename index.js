const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const ExcelJS = require('exceljs');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { numero, respuesta, textoMensaje } = require('./util');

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
const client = new Client({ authStrategy: new LocalAuth({ dataPath: path.join(root, '.wwebjs_auth') }) });
let ready = false;
let started = false;
let exit = false;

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
  if ((await ask('¿Todos estos clientes autorizaron mensajes de asistencia? Escribe SI: ')).trim().toUpperCase() !== 'SI') return;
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
  const pending = Object.values(db.clientes).filter(c => c.estado === 'Por enviar' && c.autorizado);
  if (!pending.length) return console.log('No hay clientes nuevos pendientes.');
  const messagePath = path.join(root, 'mensaje.txt');
  const plantilla = fs.existsSync(messagePath) ? fs.readFileSync(messagePath, 'utf8').trim() : defaultMsg;
  if (!plantilla) throw new Error('El mensaje está vacío.');
  console.log('\nVista previa:\n' + textoMensaje(plantilla, pending[0].nombre));
  console.log('\nDestinatarios:', pending.length);
  if ((await ask('Escribe ENVIAR para confirmar el envío: ')).trim() !== 'ENVIAR') return;
  for (const c of pending) {
    if (!ready || exit) break;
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
async function exportar() {
  const book = new ExcelJS.Workbook();
  const s = book.addWorksheet('Asistencia');
  s.columns = [
    { header: 'Teléfono', key: 'telefono', width: 20 },
    { header: 'Nombre', key: 'nombre', width: 30 },
    { header: 'Estado', key: 'estado', width: 26 },
    { header: 'Enviado', key: 'envio', width: 30 },
    { header: 'Respuesta', key: 'texto', width: 45 },
    { header: 'Fecha respuesta', key: 'fechaRespuesta', width: 30 }
  ];
  s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  s.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF206D57' } };
  s.views = [{ state: 'frozen', ySplit: 1 }];
  Object.values(db.clientes).forEach(c => s.addRow(c));
  const dest = path.join(dir, 'asistencia.xlsx');
  await book.xlsx.writeFile(dest);
  console.log('Reporte guardado:', dest);
}
function resumen() {
  const stats = {};
  for (const c of Object.values(db.clientes)) stats[c.estado] = (stats[c.estado] || 0) + 1;
  console.table(stats);
}
async function menu() {
  while (ready && !exit) {
    console.log('\n1. Importar clientes\n2. Enviar confirmación\n3. Ver resumen\n4. Exportar Excel\n5. Salir\nEl bot registra las respuestas mientras esté abierto.');
    let opt;
    try { opt = (await ask('Opción: ')).trim(); } catch { break; }
    try {
      if (opt === '1') await importar();
      else if (opt === '2') await enviar();
      else if (opt === '3') resumen();
      else if (opt === '4') await exportar();
      else if (opt === '5') { await cerrar(); break; }
    } catch (e) { console.error(e.message); }
  }
}
async function cerrar() {
  if (exit) return;
  exit = true; ready = false; rl.close();
  await client.destroy().catch(() => {});
  process.exit(0);
}
for (const c of Object.values(db.clientes)) {
  if (c.estado === 'En proceso') c.estado = 'Revisar envío';
}
save();
client.on('qr', qr => {
  console.log('Escanea el QR en WhatsApp Business > Dispositivos vinculados > Vincular dispositivo');
  qrcode.generate(qr, { small: true });
});
client.on('ready', () => {
  ready = true;
  console.log('WhatsApp conectado.');
  if (!started) { started = true; menu().catch(console.error); }
});
client.on('auth_failure', m => console.error('Error de autenticación:', m));
client.on('disconnected', reason => { ready = false; console.log('Desconectado:', reason); });
client.on('message', async m => {
  if (!m || m.fromMe || m.from.endsWith('@g.us') || m.from === 'status@broadcast') return;
  try {
    const direct = Object.values(db.clientes).find(c => c.chatId === m.from);
    let c = direct;
    if (!c) {
      const contact = await m.getContact();
      c = db.clientes[numero(contact.number)];
    }
    if (!c) return;
    const status = respuesta(m.body);
    if (c.estado === 'Baja') return;
    if (status !== 'Baja' && !c.envio && c.estado !== 'En proceso') return;
    c.estado = status;
    if (status === 'Baja') c.autorizado = false;
    c.texto = m.body;
    c.fechaRespuesta = new Date().toISOString();
    save();
    console.log('\nRespuesta:', c.telefono, '→', status);
  } catch (e) { console.error('No se pudo registrar respuesta:', e.message); }
});
process.on('SIGINT', cerrar);
client.initialize().catch(e => { console.error('No se pudo iniciar:', e.message); rl.close(); process.exitCode = 1; });
