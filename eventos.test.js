const test=require('node:test');
const assert=require('node:assert/strict');
const {crearEventos}=require('./eventos');
const fixture=()=>{
 const db={crm:{},clientes:{'18095550100':{telefono:'18095550100',estado:'Confirmado',envio:'2026-12-30',autorizado:true,nombre:'Ana'},'18095550101':{telefono:'18095550101',estado:'Baja',autorizado:false}}};
 const sent=[];let connected=true;
 class Media{constructor(...args){this.args=args}}
 const ctx={db,save(){},client:{sendMessage:async(...args)=>{sent.push(args);return {id:{_serialized:'m'+sent.length}}}},dir:'.',MessageMedia:Media,conectado:()=>connected,obtenerChat:async c=>c.telefono,qrPNG:async()=>Buffer.from('test')};
 return {db,sent,ctx,api:crearEventos(ctx),conexion:v=>connected=v};
};
const future=()=>new Date(Date.now()+3600000).toISOString();
const event=(api,nombre,cupo=null,qr=false)=>api.guardar({nombre,fecha:future(),mensaje:'Hola {nombre}',cupo,qr,ubicacion:'https://maps.example/evento'});
test('migración única del evento anterior, importación masiva y exclusión de bajas',()=>{
 const {api,db,ctx}=fixture();
 const viejo=api.estado()[0];assert.equal(viejo.nombre,'Fiesta navideña clientes y técnicos 2026');assert.equal(viejo.resumen.confirmados,1);assert.equal(viejo.resumen.bajas,1);
 const e=event(api,'Nuevo');
 assert.throws(()=>api.agregar({id:e.id,numeros:'8095550102,mal',consentimiento:true}));
 assert.throws(()=>api.agregar({id:e.id,numeros:'8095550102'}));
 assert.deepEqual(api.agregar({id:e.id,numeros:'8095550100\n8095550101,8295550102,8295550102',consentimiento:true}),{total:2,bajas:1});
 assert.equal(db.clientes['18295550102'].estado,'Sin evento anterior');
 assert.equal(crearEventos(ctx).estado().filter(e=>e.legacy).length,1);
 assert.equal(db.clientes['18095550100'].estado,'Confirmado');
});
test('dos eventos independientes, códigos, cupo, QR y entrada única',async()=>{
 const {api,db,sent,conexion}=fixture();
 const a=event(api,'A',1,true),b=event(api,'B');
 for(const e of [a,b]){
  api.agregar({id:e.id,numeros:'8095550100,8295550102',consentimiento:true});
  api.programar({id:e.id,consentimiento:true});
 }
 conexion(false);await api.revisar();assert.equal(sent.length,0);
 conexion(true);await api.revisar();assert.equal(sent.length,4);
 await api.revisar();assert.equal(sent.length,4);
 const c=db.clientes['18095550100'],d=db.clientes['18295550102'];
 assert.equal(await api.atender({from:c.telefono,body:'1 '+a.codigo},c),true);
 assert.equal(await api.atender({from:c.telefono,body:'2 '+b.codigo},c),true);
 assert.equal(await api.atender({from:d.telefono,body:'1 '+a.codigo},d),true);
 assert.equal(a.invitados[d.telefono].estado,'Lista de espera');
 assert.equal(b.invitados[c.telefono].estado,'No asistirá');
 assert.equal(db.clientes[c.telefono].estado,'Confirmado');
 assert.ok(a.invitados[c.telefono].ticket);
 assert.equal(api.checkin({id:a.id,codigo:a.invitados[c.telefono].ticket}),'Ana');
 assert.throws(()=>api.checkin({id:a.id,codigo:a.invitados[c.telefono].ticket}));
 assert.throws(()=>api.checkin({id:b.id,codigo:a.invitados[c.telefono].ticket}));
 assert.equal(await api.atender({from:d.telefono,body:'BAJA'},d),false);
});
test('programación, cancelación y cierre conservan historial',async()=>{
 const {api,sent}=fixture(),e=event(api,'C');
 api.agregar({id:e.id,numeros:'8295550102',consentimiento:true});
 api.programar({id:e.id,cuando:new Date(Date.now()+30000).toISOString(),consentimiento:true});
 await api.revisar();assert.equal(sent.length,0);
 api.cancelar({id:e.id,trabajo:e.trabajos[0].id});assert.equal(e.trabajos[0].estado,'Cancelada');
 api.programar({id:e.id,consentimiento:true});api.cerrar({id:e.id});
 await api.revisar();assert.equal(sent.length,0);assert.equal(e.estado,'Cerrado');
});
