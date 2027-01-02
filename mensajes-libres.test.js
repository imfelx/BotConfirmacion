const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {crearMensajesLibres, inicioModoLibre, seleccionarDestinatarios, prepararArchivo, crearDestinatarios, estadoRegistro, recuperarInterrumpidos}=require('./mensajes-libres');
const fixture=(telefono,estado='Confirmado',autorizado=true)=>({telefono,nombre:'Cliente',estado,autorizado,envio:new Date(Date.now()-10000).toISOString()});
const Media={fromFilePath:p=>({ data:fs.readFileSync(p).toString('base64'),filename:path.basename(p) })};
test('audiencias respetan autorización y bajas',()=>{
  const a=fixture('18095550100'),b=fixture('18095550101','Baja'),c=fixture('18095550102','No asistirá'),d=fixture('18095550103','Confirmado',false);
  assert.deepEqual(seleccionarDestinatarios([a,b,c,d],'1'),[a,c]);
  assert.deepEqual(seleccionarDestinatarios([a,b,c,d],'2'),[a]);
  assert.deepEqual(seleccionarDestinatarios([a,b,c,d],'6','8095550100,8095550101'),[a]);
});
test('envía imagen con caption, evita duplicados y respeta bajas',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'msg-libres-'));
  try {
    const a=fixture('18095550100'),b=fixture('18095550101','Baja');
    const db={clientes:{[a.telefono]:a,[b.telefono]:b}};
    const sent=[];
    const libres=crearMensajesLibres({db,save(){},ask:async()=>'',confirmar:async()=>true,clientes:()=>[a,b],conectado:()=>true,obtenerChat:async c=>c.telefono,client:{sendMessage:async(...args)=>sent.push(args)},dir,MessageMedia:Media,ExcelJS:{}});
    fs.writeFileSync(path.join(dir,'adjuntos','foto.png'),'fake');
    const archivo=prepararArchivo(path.join(dir,'adjuntos'),'foto.png',Media);
    assert.throws(()=>prepararArchivo(path.join(dir,'adjuntos'),'../secret.png',Media));
    const campana={texto:'Hola {nombre}',destinatarios:crearDestinatarios([a,b],'Hola {nombre}',archivo)};
    await libres.ejecutarCampana(campana,archivo);
    await libres.ejecutarCampana(campana,archivo);
    assert.equal(sent.length,1);
    assert.equal(sent[0][2].caption,'Hola Cliente');
    assert.equal(a.estado,'Confirmado');
    assert.ok(inicioModoLibre(a)>0);
    assert.equal(estadoRegistro(campana.destinatarios[a.telefono]),'Enviado');
    assert.equal(estadoRegistro(campana.destinatarios[b.telefono]),'Excluido');
    const doc={tipo:'documento',media:{filename:'archivo.pdf'}};
    const segundo={texto:'Mira el archivo',destinatarios:crearDestinatarios([a],'Mira el archivo',doc)};
    await libres.ejecutarCampana(segundo,doc);
    assert.equal(sent.length,3);
    assert.equal(sent[2][2].sendMediaAsDocument,true);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('no se reintentan envíos inciertos y puede enviar texto sin archivo',()=>{
  const a=fixture('18095550100');
  const destinatarios=crearDestinatarios([a],'Hola',null);
  assert.equal(destinatarios[a.telefono].partes.texto,'Pendiente');
  destinatarios[a.telefono].partes.texto='En proceso';
  recuperarInterrumpidos([{destinatarios}]);
  assert.equal(estadoRegistro(destinatarios[a.telefono]),'Revisar envío');
});
