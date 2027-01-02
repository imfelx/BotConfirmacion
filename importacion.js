'use strict';
const {numero}=require('./util');
const clean=(v,n=120)=>String(v??'').trim().slice(0,n);
const idOf=o=>{const id=o?.id;if(typeof id==='string')return id;if(typeof id?._serialized==='string')return id._serialized;if(typeof id?.user==='string'&&typeof id?.server==='string')return id.user+'@'+id.server;return ''};
const individual=id=>/^\d+@(?:c\.us|s\.whatsapp\.net|lid)$/.test(id);
const phone=id=>/^(\d+)@(?:c\.us|s\.whatsapp\.net)$/.test(id)?numero(id.split('@')[0]):null;
const allowed=c=>c?.autorizado===true&&c.estado!=='Baja';
const excluded=c=>c?.estado==='Baja'||c?.autorizado===false&&c?.consentimientoPendiente!==true;
const err=m=>{throw Error(m)};
const csvCell=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};

function crearImportacion({db,save,client,conectado}){
 let snapshot=new Map(),busy=false,info={fecha:null,omitidos:0,noResueltos:0,avisos:[]};
 const estado=()=>({ ...info,procesando:busy,contactos:[...snapshot.values()].filter(c=>!excluded(db.clientes[c.telefono])).map(c=>({...c,autorizado:allowed(db.clientes[c.telefono]),registrado:!!db.clientes[c.telefono]})) });
 async function leer(){
  if(!conectado())err('Vincula WhatsApp antes de importar.');
  if(busy)err('Ya hay una lectura en curso.');
  busy=true;
  try{
   const sources=await Promise.allSettled([client.getContacts(),client.getChats()]);
   if(sources.every(s=>s.status==='rejected'))err('WhatsApp no permitió leer los contactos ni los chats.');
   const avisos=[];
   if(sources[0].status==='rejected')avisos.push('No se pudieron leer los contactos guardados.');
   if(sources[1].status==='rejected')avisos.push('No se pudieron leer las conversaciones.');
   const contacts=sources[0].status==='fulfilled'?sources[0].value:[],chats=sources[1].status==='fulfilled'?sources[1].value:[];
   const own=idOf({id:client.info?.wid}),self=new Set([own]),blocked=new Set(),ids=new Map();
   function add(o,source){
    const id=idOf(o);if(!individual(id)||o.isGroup||o.isMe)return;
    const old=ids.get(id)||{id,nombre:'',contacto:false,chat:false};
    if(source==='contacto')old.contacto=true;else old.chat=true;
    const name=clean(o.name||o.pushname||o.shortName||o.formattedName);
    if(name&&(!old.nombre||source==='contacto'))old.nombre=name;
    ids.set(id,old);
   }
   for(const c of contacts){
    const id=idOf(c);if(c.isMe)self.add(id);if(c.isBlocked)blocked.add(id);
    if(c.isMyContact===true&&!c.isMe&&!c.isBlocked)add(c,'contacto');
   }
   for(const chat of chats)if(!chat.isGroup&&!self.has(idOf(chat))&&!blocked.has(idOf(chat)))add(chat,'chat');
   const resolved=new Map();
   for(const id of ids.keys()){const p=phone(id);if(p)resolved.set(id,p);}
   // Solo se consultan LID de contactos y conversaciones ya presentes, no se prueban números externos.
   const lids=[...new Set([...ids.keys(),...blocked,...self])].filter(id=>/^\d+@lid$/.test(id));
   if(typeof client.getContactLidAndPhone==='function')for(let i=0;i<lids.length;i+=20){
    const batch=lids.slice(i,i+20);
    try{const rows=await client.getContactLidAndPhone(batch);for(const row of rows||[]){const p=phone(row?.pn);if(p&&batch.includes(row?.lid))resolved.set(row.lid,p);}}catch{}
   }
   const blockedPhones=new Set([...blocked,...self].map(id=>phone(id)||resolved.get(id)).filter(Boolean));
   const results=new Map();let omitidos=0,noResueltos=0;
   for(const v of ids.values()){
    const tel=resolved.get(v.id);
    if(!tel){noResueltos++;continue}
    if(blocked.has(v.id)||self.has(v.id)||blockedPhones.has(tel)||excluded(db.clientes[tel])){omitidos++;continue}
    const c=results.get(tel)||{telefono:tel,nombre:'',contacto:false,chat:false};
    c.nombre=c.nombre||v.nombre||db.clientes[tel]?.nombre||'';
    c.contacto||=v.contacto;c.chat||=v.chat;results.set(tel,c);
   }
   snapshot=new Map([...results].sort((a,b)=>a[0].localeCompare(b[0])));
   info={fecha:new Date().toISOString(),omitidos,noResueltos,avisos};busy=false;return estado();
  }finally{busy=false}
 }
 function seleccion(b){
  if(!Array.isArray(b.numeros)||!b.numeros.length)err('Selecciona al menos un contacto.');
  if(b.numeros.length>snapshot.size)err('Selección inválida.');
  const ids=[...new Set(b.numeros)];
  if(ids.some(t=>typeof t!=='string'||!snapshot.has(t)))err('Actualiza la lista de WhatsApp y vuelve a seleccionar.');
  return ids.map(t=>snapshot.get(t)).filter(c=>!excluded(db.clientes[c.telefono]));
 }
 function guardar(b){
  const rows=seleccion(b);let nuevos=0,autorizados=0;
  const habilitados=[];
  for(const v of rows){
   let c=db.clientes[v.telefono];
   if(!c){c=db.clientes[v.telefono]={telefono:v.telefono,nombre:v.nombre,estado:'Sin evento anterior',eventosSolo:true,autorizado:false,consentimientoPendiente:true,origen:'WhatsApp'};nuevos++;}
   if(!c.nombre&&v.nombre)c.nombre=v.nombre;
   if(b.consentimiento===true&&c.consentimientoPendiente===true){c.autorizado=true;delete c.consentimientoPendiente;c.fechaConsentimiento=new Date().toISOString();autorizados++;}
   if(allowed(c))habilitados.push(v.telefono);
  }
  save();return {nuevos,autorizados,habilitados,seleccionados:rows.length};
 }
 async function exportar(b){
  const rows=seleccion(b);if(!rows.length)err('No quedan contactos elegibles.');
  const list=rows.map(v=>[v.telefono,v.nombre,[v.contacto?'Agenda':'',v.chat?'Chat':''].filter(Boolean).join(' + '),allowed(db.clientes[v.telefono])?'Sí':'Pendiente']);
  const headers=['Teléfono','Nombre','Origen','Autorización'];
  if(b.formato==='txt')return {nombre:'contactos-whatsapp.txt',tipo:'text/plain; charset=utf-8',data:Buffer.from(list.map(v=>v[0]).join('\n')+'\n')};
  if(b.formato==='csv')return {nombre:'contactos-whatsapp.csv',tipo:'text/csv; charset=utf-8',data:Buffer.from('\uFEFF'+[headers,...list].map(r=>r.map(csvCell).join(',')).join('\r\n'))};
  if(b.formato!=='xlsx')err('Formato inválido.');
  const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook(),s=book.addWorksheet('Contactos');
  s.addRow(headers);for(const r of list)s.addRow(r);
  s.columns.forEach((c,i)=>{c.width=[22,35,22,18][i]});s.getRow(1).font={bold:true};
  return {nombre:'contactos-whatsapp.xlsx',tipo:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',data:Buffer.from(await book.xlsx.writeBuffer())};
 }
 return {estado,leer,guardar,exportar};
}
module.exports={crearImportacion};
