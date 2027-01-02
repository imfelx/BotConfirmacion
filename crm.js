const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID, createHash, timingSafeEqual } = require('node:crypto');
const { numero, respuesta } = require('./util');
const { crearImportacion } = require('./importacion');
const { crearEventos } = require('./eventos');
const { generarPDF } = require('./pdf-cotizacion');
const { seleccionarDestinatarios, prepararArchivo, crearDestinatarios, estadoRegistro } = require('./mensajes-libres');

const MAX_ARCHIVO = 20 * 1024 * 1024;
const ahora = () => new Date().toISOString();
const limpiar = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const normalizar = v => limpiar(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g,' ');
const autorizado = c => c?.autorizado === true && c.estado !== 'Baja';
const monto = (n, moneda) => new Intl.NumberFormat('es-DO', { style:'currency', currency:moneda }).format(n / 100);
const error = mensaje => { throw new Error(mensaje); };

function crearCRM({db, save, client, dir, MessageMedia, libres, conectado, clientes, obtenerChat, exportarAsistencia}) {
  db.crm ??= {};
  const crm = db.crm;
  crm.config ??= {empresa:'', moneda:'DOP', asistente:false};
  crm.productos ??= [];
  crm.faqs ??= [];
  crm.cotizaciones ??= [];
  crm.atencion ??= [];
  db.campanasLibres ??= [];
  const adjuntos = path.join(dir,'adjuntos');
  const pdfDir = path.join(dir,'cotizaciones');
  fs.mkdirSync(adjuntos,{recursive:true});
  fs.mkdirSync(pdfDir,{recursive:true});
  for (const c of db.campanasLibres) if (c.programacion?.estado === 'Enviando') c.programacion.estado = 'Revisión';
  for (const q of crm.cotizaciones) if (q.envio?.estado === 'En proceso') q.envio.estado = 'Revisar envío';
  const importacion=crearImportacion({db,save,client,conectado});
  const eventos=crearEventos({db,save,client,dir,MessageMedia,conectado,obtenerChat});
  save();

  function estadisticas() {
    const r = {contactos:clientes().length, autorizados:0, confirmados:0, noAsisten:0, pendientes:0, envios:0, entregados:0, leidos:0, errores:0, seguimiento:0, cotizaciones:crm.cotizaciones.length};
    const contar = (estado, ack) => {
      if (estado === 'Enviado') r.envios++;
      if (Number.isInteger(ack) && ack >= 2) r.entregados++;
      if (Number.isInteger(ack) && ack >= 3) r.leidos++;
      if (estado === 'Revisar envío' || estado === 'Sin WhatsApp' || ack === -1) r.errores++;
    };
    for (const c of clientes()) {
      if (autorizado(c)) r.autorizados++;
      if (c.estado === 'Confirmado') r.confirmados++;
      if (c.estado === 'No asistirá') r.noAsisten++;
      if (['Pendiente de respuesta','Revisar respuesta','Por enviar'].includes(c.estado)) r.pendientes++;
      if (c.envio) contar('Enviado',c.ack);
      else if (['Revisar envío','Sin WhatsApp','Error'].includes(c.estado)) contar(c.estado,c.ack);
      for (const s of Object.values(c.seguimientos || {})) contar(s.resultado,s.ack);
      if (c.ubicacionEnvio) contar(c.ubicacionEnvio.resultado,c.ubicacionEnvio.ack);
    }
    for (const c of db.campanasLibres) for (const r of Object.values(c.destinatarios)) {
      for (const [parte,estado] of Object.entries(r.partes)) contar(estado,r.acks?.[parte]);
    }
    for (const q of crm.cotizaciones) if (q.envio) contar(q.envio.estado,q.envio.ack);
    r.seguimiento=crm.atencion.filter(a=>a.estado==='Pendiente').length;
    return r;
  }
  function registrarAck(m, ack) {
    if (!Number.isInteger(ack)) return;
    const id=m?.id?._serialized;
    if (!id) return;
    let cambio=false;
    for (const c of clientes()) {
      if (c.mensajeId===id) { c.ack=ack; cambio=true; }
      for (const s of [...Object.values(c.seguimientos||{}),c.ubicacionEnvio].filter(Boolean)) {
        if (s.mensajeId===id) {s.ack=ack;cambio=true;}
      }
    }
    for (const c of db.campanasLibres) for (const r of Object.values(c.destinatarios)) {
      for (const [parte,mid] of Object.entries(r.ids||{})) if(mid===id){(r.acks??={})[parte]=ack;cambio=true;}
    }
    for (const q of crm.cotizaciones) if(q.envio?.mensajeId===id){q.envio.ack=ack;cambio=true;}
    if(cambio) save();
  }
  function estado() {
    return { conectado:conectado(), config:crm.config, stats:estadisticas(),
      clientes:clientes().map(c=>({telefono:c.telefono,nombre:c.nombre||'',estado:c.estado,autorizado:autorizado(c),consentimientoPendiente:c.consentimientoPendiente===true,etiquetas:c.etiquetas||[]})),
      productos:crm.productos, faqs:crm.faqs, atencion:crm.atencion, eventos:eventos.estado(),
      cotizaciones:crm.cotizaciones.map(q=>({id:q.id,cliente:q.cliente,fecha:q.fecha,total:q.total,moneda:q.moneda,envio:q.envio?.estado||'Sin enviar'})),
      campanas:db.campanasLibres.map(c=>({nombre:c.nombre,fecha:c.fecha,programacion:c.programacion||null,archivo:c.archivo?.nombre||'',destinatarios:Object.values(c.destinatarios).length,
        estados:Object.values(c.destinatarios).reduce((a,r)=>{const s=estadoRegistro(r);a[s]=(a[s]||0)+1;return a;},{}),
        entregados:Object.values(c.destinatarios).filter(r=>Object.keys(r.partes).every(p=>r.acks?.[p]>=2)).length,
        leidos:Object.values(c.destinatarios).filter(r=>Object.keys(r.partes).every(p=>r.acks?.[p]>=3)).length})) };
  }
  function guardarContacto(b) {
    const tel=numero(b.telefono);
    if(!tel) error('Número inválido.');
    let c=db.clientes[tel];
    if(!c) {
      if(b.consentimiento!==true) error('Se requiere autorización del cliente.');
      c=db.clientes[tel]={telefono:tel,nombre:'',estado:'Por enviar',autorizado:true};
    }
    c.nombre=limpiar(b.nombre,120);
    c.etiquetas=[...new Set(limpiar(b.etiquetas,300).split(',').map(x=>x.trim()).filter(Boolean))].slice(0,12);
    if(b.baja===true){c.autorizado=false;c.estado='Baja';delete c.consentimientoPendiente;}
    else if(b.consentimiento===true&&c.consentimientoPendiente===true&&c.estado!=='Baja'){c.autorizado=true;delete c.consentimientoPendiente;c.fechaConsentimiento=ahora();}
    save();
  }
  function guardarProducto(b) {
    const sku=limpiar(b.sku,40).toUpperCase();
    const nombre=limpiar(b.nombre,140);
    const precio=Math.round(Number(b.precio)*100);
    const stock=b.stock===''||b.stock==null?null:Number(b.stock);
    if(!/^[A-Z0-9._-]{1,40}$/.test(sku)||!nombre||b.precio===''||!Number.isSafeInteger(precio)||precio<0||precio>100000000000||stock!==null&&(!Number.isInteger(stock)||stock<0)) error('Revisa el SKU, nombre, precio y stock.');
    const anterior=crm.productos.find(p=>p.sku===sku);
    const p={sku,nombre,precio,stock,descripcion:limpiar(b.descripcion,500),categoria:limpiar(b.categoria,80),activo:b.activo!==false};
    if(anterior) Object.assign(anterior,p); else crm.productos.push(p);
    save();
  }
  function guardarFAQ(b) {
    const palabras=limpiar(b.palabras,240);
    const texto=limpiar(b.texto,2000);
    if(!palabras||!texto) error('Escribe palabras clave y respuesta.');
    const existente=crm.faqs.find(x=>x.id===b.id);
    if(existente) Object.assign(existente,{palabras,texto});else crm.faqs.push({id:randomUUID(),palabras,texto});
    save();
  }
  function guardarConfig(b) {
    const moneda=limpiar(b.moneda,3).toUpperCase();
    if(!['DOP','USD','EUR'].includes(moneda)) error('Moneda inválida.');
    if(moneda!==crm.config.moneda && crm.productos.length) error('No cambies la moneda con productos existentes: evita reinterpretar precios.');
    crm.config={empresa:limpiar(b.empresa,100),moneda,asistente:b.asistente===true};
    save();
  }
  function guardarAdjunto(b) {
    const ext=path.extname(limpiar(b.nombre,200)).toLowerCase();
    const permitidos=['.jpg','.jpeg','.png','.webp','.gif','.mp4','.mp3','.ogg','.m4a','.wav','.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx','.txt','.zip'];
    if(!permitidos.includes(ext)||typeof b.base64!=='string'||b.base64.length>Math.ceil(MAX_ARCHIVO/3)*4+8) error('Archivo no admitido o mayor de 20 MB.');
    const data=Buffer.from(b.base64,'base64');
    if(!data.length||data.length>MAX_ARCHIVO) error('Tamaño de archivo inválido.');
    const nombre=randomUUID().slice(0,8)+'-'+path.basename(limpiar(b.nombre,180)).replace(/[^a-zA-Z0-9._-]/g,'_');
    fs.writeFileSync(path.join(adjuntos,nombre),data,{flag:'wx',mode:0o600});
    return nombre;
  }
  function grupoCampana(b) {
    const grupo=limpiar(b.grupo,2);
    if(grupo==='7') return clientes().filter(c=>autorizado(c)&&(c.etiquetas||[]).some(t=>normalizar(t)===normalizar(b.etiqueta)));
    return seleccionarDestinatarios(clientes(),grupo,limpiar(b.numeros,100000));
  }
  function crearCampana(b) {
    const nombre=limpiar(b.nombre,100);
    const texto=limpiar(b.texto,10000);
    if(!nombre||db.campanasLibres.some(c=>c.nombre.toLowerCase()===nombre.toLowerCase())) error('El nombre debe ser único.');
    if(b.consentimiento!==true) error('Confirma que los destinatarios autorizaron este contenido.');
    const lista=grupoCampana(b);
    if(!lista.length) error('No hay contactos autorizados en el grupo.');
    const archivo=prepararArchivo(adjuntos,limpiar(b.archivo,200),MessageMedia);
    if(!texto&&!archivo) error('Escribe un mensaje o selecciona un archivo.');
    const cuando=b.cuando?Date.parse(b.cuando):Date.now();
    if(!Number.isFinite(cuando)||b.cuando&&cuando<Date.now()-5000) error('Fecha de envío inválida o pasada.');
    const c={nombre,fecha:ahora(),texto,archivo:archivo?{nombre:archivo.nombre,huella:archivo.huella,tipo:archivo.tipo}:null,
      destinatarios:crearDestinatarios(lista,texto,archivo),programacion:{fecha:new Date(cuando).toISOString(),estado:'Programada'}};
    db.campanasLibres.push(c);save();
    return {nombre,total:lista.length};
  }
  let procesando=false;
  async function revisarProgramadas() {
    if(procesando||!conectado()) return;
    procesando=true;
    try {
      for(const c of db.campanasLibres) {
        if(!conectado()) break;
        const p=c.programacion;
        if(p?.estado!=='Programada'||Date.parse(p.fecha)>Date.now()) continue;
        if(Date.now()-Date.parse(p.fecha)>3600000){p.estado='Vencida';save();continue;}
        try {
          const archivo=c.archivo?prepararArchivo(adjuntos,c.archivo.nombre,MessageMedia):null;
          if(archivo&&archivo.huella!==c.archivo.huella) error('El archivo cambió desde que se programó.');
          p.estado='Enviando';save();
          await libres.ejecutarCampana(c,archivo);
          p.estado=Object.values(c.destinatarios).some(r=>['Pendiente','Revisar envío'].includes(estadoRegistro(r)))?'Revisión':'Finalizada';
        } catch(e){p.estado='Revisión';p.error=e.message;console.error('Campaña:',c.nombre,e.message);}
        save();
      }
    } finally {procesando=false;}
  }
  function cancelarCampana(b) {
    const c=db.campanasLibres.find(x=>x.nombre===b.nombre);
    if(c?.programacion?.estado!=='Programada') error('Solo se pueden cancelar campañas pendientes.');
    c.programacion.estado='Cancelada';save();
  }

  async function crearCotizacion(b) {
    const items=Array.isArray(b.items)?b.items:[];
    if(!items.length||items.length>30) error('Agrega entre 1 y 30 artículos.');
    const lineas=items.map(item=>{
      const p=crm.productos.find(x=>x.sku===limpiar(item.sku,40).toUpperCase()&&x.activo);
      const cantidad=Number(item.cantidad);
      if(!p||!Number.isInteger(cantidad)||cantidad<1||cantidad>10000) error('Artículo o cantidad inválidos.');
      if(p.stock!==null && cantidad>p.stock) error('Cantidad superior al stock registrado de '+p.sku);
      return {sku:p.sku,nombre:p.nombre,precio:p.precio,cantidad,total:p.precio*cantidad};
    });
    const q={id:randomUUID(),cliente:limpiar(b.cliente,120)||'Cliente',telefono:numero(b.telefono)||'',fecha:ahora(),
      moneda:crm.config.moneda,empresa:crm.config.empresa,lineas,total:lineas.reduce((a,x)=>a+x.total,0),nota:limpiar(b.nota,600)};
    generarPDF(q,path.join(pdfDir,q.id+'.pdf'));
    crm.cotizaciones.push(q);save();return q;
  }
  async function enviarCotizacion(q, chatId) {
    if(!conectado()||!chatId||q.envio) error('No se puede enviar; revisa conexión o registro previo.');
    q.envio={estado:'En proceso',fecha:ahora()};save();
    try {
      const enviado=await client.sendMessage(chatId,MessageMedia.fromFilePath(path.join(pdfDir,q.id+'.pdf')),{sendMediaAsDocument:true});
      q.envio.estado='Enviado';q.envio.mensajeId=enviado?.id?._serialized||'';q.envio.ack=enviado?.ack;
    } catch(e){q.envio.estado='Revisar envío';q.envio.error=e.message;throw e;}
    finally{save();}
  }
  const productoTexto=p=>p.sku+' · '+p.nombre+' — '+monto(p.precio,crm.config.moneda)+(p.stock===null?'':p.stock===0?' (sin existencia)':' (stock '+p.stock+')');
  async function atender(m,c) {
    if(!m?.from||m.fromMe||m.from.endsWith('@g.us')||m.from==='status@broadcast'||respuesta(m.body)==='Baja'||c?.estado==='Baja'||c?.autorizado===false) return false;
    if(await eventos.atender(m,c))return true;
    const bloqueado=crm.atencion.find(a=>a.chat===m.from&&a.estado==='Pendiente');
    if(bloqueado) return true;
    if(!crm.config.asistente) return false;
    const t=normalizar(m.body);
    if(!t) return false;
    const enviar=txt=>client.sendMessage(m.from,txt);
    const solicitar=/^(?:asesor|vendedor|humano|hablar con (?:un |una )?(?:asesor|vendedor|persona))$/.test(t);
    if(solicitar) {
      crm.atencion.push({id:randomUUID(),chat:m.from,telefono:c?.telefono||'',nombre:c?.nombre||'',fecha:ahora(),estado:'Pendiente'});
      save();await enviar('Hemos registrado su solicitud de atención con un vendedor. Gracias por contactarnos.');
      return true;
    }
    if(t==='menu'||t==='ayuda'){
      await enviar('Opciones: CATÁLOGO · PRECIO [SKU] · COTIZAR [SKU] [cantidad] · ASESOR. También puede consultar nuestras preguntas frecuentes.');return true;
    }
    if(t==='catalogo'){
      const activos=crm.productos.filter(p=>p.activo);
      await enviar(activos.length?'Catálogo:\n'+activos.slice(0,15).map(productoTexto).join('\n')+'\nEscriba PRECIO [SKU] o COTIZAR [SKU] [cantidad].':'El catálogo todavía no está disponible. Escriba ASESOR para solicitar atención.');return true;
    }
    const precio=t.match(/^precio\s+([\w.-]+)$/);
    if(precio){const p=crm.productos.find(p=>p.sku===precio[1].toUpperCase()&&p.activo);await enviar(p?productoTexto(p):'Producto no encontrado. Escriba CATÁLOGO.');return true;}
    const cot=t.match(/^cotizar\s+([\w.-]+)(?:\s+(\d+))?$/);
    if(cot){
      try{
        const q=await crearCotizacion({cliente:c?.nombre,telefono:c?.telefono,items:[{sku:cot[1],cantidad:Number(cot[2]||1)}]});
        await enviarCotizacion(q,m.from);
      }catch(e){await enviar('No se pudo generar la cotización. Escriba ASESOR para solicitar atención.');console.error('Cotización:',e.message);}
      return true;
    }
    const faq=crm.faqs.find(f=>f.palabras.split(',').some(k=>normalizar(k)===t));
    if(faq){await enviar(faq.texto);return true;}
    return false;
  }
  function resolverAtencion(b) {
    const a=crm.atencion.find(x=>x.id===b.id);
    if(!a) error('Solicitud no encontrada.');
    a.estado='Resuelta';a.resuelta=ahora();save();
  }
  return {estado,guardarContacto,guardarProducto,guardarFAQ,guardarConfig,guardarAdjunto,crearCampana,cancelarCampana,
    generarReporte: tipo => tipo === "envios" ? libres.historial() : exportarAsistencia(),
    revisarProgramadas, eventos, importacion, crearCotizacion,enviarCotizacion,atender,resolverAtencion,registrarAck,crm,pdfDir,obtenerChat,db,save};
}

function iniciarPanel(api,{password=process.env.CRM_PASSWORD,port=Number(process.env.CRM_PORT||3000)}={}) {
  if(!password||password.length<12) {console.log('Panel CRM desactivado. Define CRM_PASSWORD (mínimo 12 caracteres) antes de npm start.');return null;}
  const hash=v=>createHash('sha256').update(v).digest();
  const expected=hash('admin:'+password);
  const web=path.join(__dirname,'web');
  const estaticos={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
  const json=(res,cuerpo,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(cuerpo));};
  async function leer(req){
    if(!String(req.headers['content-type']).startsWith('application/json')) error('Se requiere JSON.');
    let n=0;const chunks=[];
    for await(const c of req){n+=c.length;if(n>29*1024*1024)error('Solicitud demasiado grande.');chunks.push(c);}
    const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!b||typeof b!=='object'||Array.isArray(b))error('Solicitud inválida.');
    return b;
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    const auth=String(req.headers.authorization||'');
    if(!auth.startsWith('Basic ')||!timingSafeEqual(hash(Buffer.from(auth.slice(6),'base64').toString()),expected)){
      res.setHeader('WWW-Authenticate','Basic realm="BotCRM"');return json(res,{error:'Autenticación requerida'},401);
    }
    const u=new URL(req.url,'http://localhost');
    try{
      if(req.method==='GET'&&estaticos[u.pathname]) {
        const [name,type]=estaticos[u.pathname];res.writeHead(200,{'Content-Type':type});return res.end(fs.readFileSync(path.join(web,name)));
      }
      if(req.method==='GET'&&u.pathname==='/api/importacion') return json(res,api.importacion.estado());
      if(req.method==='GET'&&u.pathname==='/api/estado') return json(res,api.estado());
      const pdf=u.pathname.match(/^\/api\/pdf\/([a-f0-9-]{36})$/);
      if(req.method==='GET'&&pdf){
        if(!api.crm.cotizaciones.some(q=>q.id===pdf[1])) return json(res,{error:'No encontrada'},404);
        const buffer=fs.readFileSync(path.join(api.pdfDir,pdf[1]+'.pdf'));
        res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="cotizacion-'+pdf[1].slice(0,8)+'.pdf"'});return res.end(buffer);
      }
      if(req.method==='GET'&&u.pathname==='/api/eventos/excel'){
        const buffer=await api.eventos.excel(u.searchParams.get('id'));
        res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="evento.xlsx"'});return res.end(buffer);
      }
      if(req.method==='GET'&&u.pathname==='/api/reportes'){
        const tipo=u.searchParams.get('tipo')==='envios'?'envios':'asistencia';
        await api.generarReporte(tipo);
        const name=tipo==='envios'?'envios-libres.xlsx':'asistencia.xlsx';
        const archivo=path.join(path.dirname(api.pdfDir),name);
        if(!fs.existsSync(archivo)) return json(res,{error:'Genera el reporte con opción 4 o 14 del bot.'},404);
        res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="'+name+'"'});return res.end(fs.readFileSync(archivo));
      }
      if(req.method!=='POST'||req.headers['x-crm-request']!=='1') return json(res,{error:'Ruta no disponible'},404);
      const b=await leer(req);
      let resultado;
      switch(u.pathname){
        case '/api/importacion/leer': resultado=await api.importacion.leer();break;
        case '/api/importacion/guardar': {
          if(b.evento&&b.consentimiento!==true)error('Confirma la autorización para agregar invitados.');
          if(b.evento&&!api.eventos.estado().some(e=>e.id===b.evento&&e.estado==='Activo'))error('Selecciona un evento activo.');
          resultado=api.importacion.guardar(b);
          if(b.evento&&resultado.habilitados.length){
            resultado.invitados=0;
            for(let i=0;i<resultado.habilitados.length;i+=2000){const r=api.eventos.agregar({id:b.evento,numeros:resultado.habilitados.slice(i,i+2000).join(','),consentimiento:true});resultado.invitados+=r.total;}
          }break;
        }
        case '/api/importacion/exportar': {
          const f=await api.importacion.exportar(b);res.writeHead(200,{'Content-Type':f.tipo,'Content-Disposition':'attachment; filename="'+f.nombre+'"'});return res.end(f.data);
        }
        case '/api/eventos/guardar': resultado=api.eventos.guardar(b);break;
        case '/api/eventos/invitados': resultado=api.eventos.agregar(b);break;
        case '/api/eventos/programar': resultado=api.eventos.programar(b);void api.eventos.revisar();break;
        case '/api/eventos/cancelar': api.eventos.cancelar(b);break;
        case '/api/eventos/cerrar': api.eventos.cerrar(b);break;
        case '/api/eventos/checkin': resultado=api.eventos.checkin(b);break;
        case '/api/contacto': api.guardarContacto(b);break;
        case '/api/producto': api.guardarProducto(b);break;
        case '/api/faq': api.guardarFAQ(b);break;
        case '/api/faq/eliminar': api.crm.faqs=api.crm.faqs.filter(f=>f.id!==b.id);api.save();break;
        case '/api/config': api.guardarConfig(b);break;
        case '/api/adjunto': resultado={nombre:api.guardarAdjunto(b)};break;
        case '/api/campana': resultado=api.crearCampana(b);void api.revisarProgramadas();break;
        case '/api/campana/cancelar': api.cancelarCampana(b);break;
        case '/api/cotizacion': resultado=await api.crearCotizacion(b);break;
        case '/api/cotizacion/enviar': {
          if(b.consentimiento!==true)error('Confirma el envío autorizado.');
          const q=api.crm.cotizaciones.find(x=>x.id===b.id);
          const c=api.db.clientes[numero(b.telefono)];
          if(!q||!autorizado(c))error('Cotización o contacto autorizado no encontrado.');
          await api.enviarCotizacion(q,await api.obtenerChat(c));break;
        }
        case '/api/atencion/resolver': api.resolverAtencion(b);break;
        default:return json(res,{error:'Ruta no disponible'},404);
      }
      return json(res,{ok:true,resultado});
    }catch(e){console.error('CRM:',e.message);if(!res.headersSent)json(res,{error:e.message},400);else res.end();}
  });
  server.on('error',e=>console.error('Panel CRM:',e.message));
  server.listen(port,'127.0.0.1',()=>console.log('Panel CRM en puerto '+port+' (privado). Usuario: admin.'));
  return server;
}
module.exports={crearCRM,iniciarPanel};


