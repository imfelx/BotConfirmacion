'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=v=>v?new Date(v).toLocaleString('es-DO',{timeZone:'America/Santo_Domingo'}):'—';
const money=(v,moneda=state?.config.moneda||'DOP')=>new Intl.NumberFormat('es-DO',{style:'currency',currency:moneda}).format(v/100);
let state=null;
const pages={inicio:'Resumen',contactos:'Clientes',importacion:'Importar WhatsApp',campanas:'Campañas',eventos:'Eventos',productos:'Catálogo',cotizaciones:'Cotizaciones',atencion:'Atención',configuracion:'Configuración'};
function go(page){for(const k of Object.keys(pages))$(k).hidden=k!==page;document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page));$('page-title').textContent=pages[page];if(page==='importacion')loadImports();}
function notify(msg,err=false){const a=$('alert');a.textContent=msg;a.classList.toggle('error',err);a.hidden=false;}
async function api(url,body){const r=await fetch(url,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json','x-crm-request':'1'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error||'Error de conexión.');return j;}
const badge=s=>'<span class="badge '+(['Confirmado','Enviado','Finalizada','Resuelta','Autorizado'].includes(s)?'good':['Baja','No asistirá','Cancelada','Sin WhatsApp'].includes(s)?'bad':'warn')+'">'+esc(s)+'</span>';
const table=(headers,rows)=>rows.length?'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<div class="empty">No hay registros.</div>';
const action=(name,id,label)=>'<button class="secondary" data-action="'+esc(name)+'" data-id="'+esc(id)+'">'+esc(label)+'</button>';
const rowStat=(k,v)=>'<div class="row-stat"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>';
const clean=v=>String(v??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
function renderContacts(){
 const q=clean($('search-contacts').value);
 $('contacts-table').innerHTML=table(['Nombre','Teléfono','Estado','Autorización','Etiquetas','Acciones'],state.clientes.filter(c=>clean([c.nombre,c.telefono,...c.etiquetas].join(' ')).includes(q)).map(c=>[esc(c.nombre||'Sin nombre'),esc(c.telefono),badge(c.estado),badge(c.autorizado?'Autorizado':c.consentimientoPendiente?'Pendiente':'No autorizado'),c.etiquetas.map(t=>'<span class="tag">'+esc(t)+'</span>').join('')||'—',action('edit-contact',c.telefono,'Editar')]));
}
function renderProducts(){
 const q=clean($('search-products').value);
 $('products-table').innerHTML=table(['SKU','Producto','Categoría','Precio','Stock','Estado',''],state.productos.filter(p=>clean([p.sku,p.nombre,p.categoria].join(' ')).includes(q)).map(p=>[esc(p.sku),esc(p.nombre),esc(p.categoria),esc(money(p.precio)),esc(p.stock??'—'),badge(p.activo?'Disponible':'Inactivo'),action('edit-product',p.sku,'Editar')]));
 $('quote-products').innerHTML='<div class="product-list">'+(state.productos.filter(p=>p.activo).map(p=>rowStat(p.sku+' · '+p.nombre,money(p.precio))).join('')||'<p>Agrega productos al catálogo.</p>')+'</div>';
}
function campaignRows(list){return table(['Nombre','Fecha','Destinatarios','Enviados','Entregados','Leídos','Estado',''],list.map(c=>[esc(c.nombre),esc(date(c.programacion?.fecha||c.fecha)),esc(c.destinatarios),esc(c.estados.Enviado||0),esc(c.entregados),esc(c.leidos),badge(c.programacion?.estado||'Manual'),c.programacion?.estado==='Programada'?action('cancel',c.nombre,'Cancelar'):'—']));}
function render(){
 const s=state.stats;
 $('connection').classList.toggle('online',state.conectado);$('connection').textContent=state.conectado?'● WhatsApp conectado':'○ WhatsApp desconectado';
 $('empresa-title').textContent=state.config.empresa||'Tu centro de operaciones';
 $('metrics').innerHTML=[['Clientes autorizados',s.autorizados],['Mensajes enviados',s.envios],['Cotizaciones',s.cotizaciones],['Atención pendiente',s.seguimiento]].map(([k,v])=>'<div class="metric"><span>'+esc(k)+'</span><strong>'+v+'</strong></div>').join('');
 $('attendance').innerHTML=rowStat('Confirmados',s.confirmados)+rowStat('No asistirán',s.noAsisten)+rowStat('Pendientes o en revisión',s.pendientes);
 $('delivery').innerHTML=rowStat('Entregas registradas',s.entregados)+rowStat('Lecturas registradas',s.leidos)+rowStat('Errores / revisión',s.errores)+'<p class="muted">Las cifras dependen de los estados de entrega que WhatsApp comunica; los envíos históricos pueden no tenerlos.</p>';
 $('recent').innerHTML=campaignRows(state.campanas.slice(-5).reverse());$('campaign-table').innerHTML=campaignRows([...state.campanas].reverse());
 renderContacts();renderProducts();renderEvents();
 $('quote-table').innerHTML=table(['Cliente','Fecha','Total','Envío','Acciones'],[...state.cotizaciones].reverse().map(q=>[esc(q.cliente),esc(date(q.fecha)),esc(money(q.total,q.moneda)),badge(q.envio),'<div class="actions"><a class="secondary" href="/api/pdf/'+esc(q.id)+'">PDF</a>'+ (q.envio==='Sin enviar'?action('send-quote',q.id,'Enviar'):'')+'</div>']));
 $('handoff-table').innerHTML=table(['Cliente','Chat / teléfono','Fecha','Estado',''],[...state.atencion].reverse().map(a=>[esc(a.nombre||'Cliente'),esc(a.telefono||a.chat),esc(date(a.fecha)),badge(a.estado),a.estado==='Pendiente'?action('resolve',a.id,'Resolver'):'—']));
 $('assistant-badge').textContent=state.config.asistente?'Asistente activo':'Asistente pausado';
 $('assistant-badge').classList.toggle('online',state.config.asistente);
 $('faq-table').innerHTML=table(['Frases','Respuesta','Acciones'],state.faqs.map(f=>[esc(f.palabras),esc(f.texto),'<div class="actions">'+action('edit-faq',f.id,'Editar')+action('delete-faq',f.id,'Eliminar')+'</div>']));
 const f=$('settings-form');if(!f.matches(':focus-within')){f.elements.empresa.value=state.config.empresa;f.elements.moneda.value=state.config.moneda;f.elements.asistente.checked=state.config.asistente;}
 preview();
}
function renderEvents(){
 const events=state.eventos||[];
 const active=events.filter(e=>e.estado==='Activo');
 for(const sel of document.querySelectorAll('.event-select')){
   const prev=sel.value;sel.innerHTML='<option value="">Seleccionar evento</option>'+active.map(e=>'<option value="'+esc(e.id)+'">'+esc(e.nombre)+'</option>').join('');
   if(active.some(e=>e.id===prev))sel.value=prev;else if(active.length===1&&sel.name!=='evento')sel.value=active[0].id;
 }
 const sel=$('event-detail'),prev=sel.value;sel.innerHTML=events.map(e=>'<option value="'+esc(e.id)+'">'+esc(e.nombre)+'</option>').join('');
 if(events.some(e=>e.id===prev))sel.value=prev;
 $('events-table').innerHTML=table(['Evento','Fecha','Invitados','Confirmados','Estado','Acciones'],events.map(e=>[esc(e.nombre),esc(date(e.fecha)),esc(e.resumen.total),esc(e.resumen.confirmados),badge(e.estado),'<div class="actions">'+action('event-view',e.id,'Ver')+'<a class="secondary" href="/api/eventos/excel?id='+encodeURIComponent(e.id)+'">Excel</a>'+(e.estado==='Activo'?action('event-edit',e.id,'Editar')+action('event-close',e.id,'Cerrar'):'')+'</div>']));
 renderEventDetail();
}
function renderEventDetail(){
 const e=state?.eventos?.find(e=>e.id===$('event-detail').value);
 if(!e){for(const id of ['event-summary','event-jobs','event-list'])$(id).innerHTML='';return;}
 const r=e.resumen;
 $('event-summary').innerHTML='<h3>'+esc(e.nombre)+'</h3><p class="muted">'+esc(e.legacy?'Historial del registro anterior · fecha no registrada':date(e.fecha)+' · '+e.lugar)+' · '+esc(e.codigo)+'</p><div class="metrics">'+Object.entries({Invitados:r.total,Confirmados:r.confirmados,'No asistirán':r.noAsisten,Pendientes:r.pendientes,Espera:r.espera,Bajas:r.bajas,'Entradas registradas':r.asistieron}).map(([k,v])=>'<div class="metric"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div>';
 $('event-jobs').innerHTML=table(['Envío','Fecha','Estado','Destinatarios','Enviados',''],e.trabajos.map(j=>[esc(j.tipo),esc(date(j.fecha)),badge(j.estado),esc(Object.keys(j.destinatarios).length),esc(Object.values(j.destinatarios).filter(s=>s==='Enviado').length),j.estado==='Programada'?action('event-cancel',e.id+'|'+j.id,'Cancelar'):'—']));
 $('event-list').innerHTML=table(['Nombre','Teléfono','Asistencia','Invitación','Entrada','Baja'],e.invitados.map(g=>[esc(g.nombre),esc(g.telefono),badge(g.estado)+(g.estadoAnterior&&g.estadoAnterior!==g.estado?' <small>'+esc(g.estadoAnterior)+'</small>':''),badge(g.invitacion?.estado||'Sin enviar'),esc(g.checkin?date(g.checkin):g.ticket||'—'),g.baja?'Sí':'No']));
}
async function uploadEventImage(file){
 if(file.size>20*1024*1024)throw Error('El archivo supera 20 MB.');
 const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
 const j=await api('/api/adjunto',{nombre:file.name,base64});return j.resultado.nombre;
}
let imports={contactos:[],fecha:null},selectedImports=new Set(),importPage=0;
const importPageSize=100;
function importFiltered(){
 const q=clean($('import-search').value),src=$('import-source').value,cons=$('import-consent-filter').value;
 return imports.contactos.filter(c=>clean(c.nombre+' '+c.telefono).includes(q)&&(!src||src==='agenda'&&c.contacto||src==='chat'&&c.chat)&&(!cons||cons==='si'&&c.autorizado||cons==='no'&&!c.autorizado));
}
function renderImports(){
 const valid=new Set(imports.contactos.map(c=>c.telefono));selectedImports=new Set([...selectedImports].filter(t=>valid.has(t)));
 const rows=importFiltered(),pages=Math.max(1,Math.ceil(rows.length/importPageSize));importPage=Math.min(importPage,pages-1);
 $('import-stats').textContent=imports.fecha?imports.contactos.length+' contactos disponibles · '+imports.noResueltos+' identificadores sin número recuperable · '+imports.omitidos+' excluidos · '+(imports.avisos||[]).join(' '):'Haz clic en Leer WhatsApp con el bot conectado.';
 $('import-selection').textContent=selectedImports.size+' seleccionados · '+rows.length+' filtrados';
 $('import-page').textContent=(importPage+1)+' / '+pages;$('import-prev').disabled=importPage===0;$('import-next').disabled=importPage>=pages-1;
 $('import-table').innerHTML=table(['Elegir','Nombre','Teléfono','Origen','Autorización','CRM'],rows.slice(importPage*importPageSize,(importPage+1)*importPageSize).map(c=>['<input type="checkbox" data-import-number="'+esc(c.telefono)+'" aria-label="Seleccionar '+esc(c.telefono)+'" '+(selectedImports.has(c.telefono)?'checked':'')+'>',esc(c.nombre||'Sin nombre'),esc(c.telefono),esc([c.contacto?'Agenda':'',c.chat?'Chat':''].filter(Boolean).join(' + ')),badge(c.autorizado?'Autorizado':'Pendiente'),c.registrado?'Registrado':'Nuevo']));
}
async function loadImports(){try{imports=await api('/api/importacion');renderImports();}catch(e){notify(e.message,true);}}
$('import-read').addEventListener('click',async()=>{const b=$('import-read');b.disabled=true;b.textContent='Leyendo WhatsApp…';try{const j=await api('/api/importacion/leer',{});imports=j.resultado;selectedImports.clear();importPage=0;renderImports();notify('Lectura completada. Selecciona los contactos.');}catch(e){notify(e.message,true);}finally{b.disabled=false;b.textContent='Leer WhatsApp';}});
for(const id of ['import-search','import-source','import-consent-filter'])$(id).addEventListener('input',()=>{importPage=0;renderImports();});
$('import-table').addEventListener('change',e=>{const t=e.target.dataset.importNumber;if(!t)return;e.target.checked?selectedImports.add(t):selectedImports.delete(t);$('import-selection').textContent=selectedImports.size+' seleccionados · '+importFiltered().length+' filtrados';});
$('import-all').addEventListener('click',()=>{for(const c of importFiltered())selectedImports.add(c.telefono);renderImports();});
$('import-none').addEventListener('click',()=>{selectedImports.clear();renderImports();});
$('import-prev').addEventListener('click',()=>{importPage--;renderImports();});
$('import-next').addEventListener('click',()=>{importPage++;renderImports();});
async function refresh(){try{state=await api('/api/estado');render();}catch(e){notify(e.message,true);}}
function formData(f){const b=Object.fromEntries(new FormData(f));for(const c of f.querySelectorAll('input[type=checkbox]'))b[c.name]=c.checked;return b;}
function tel(v){let n=String(v||'').replace(/\D/g,'');return /^(809|829|849)\d{7}$/.test(n)?'1'+n:n;}
function audiencia(f){const b=formData(f),g=b.grupo;const nums=new Set(String(b.numeros||'').split(/[,;\n]/).map(tel));const estados={2:['Confirmado'],3:['No asistirá'],4:['Revisar respuesta','Pendiente de respuesta'],5:['Por enviar']};return state?.clientes.filter(c=>c.autorizado&&(g==='1'||g==='6'&&nums.has(c.telefono)||g==='7'&&c.etiquetas.some(t=>clean(t)===clean(b.etiqueta))||estados[g]?.includes(c.estado)))||[];}
function preview(){const f=$('campaign-form');const g=f.elements.grupo.value;$('specific-row').hidden=g!=='6';$('tag-row').hidden=g!=='7';$('message-preview').textContent=f.elements.texto.value||'Tu mensaje aparecerá aquí.';$('audience-count').textContent=audiencia(f).length;$('file-preview').textContent=f.elements.archivo.files[0]?.name||'Ninguno';$('date-preview').textContent=f.elements.cuando.value?date(f.elements.cuando.value):'Ahora';}
function bindForm(id,handler){const f=$(id);f.addEventListener('submit',async e=>{e.preventDefault();const btn=e.submitter;btn.disabled=true;try{await handler(formData(f),f);await refresh();}catch(e){notify(e.message,true);}finally{btn.disabled=false;}});}
bindForm('contact-form',async(b,f)=>{await api('/api/contacto',b);notify('Cliente guardado.');f.reset();});
bindForm('product-form',async(b,f)=>{await api('/api/producto',b);notify('Producto guardado.');f.reset();});
bindForm('faq-form',async(b,f)=>{await api('/api/faq',b);notify('Respuesta guardada.');f.reset();f.elements.id.value='';});
bindForm('settings-form',async b=>{await api('/api/config',b);notify('Configuración guardada.');});
bindForm('quote-form',async(b,f)=>{b.items=String(b.items).split(/\r?\n/).filter(l=>l.trim()).map(l=>{const [sku,cantidad]=l.split(',');return {sku:sku?.trim(),cantidad:Number(cantidad)};});const j=await api('/api/cotizacion',b);notify('Cotización generada. Descarga el PDF en el historial.');f.reset();});
bindForm('campaign-form',async(b,f)=>{
 const total=audiencia(f).length;if(!total)throw Error('No hay destinatarios autorizados en ese grupo.');
 if(!b.consentimiento)throw Error('Confirma la autorización.');
 const file=f.elements.archivo.files[0];if(!b.texto.trim()&&!file)throw Error('Escribe un mensaje o selecciona un archivo.');
 if(file&&file.size>20*1024*1024)throw Error('El archivo supera 20 MB.');
 if(!confirm('¿Confirmas '+total+' destinatarios autorizados para '+b.nombre+'?'))return;
 if(file){const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});const j=await api('/api/adjunto',{nombre:file.name,base64});b.archivo=j.resultado.nombre;}else b.archivo='';
 if(b.cuando)b.cuando=new Date(b.cuando).toISOString();
 await api('/api/campana',b);notify('Campaña guardada. El bot enviará cuando corresponda y esté conectado.');f.reset();preview();
});
bindForm('event-form',async(b,f)=>{const file=f.elements.imagen.files[0];delete b.imagen;if(file)b.archivo=await uploadEventImage(file);b.fecha=new Date(b.fecha).toISOString();await api('/api/eventos/guardar',b);notify('Evento guardado.');f.reset();});
$('event-guests').elements.lista.addEventListener('change',async e=>{const f=e.target.files[0];if(f){if(f.size>200000){notify('El TXT supera el tamaño permitido.',true);return;}$('event-guests').elements.numeros.value=await f.text();}});
bindForm('event-guests',async(b,f)=>{delete b.lista;const j=await api('/api/eventos/invitados',b);notify(j.resultado.total+' invitados agregados. '+j.resultado.bajas+' números excluidos por falta de autorización o baja.');$('event-detail').value=b.id;f.elements.numeros.value='';f.elements.lista.value='';});
bindForm('event-send',async(b,f)=>{if(!confirm('¿Confirmas el envío a los invitados elegibles de este evento?'))return;if(b.cuando)b.cuando=new Date(b.cuando).toISOString();const j=await api('/api/eventos/programar',b);notify('Envío registrado para '+j.resultado.total+' invitados.');$('event-detail').value=b.id;f.elements.texto.value='';f.elements.cuando.value='';});
bindForm('event-checkin',async(b,f)=>{const j=await api('/api/eventos/checkin',b);notify('Entrada registrada: '+j.resultado);f.elements.codigo.value='';});
$('event-detail').addEventListener('change',renderEventDetail);
bindForm('import-save',async(b,f)=>{
 if(!selectedImports.size)throw Error('Selecciona al menos un contacto.');
 if(b.evento&&!b.consentimiento)throw Error('Debes confirmar la autorización para agregar a un evento.');
 if(!confirm('¿Guardar '+selectedImports.size+' contactos seleccionados'+(b.consentimiento?' con autorización confirmada':' sin autorizar nuevos envíos')+'?'))return;
 b.numeros=[...selectedImports];const j=await api('/api/importacion/guardar',b),r=j.resultado;
 notify(r.nuevos+' contactos nuevos, '+r.autorizados+' autorizaciones registradas'+(b.evento?', '+(r.invitados||0)+' invitados agregados':'')+'.');f.reset();await loadImports();
});
bindForm('import-export',async b=>{
 if(!selectedImports.size)throw Error('Selecciona al menos un contacto.');
 const r=await fetch('/api/importacion/exportar',{method:'POST',headers:{'content-type':'application/json','x-crm-request':'1'},body:JSON.stringify({numeros:[...selectedImports],formato:b.formato})});
 if(!r.ok){const j=await r.json();throw Error(j.error||'No se pudo exportar.');}
 const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download='contactos-whatsapp.'+b.formato;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);notify('Lista preparada para descargar.');
});
document.addEventListener('click',async e=>{
 const page=e.target.closest('[data-page],[data-go]');if(page){go(page.dataset.page||page.dataset.go);return;}
 const btn=e.target.closest('[data-action]');if(!btn||!state)return;
 const {action:a,id}=btn.dataset;btn.disabled=true;
 try{
  if(a==='event-view'){$('event-detail').value=id;renderEventDetail();$('event-detail').scrollIntoView({behavior:'smooth'});}
  if(a==='event-edit'){const ev=state.eventos.find(e=>e.id===id),f=$('event-form');for(const k of ['id','nombre','lugar','ubicacion','mensaje','cupo'])f.elements[k].value=ev[k]??'';const dt=new Date(ev.fecha);f.elements.fecha.value=new Date(dt.getTime()-dt.getTimezoneOffset()*60000).toISOString().slice(0,16);f.elements.qr.checked=ev.qr;f.scrollIntoView({behavior:'smooth'});}
  if(a==='event-close'&&confirm('¿Cerrar el evento? Se conservarán las respuestas y se cancelarán los envíos pendientes.')){await api('/api/eventos/cerrar',{id});await refresh();}
  if(a==='event-cancel'&&confirm('¿Cancelar el envío?')){const [eid,trabajo]=id.split('|');await api('/api/eventos/cancelar',{id:eid,trabajo});await refresh();}
  if(a==='edit-contact'){const c=state.clientes.find(x=>x.telefono===id);const f=$('contact-form');f.elements.telefono.value=c.telefono;f.elements.nombre.value=c.nombre;f.elements.etiquetas.value=c.etiquetas.join(', ');f.elements.baja.checked=c.estado==='Baja';f.scrollIntoView({behavior:'smooth'});}
  if(a==='edit-product'){const p=state.productos.find(x=>x.sku===id);const f=$('product-form');for(const k of ['sku','nombre','categoria','descripcion','stock'])f.elements[k].value=p[k]??'';f.elements.precio.value=p.precio/100;f.elements.activo.checked=p.activo;f.scrollIntoView({behavior:'smooth'});}
  if(a==='edit-faq'){const q=state.faqs.find(x=>x.id===id);const f=$('faq-form');for(const k of ['id','palabras','texto'])f.elements[k].value=q[k];f.scrollIntoView({behavior:'smooth'});}
  if(a==='delete-faq'&&confirm('¿Eliminar esta respuesta?')){await api('/api/faq/eliminar',{id});await refresh();}
  if(a==='cancel'&&confirm('¿Cancelar el envío pendiente?')){await api('/api/campana/cancelar',{nombre:id});await refresh();}
  if(a==='resolve'){await api('/api/atencion/resolver',{id});await refresh();}
  if(a==='send-quote'){const telefono=prompt('Número del cliente autorizado:');if(telefono&&confirm('¿Enviar esta cotización al cliente autorizado?')){await api('/api/cotizacion/enviar',{id,telefono,consentimiento:true});notify('Cotización enviada.');await refresh();}}
 }catch(e){notify(e.message,true);}finally{btn.disabled=false;}
});
$('refresh').addEventListener('click',refresh);$('search-contacts').addEventListener('input',()=>state&&renderContacts());$('search-products').addEventListener('input',()=>state&&renderProducts());$('campaign-form').addEventListener('input',preview);$('campaign-form').addEventListener('change',preview);
refresh();setInterval(refresh,15000);


