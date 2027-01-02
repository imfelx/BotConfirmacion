'use strict';
const {randomBytes,randomUUID}=require('node:crypto');
const {numero,respuesta,textoMensaje}=require('./util');
const {prepararArchivo}=require('./mensajes-libres');
const path=require('node:path');
const now=()=>new Date().toISOString();
const str=(s,n=200)=>String(s??'').trim().slice(0,n);
const fail=m=>{throw Error(m)};
const allowed=c=>c?.autorizado===true&&c.estado!=='Baja';
const ticket=()=>randomBytes(12).toString('hex').toUpperCase();

function crearEventos({db,save,client,dir,MessageMedia,conectado,obtenerChat,qrPNG}){
 const events=db.crm.eventos??=[];
 // Instantánea única de los datos anteriores; no modifica ni elimina el registro original.
 if(!db.crm.migracionEvento2026){
  const invitados={};
  for(const c of Object.values(db.clientes)){
   if(!c.envio&&!c.intento&&!['Confirmado','No asistirá','Pendiente de respuesta','Revisar respuesta','Revisar envío','Sin WhatsApp','Por enviar','Baja'].includes(c.estado))continue;
   invitados[c.telefono]={telefono:c.telefono,nombre:c.nombre||'',estado:['Confirmado','No asistirá','Baja'].includes(c.estado)?c.estado:'Pendiente',estadoAnterior:c.estado,fechaRespuesta:c.fechaRespuesta||'',invitacion:{estado:c.envio?'Enviado':c.intento?'Revisar envío':'Sin enviar',fecha:c.envio||c.intento||''},texto:c.texto||''};
  }
  events.push({id:'navidad-2026',codigo:'NAV2026',nombre:'Fiesta navideña clientes y técnicos 2026',fecha:'',lugar:'',ubicacion:'',mensaje:'',cupo:null,estado:'Archivado',legacy:true,invitados,trabajos:[],creado:now()});
  db.crm.migracionEvento2026=true;save();
 }
 for(const e of events)for(const j of e.trabajos||[])if(j.estado==='Enviando'){
  j.estado='Revisión';
  for(const t of Object.keys(j.destinatarios))if(j.destinatarios[t]==='En proceso')j.destinatarios[t]='Revisar envío';
 }
 for(const e of events)for(const g of Object.values(e.invitados))if(g.invitacion?.estado==='En proceso')g.invitacion.estado='Revisar envío';
 save();
 const get=id=>events.find(e=>e.id===id)||fail('Evento no encontrado.');
 const active=id=>{const e=get(id);if(e.estado!=='Activo')fail('El evento está archivado o cerrado.');return e};
 function resumen(e){
  const lista=Object.values(e.invitados);
  return {total:lista.length,confirmados:lista.filter(g=>g.estado==='Confirmado').length,noAsisten:lista.filter(g=>g.estado==='No asistirá').length,pendientes:lista.filter(g=>g.estado==='Pendiente').length,espera:lista.filter(g=>g.estado==='Lista de espera').length,asistieron:lista.filter(g=>g.checkin).length,bajas:lista.filter(g=>g.estado==='Baja').length};
 }
 function guardar(b){
  const nombre=str(b.nombre,120),fecha=str(b.fecha,50),lugar=str(b.lugar,300),ubicacion=str(b.ubicacion,600),mensaje=str(b.mensaje,3000),cupo=b.cupo===''||b.cupo==null?null:Number(b.cupo);
  if(!nombre||!Number.isFinite(Date.parse(fecha))||!mensaje)fail('Completa nombre, fecha y mensaje.');
  if(cupo!==null&&(!Number.isInteger(cupo)||cupo<1||cupo>100000))fail('Cupo inválido.');
  if(ubicacion){let u;try{u=new URL(ubicacion)}catch{fail('Ubicación inválida.')}if(u.protocol!=='https:')fail('La ubicación debe ser un enlace HTTPS.');}
  const e=b.id?active(b.id):{id:randomUUID(),codigo:'EV'+randomBytes(4).toString('hex').toUpperCase(),estado:'Activo',invitados:{},trabajos:[],creado:now()};
  if(b.id&&cupo!==null&&cupo<resumen(e).confirmados)fail('El cupo es menor que los confirmados actuales.');
  const archivo=str(b.archivo,220)||e.archivo||'';
  if(archivo){const a=prepararArchivo(path.join(dir,'adjuntos'),archivo,MessageMedia);if(!['.jpg','.jpeg','.png','.webp','.gif'].includes(a.extension))fail('El adjunto del evento debe ser una imagen.');}
  Object.assign(e,{nombre,fecha:new Date(fecha).toISOString(),lugar,ubicacion,mensaje,cupo,archivo,qr:b.qr===true});
  if(!b.id)events.push(e);save();return e;
 }
 function agregar(b){
  const e=active(b.id);
  if(b.consentimiento!==true)fail('Confirma la autorización de los invitados.');
  const raw=str(b.numeros,100000).split(/[,;\n]+/).map(v=>v.trim()).filter(Boolean);
  if(!raw.length||raw.length>2000)fail('Introduce entre 1 y 2000 números.');
  const nums=[...new Set(raw.map(numero))];if(nums.includes(null))fail('Hay un número inválido; no se importó ninguno.');
  let total=0,bajas=0;
  for(const tel of nums){
   let c=db.clientes[tel];
   if(c&&!allowed(c)){bajas++;continue}
   if(!c)c=db.clientes[tel]={telefono:tel,nombre:'',estado:'Sin evento anterior',autorizado:true,eventosSolo:true};
   if(!e.invitados[tel]){e.invitados[tel]={telefono:tel,nombre:c.nombre||'',estado:'Pendiente',invitacion:{estado:'Sin enviar'}};total++;}
  }
  save();return {total,bajas};
 }
 function programar(b){
  const e=active(b.id);
  if(b.consentimiento!==true)fail('Confirma el envío autorizado.');
  const tipo=b.tipo==='recordatorio'?'recordatorio':b.tipo==='confirmados'?'confirmados':'invitacion';
  const cuando=b.cuando?Date.parse(b.cuando):Date.now();
  if(!Number.isFinite(cuando)||cuando<Date.now()-5000||cuando>Date.parse(e.fecha))fail('La fecha de envío debe ser anterior al evento.');
  const texto=str(b.texto,3000);
  if(tipo!=='invitacion'&&!texto)fail('Escribe el recordatorio.');
  const reservados=new Set(e.trabajos.filter(j=>j.tipo===tipo&&['Programada','Enviando'].includes(j.estado)).flatMap(j=>Object.keys(j.destinatarios)));
  const lista=Object.values(e.invitados).filter(g=>allowed(db.clientes[g.telefono])&&!reservados.has(g.telefono)&&(tipo==='invitacion'?g.invitacion.estado==='Sin enviar':g.invitacion.estado==='Enviado'&&g.estado===(tipo==='confirmados'?'Confirmado':'Pendiente')));
  if(!lista.length)fail('No hay destinatarios elegibles.');
  const j={id:randomUUID(),tipo,fecha:new Date(cuando).toISOString(),estado:'Programada',texto:tipo==='invitacion'?e.mensaje:texto,archivo:tipo==='invitacion'?e.archivo:'',destinatarios:Object.fromEntries(lista.map(g=>[g.telefono,'Pendiente']))};
  e.trabajos.push(j);save();return {total:lista.length};
 }
 const instrucciones=e=>'\n\n*¿Nos acompañarás?*\n✅ *1 '+e.codigo+'* — Sí, asistiré.\n❌ *2 '+e.codigo+'* — No podré asistir.\n\nTambién puedes responder 1 o 2 citando la invitación original. Agradecemos mucho tu respuesta.\n\nSi no deseas recibir más mensajes, responde BAJA.';
 let busy=false;
 async function revisar(){
  if(busy||!conectado())return;busy=true;
  try{for(const e of events)for(const j of e.trabajos){
   if(e.estado!=='Activo'||j.estado!=='Programada'||Date.parse(j.fecha)>Date.now())continue;
   if(Date.now()-Date.parse(j.fecha)>3600000||Date.now()>Date.parse(e.fecha)){j.estado='Vencida';save();continue}
   j.estado='Enviando';save();
   for(const tel of Object.keys(j.destinatarios)){
    if(!conectado()||e.estado!=='Activo'){j.estado='Revisión';break}
    const g=e.invitados[tel],c=db.clientes[tel];
    if(!allowed(c)||j.tipo==='invitacion'&&g.invitacion.estado!=='Sin enviar'||j.tipo==='recordatorio'&&g.estado!=='Pendiente'||j.tipo==='confirmados'&&g.estado!=='Confirmado'){j.destinatarios[tel]='Omitido';save();continue}
    j.destinatarios[tel]='En proceso';
    if(j.tipo==='invitacion')g.invitacion={estado:'En proceso',fecha:now()};
    save();
    try{
     const chat=await obtenerChat(c);if(!chat)throw Error('Sin WhatsApp');
     const txt=textoMensaje(j.texto,g.nombre)+'\n\n📌 *'+e.nombre+'*\n📅 '+new Date(e.fecha).toLocaleString('es-DO',{timeZone:'America/Santo_Domingo'})+(e.lugar?'\n📍 '+e.lugar:'')+(j.tipo==='confirmados'?'':instrucciones(e));
     if(!allowed(c)){j.destinatarios[tel]='Omitido';if(j.tipo==='invitacion')g.invitacion.estado='Sin enviar';save();continue;}
     const a=j.archivo?prepararArchivo(path.join(dir,'adjuntos'),j.archivo,MessageMedia):null;
     const m=a?await client.sendMessage(chat,a.media,{caption:txt}):await client.sendMessage(chat,txt);
     j.destinatarios[tel]='Enviado';g.chat=chat;c.chatId??=chat;
     if(j.tipo==='invitacion')g.invitacion={estado:'Enviado',fecha:now(),mensajeId:m?.id?._serialized||''};
    }catch(err){j.destinatarios[tel]='Revisar envío';if(j.tipo==='invitacion')g.invitacion.estado='Revisar envío';console.error('Evento:',e.codigo,err.message);}
    save();
   }
   if(j.estado==='Enviando')j.estado=Object.values(j.destinatarios).includes('Revisar envío')?'Revisión':'Finalizada';
   save();
  }}finally{busy=false}
 }
 async function atender(m,c){
  if(!allowed(c)||respuesta(m.body)==='Baja')return false;
  const cuerpo=str(m.body,4000),code=cuerpo.match(/\bEV[A-F0-9]{8}\b/i)?.[0]?.toUpperCase();
  const elegibles=events.filter(e=>e.estado==='Activo'&&e.invitados[c.telefono]?.invitacion.estado==='Enviado'&&Date.parse(e.fecha)>=Date.now());
  let e=code?elegibles.find(x=>x.codigo===code):null,quotedId;
  if(!e&&!code&&m.hasQuotedMsg&&typeof m.getQuotedMessage==='function'){
   try{const q=await m.getQuotedMessage();quotedId=q?.id?._serialized;e=elegibles.find(x=>x.invitados[c.telefono].invitacion.mensajeId===quotedId)}catch{}
  }
  const status=respuesta(code?cuerpo.replace(new RegExp(code,'ig'),'').trim():cuerpo);
  if(!['Confirmado','No asistirá'].includes(status))return !!code;
  if(!e&&!code&&elegibles.length===1&&!c.envio&&!c.intento)e=elegibles[0];
  if(!e){if(code)return true;if(quotedId&&quotedId===c.mensajeId)return false;if(elegibles.length){await client.sendMessage(m.from,'¿A cuál evento te refieres? Responde con la opción y el código: '+elegibles.map(x=>x.nombre+' — '+x.codigo).join(' / '));return true;}return false}
  const g=e.invitados[c.telefono];if(g.checkin)return true;
  let siguiente=status;if(status==='Confirmado'&&g.estado!=='Confirmado'&&e.cupo!==null&&resumen(e).confirmados>=e.cupo)siguiente='Lista de espera';
  if(g.estado===siguiente)return true;
  g.estado=siguiente;g.fechaRespuesta=now();g.texto=cuerpo;
  if(siguiente==='Confirmado')g.ticket??=ticket();else delete g.ticket;
  save();
  const txt=siguiente==='Confirmado'?'✅ *¡Asistencia confirmada!*\n\n¡Muchas gracias por confirmar tu participación en *'+e.nombre+'*! Nos alegra contar contigo.\n\n📅 '+new Date(e.fecha).toLocaleString('es-DO',{timeZone:'America/Santo_Domingo'})+(e.lugar?'\n📍 '+e.lugar:'')+(e.ubicacion?'\n🗺️ Cómo llegar: '+e.ubicacion:'')+(e.qr?'\n🎟️ Código de entrada: '+g.ticket+'\nPresenta tu código de entrada al llegar.':'')+'\n\n¡Te esperamos!':siguiente==='Lista de espera'?'⏳ *Lista de espera*\n\nGracias por tu interés en *'+e.nombre+'*. Por el momento, el cupo está completo. Tu solicitud quedó registrada, pero aún no tienes un espacio confirmado.':'❌ *Respuesta registrada*\n\nGracias por avisarnos que no podrás acompañarnos en *'+e.nombre+'*. Lamentamos que no puedas asistir y esperamos contar contigo en una próxima ocasión.\n\n¡Que tengas un excelente día!';
  try{
   if(e.qr&&siguiente==='Confirmado'){
    let png;try{png=await (qrPNG||((s)=>require('qrcode').toBuffer(s)))(g.ticket);}catch(err){console.error('QR de evento:',err.message);}
    if(png)await client.sendMessage(m.from,new MessageMedia('image/png',png.toString('base64'),'entrada.png'),{caption:txt});else await client.sendMessage(m.from,txt);
   }else await client.sendMessage(m.from,txt);
  }catch(err){console.error('Respuesta de evento:',err.message)}
  return true;
 }
 function cerrar(b){const e=active(b.id);if(e.trabajos.some(j=>j.estado==='Enviando'))fail('Espera a que termine el envío.');e.estado='Cerrado';for(const j of e.trabajos)if(j.estado==='Programada')j.estado='Cancelada';save();}
 function cancelar(b){const e=active(b.id),j=e.trabajos.find(x=>x.id===b.trabajo);if(j?.estado!=='Programada')fail('Solo se cancelan envíos programados.');j.estado='Cancelada';save();}
 function checkin(b){const e=active(b.id),g=Object.values(e.invitados).find(x=>x.ticket===str(b.codigo,100).toUpperCase()&&x.estado==='Confirmado');if(!g)fail('Código de entrada inválido para este evento.');if(g.checkin)fail('La entrada ya fue registrada.');g.checkin=now();save();return g.nombre||g.telefono;}
 function estado(){return events.map(e=>({...e,resumen:resumen(e),invitados:Object.values(e.invitados).map(g=>({...g,baja:!allowed(db.clientes[g.telefono])}))}));}
 async function excel(id){
  const e=get(id),ExcelJS=require('exceljs'),book=new ExcelJS.Workbook(),s=book.addWorksheet('Invitados');
  s.addRow(['Evento',e.nombre]);s.addRow(['Fecha',e.fecha]);s.addRow(['Teléfono','Nombre','Asistencia','Estado anterior','Invitación','Respuesta','Entrada','Código']);
  for(const g of Object.values(e.invitados))s.addRow([g.telefono,g.nombre,g.estado,g.estadoAnterior||'',g.invitacion?.estado||'',g.fechaRespuesta||'',g.checkin||'',g.ticket||'']);
  s.columns.forEach(c=>c.width=24);return Buffer.from(await book.xlsx.writeBuffer());
 }
 return {guardar,agregar,programar,revisar,atender,cerrar,cancelar,checkin,estado,excel};
}
module.exports={crearEventos};
