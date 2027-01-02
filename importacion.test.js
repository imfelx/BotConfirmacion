const test=require('node:test');
const assert=require('node:assert/strict');
const {crearImportacion}=require('./importacion');
const fixture=()=>{
 const db={clientes:{'18095550101':{telefono:'18095550101',estado:'Baja',autorizado:false},'18095550102':{telefono:'18095550102',estado:'Confirmado',autorizado:true}}};
 let connected=true,saves=0;
 const client={info:{wid:{_serialized:'18095550000@c.us'}},
 getContacts:async()=>[
 {id:{_serialized:'18095550100@c.us'},isMyContact:true,name:'=Test'},
 {id:{_serialized:'18095550101@c.us'},isMyContact:true,name:'Baja'},
 {id:{_serialized:'18095550102@c.us'},isMyContact:true,name:'Autorizado'},
 {id:{_serialized:'18095550103@c.us'},isMyContact:true,isBlocked:true},
 {id:{_serialized:'18095550000@c.us'},isMyContact:true,isMe:true},
 {id:{_serialized:'123456789012345@lid'},isMyContact:true,name:'Lid'},
 {id:{_serialized:'987654321098765@lid'},isMyContact:true,name:'No resuelto'},
 {id:{_serialized:'18095550109@c.us'},isMyContact:false,name:'No guardado sin chat'}],
 getChats:async()=>[
 {id:{_serialized:'18095550100@c.us'},isGroup:false,name:'Ana'},
 {id:{_serialized:'18095550104@c.us'},isGroup:false,name:'Chat'},
 {id:{_serialized:'18095550103@c.us'},isGroup:false},
 {id:{_serialized:'18095550000@c.us'},isGroup:false},
 {id:{_serialized:'123456789012345@lid'},isGroup:false},
 {id:{_serialized:'123456789@g.us'},isGroup:true},
 {id:{_serialized:'status@broadcast'}}],
 getContactLidAndPhone:async()=>[{lid:'123456789012345@lid',pn:'18095550105@c.us'},{lid:'987654321098765@lid',pn:undefined}],
 sendMessage:()=>{throw Error('Importar nunca debe enviar mensajes');}};
 return {db,client,api:crearImportacion({db,client,save(){saves++},conectado:()=>connected}),conexion:v=>connected=v,saves:()=>saves};
};
test('importa chats y agenda, deduplica, excluye bajas, bloqueados y LID no resueltos',async()=>{
 const x=fixture();x.conexion(false);await assert.rejects(()=>x.api.leer());x.conexion(true);
 const s=await x.api.leer();assert.equal(s.contactos.length,4);assert.equal(s.noResueltos,1);assert.equal(s.procesando,false);
 const a=s.contactos.find(c=>c.telefono==='18095550100');assert.ok(a.contacto&&a.chat);
 assert.ok(s.contactos.some(c=>c.telefono==='18095550105'));
 assert.ok(!s.contactos.some(c=>c.telefono==='123456789012345'));
 assert.equal(Object.keys(x.db.clientes).length,2);assert.equal(x.saves(),0);
});
test('selección verificada, contactos pendientes y consentimiento explícito',async()=>{
 const x=fixture();await x.api.leer();
 assert.throws(()=>x.api.guardar({numeros:['18095550101'],consentimiento:true}));
 const r=x.api.guardar({numeros:['18095550100','18095550102']});assert.deepEqual(r.habilitados,['18095550102']);
 assert.equal(x.db.clientes['18095550100'].autorizado,false);
 assert.equal(x.db.clientes['18095550100'].consentimientoPendiente,true);
 const r2=x.api.guardar({numeros:['18095550100'],consentimiento:true});assert.equal(r2.autorizados,1);
 assert.equal(x.db.clientes['18095550100'].autorizado,true);
 x.db.clientes['18095550100'].estado='Baja';x.db.clientes['18095550100'].autorizado=false;
 assert.equal(x.api.guardar({numeros:['18095550100'],consentimiento:true}).seleccionados,0);
 assert.equal(x.db.clientes['18095550100'].autorizado,false);
});
test('CSV/TXT exportan solo selección y neutralizan fórmulas de nombres',async()=>{
 const x=fixture();await x.api.leer();
 const csv=await x.api.exportar({numeros:['18095550100'],formato:'csv'});
 assert.ok(csv.data.toString().includes("'=Test"));assert.ok(!csv.data.toString().includes('18095550104'));
 const txt=await x.api.exportar({numeros:['18095550104'],formato:'txt'});assert.equal(txt.data.toString(),'18095550104\n');
 await assert.rejects(()=>x.api.exportar({numeros:['18095550101'],formato:'txt'}));
});
