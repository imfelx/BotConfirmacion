const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {once}=require('node:events');
const {crearCRM,iniciarPanel}=require('./crm');
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'crm-test-'));
 const db={clientes:{'18095550100':{telefono:'18095550100',nombre:'Ana',estado:'Confirmado',autorizado:true},'18095550101':{telefono:'18095550101',estado:'Baja',autorizado:false}}};
 let connected=true;const sent=[];const MessageMedia={fromFilePath:p=>({filename:path.basename(p),data:fs.readFileSync(p).toString('base64')})};
 const client={sendMessage:async(...a)=>{sent.push(a);return {id:{_serialized:'msg-'+sent.length},ack:1};}};
 const libres={ejecutarCampana:async(c)=>{for(const [tel,r] of Object.entries(c.destinatarios)){for(const p of Object.keys(r.partes)){r.partes[p]='Enviado';(r.ids??={})[p]='campaign-'+tel;(r.acks??={})[p]=1;sent.push([tel,c.texto]);}}},historial:async()=>{}};
 const api=crearCRM({db,save(){},client,dir,MessageMedia,libres,conectado:()=>connected,clientes:()=>Object.values(db.clientes),obtenerChat:async c=>c.telefono,exportarAsistencia:async()=>{}});
 return {api,db,dir,sent,setConnected:v=>connected=v,close:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
test('CRM: clientes, catálogo, programación, cotización y estadísticas',async()=>{
 const x=fixture();try{
  const {api,db,sent}=x;
  assert.throws(()=>api.guardarContacto({telefono:'8295550102',nombre:'No autorizado'}));
  api.guardarContacto({telefono:'8295550102',nombre:'Nuevo',etiquetas:'Instalador, Mayorista',consentimiento:true});
  api.guardarContacto({telefono:'8095550100',nombre:'Ana',etiquetas:'Instalador'});
  api.guardarConfig({empresa:'Comercial Prueba',moneda:'DOP',asistente:true});
  api.guardarProducto({sku:'CAM1',nombre:'Cámara IP',precio:2500,stock:20});
  assert.throws(()=>api.guardarProducto({sku:'oops',nombre:'',precio:1}));
  api.guardarFAQ({palabras:'horarios, horario',texto:'Consulta en tienda.'});
  const q=await api.crearCotizacion({cliente:'Ana',items:[{sku:'CAM1',cantidad:2}]});
  assert.equal(q.total,500000);
  const pdf=fs.readFileSync(path.join(api.pdfDir,q.id+'.pdf'));assert.ok(pdf.subarray(0,8).toString().startsWith('%PDF'));
  await api.enviarCotizacion(q,'18095550100');assert.equal(q.envio.estado,'Enviado');
  await assert.rejects(()=>api.enviarCotizacion(q,'18095550100'));
  api.registrarAck({id:{_serialized:q.envio.mensajeId}},3);
  assert.equal(api.estado().stats.leidos,1);
  const future=new Date(Date.now()+60000).toISOString();
  assert.throws(()=>api.crearCampana({nombre:'sin permiso',grupo:'1',texto:'Hola'}));
  api.crearCampana({nombre:'programada',grupo:'7',etiqueta:'Instalador',texto:'Hola',cuando:future,consentimiento:true});
  await api.revisarProgramadas();assert.equal(db.campanasLibres[0].programacion.estado,'Programada');
  assert.equal(Object.keys(db.campanasLibres[0].destinatarios).length,2);
  api.crearCampana({nombre:'ahora',grupo:'2',texto:'Mensaje autorizado',consentimiento:true});
  x.setConnected(false);await api.revisarProgramadas();assert.equal(db.campanasLibres[1].programacion.estado,'Programada');
  x.setConnected(true);await api.revisarProgramadas();assert.equal(db.campanasLibres[1].programacion.estado,'Finalizada');
  assert.equal(db.clientes['18095550100'].estado,'Confirmado');
  api.cancelarCampana({nombre:'programada'});assert.equal(db.campanasLibres[0].programacion.estado,'Cancelada');
  assert.equal(await api.atender({from:'nuevo@c.us',body:'horario'}),true);
  assert.equal(sent.at(-1)[1],'Consulta en tienda.');
  assert.equal(await api.atender({from:'nuevo@c.us',body:'asesor'}),true);
  const n=sent.length;assert.equal(await api.atender({from:'nuevo@c.us',body:'catalogo'}),true);assert.equal(sent.length,n);
  api.resolverAtencion({id:db.crm.atencion[0].id});
  assert.equal(await api.atender({from:'nuevo@c.us',body:'catalogo'}),true);
  assert.match(sent.at(-1)[1],/CAM1/);
  assert.equal(await api.atender({from:'a@c.us',body:'1'}),false);
  assert.equal(await api.atender({from:'b@c.us',body:'catalogo'},db.clientes['18095550101']),false);
 }finally{x.close();}
});
test('panel web exige autenticación y autorización explícita',async()=>{
 const x=fixture();const srv=iniciarPanel(x.api,{password:'prueba-segura-2027',port:0});
 try{
  if(!srv.listening)await once(srv,'listening');
  const base='http://127.0.0.1:'+srv.address().port;
  assert.equal((await fetch(base+'/api/estado')).status,401);
  const auth={authorization:'Basic '+Buffer.from('admin:prueba-segura-2027').toString('base64')};
  assert.equal((await fetch(base+'/',{headers:auth})).status,200);
  const r=await fetch(base+'/api/estado',{headers:auth});assert.equal(r.status,200);assert.equal((await r.json()).stats.contactos,2);
  assert.equal((await fetch(base+'/api/contacto',{method:'POST',headers:{...auth,'content-type':'application/json'},body:'{}'})).status,404);
  const post=await fetch(base+'/api/contacto',{method:'POST',headers:{...auth,'x-crm-request':'1','content-type':'application/json'},body:JSON.stringify({telefono:'8095550199',nombre:'Prueba',consentimiento:true})});
  assert.equal(post.status,200);
 }finally{await new Promise(r=>srv.close(r));x.close();}
});
