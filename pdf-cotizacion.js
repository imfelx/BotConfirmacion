const fs = require('node:fs');
const importe=(centavos,moneda)=>new Intl.NumberFormat('es-DO',{style:'currency',currency:moneda}).format(centavos/100);
function latin(v){return String(v??'').normalize('NFC').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/[\u2013\u2014]/g,'-').replace(/[^\x20-\xff\n\r\t]/g,'?');}
function escapar(v){return latin(v).replace(/[\\()]/g,'\\$&').replace(/[\n\r\t]/g,' ');}
function envolver(v,max=75){const out=[];for(const linea of latin(v).split(/\r?\n/)){let actual='';for(const w of linea.split(/\s+/)){if((actual+' '+w).trim().length>max&&actual){out.push(actual);actual='';}if(w.length>max){for(let i=0;i<w.length;i+=max)out.push(w.slice(i,i+max));}else actual+=(actual?' ':'')+w;}if(actual)out.push(actual);}return out;}
function generarPDF(q,archivo){
  const paginas=[];let ops=[],y=0;
  const texto=(x,y,v,size=11,bold=false,color='0.12 0.18 0.16')=>ops.push(`BT /${bold?'F2':'F1'} ${size} Tf ${color} rg ${x} ${y} Td (${escapar(v)}) Tj ET`);
  const rect=(x,y,w,h,color)=>ops.push(`${color} rg ${x} ${y} ${w} ${h} re f`);
  function nueva(){
    if(ops.length)paginas.push(ops.join('\n'));
    ops=[];rect(0,770,595,72,'0.055 0.28 0.22');
    texto(42,804,(q.empresa||'Cotización').slice(0,60),20,true,'1 1 1');
    texto(42,783,'COTIZACIÓN  '+q.id.slice(0,8).toUpperCase(),11,true,'0.83 0.95 0.89');
    texto(42,736,'Cliente: '+q.cliente,12,true);
    texto(42,716,'Fecha: '+new Date(q.fecha).toLocaleString('es-DO',{timeZone:'America/Santo_Domingo'}),10);
    rect(42,680,511,23,'0.92 0.96 0.94');texto(50,688,'PRODUCTO',10,true);texto(335,688,'CANT.',10,true);texto(390,688,'PRECIO',10,true);texto(480,688,'TOTAL',10,true);
    y=660;
  }
  nueva();
  for(const l of q.lineas){
    const nombre=envolver(l.sku+' · '+l.nombre,44);
    const h=Math.max(36,nombre.length*14+16);
    if(y-h<100)nueva();
    nombre.forEach((line,i)=>texto(50,y-i*14,line,10,i===0));
    texto(342,y,String(l.cantidad),10);texto(388,y,importe(l.precio,q.moneda),9);texto(478,y,importe(l.total,q.moneda),9);
    rect(42,y-h+13,511,.7,'0.86 0.9 0.88');y-=h;
  }
  if(y<155)nueva();
  rect(315,y-40,238,38,'0.055 0.28 0.22');texto(328,y-17,'TOTAL  '+importe(q.total,q.moneda),15,true,'1 1 1');y-=60;
  const notas=envolver('Precio según catálogo registrado. Consulte disponibilidad, impuestos y condiciones aplicables con la empresa. '+(q.nota||''),87);
  for(const n of notas){if(y<60)nueva();texto(42,y,n,10,false,'0.32 0.38 0.35');y-=15;}
  if(ops.length)paginas.push(ops.join('\n'));
  const obj=[null,'<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const kids=[];
  for(let i=0;i<paginas.length;i++){
    const page=obj.length, stream=page+1;kids.push(page+' 0 R');
    const contenido=paginas[i]+'\nBT /F1 9 Tf 0.35 0.4 0.38 rg 42 30 Td (Página '+(i+1)+' de '+paginas.length+') Tj ET';
    obj.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+stream+' 0 R >>');
    obj.push('<< /Length '+Buffer.byteLength(contenido,'latin1')+' >>\nstream\n'+contenido+'\nendstream');
  }
  obj[2]='<< /Type /Pages /Count '+paginas.length+' /Kids ['+kids.join(' ')+'] >>';
  let pdf='%PDF-1.4\n%âãÏÓ\n';const offsets=[0];
  for(let i=1;i<obj.length;i++){offsets.push(Buffer.byteLength(pdf,'latin1'));pdf+=i+' 0 obj\n'+obj[i]+'\nendobj\n';}
  const xref=Buffer.byteLength(pdf,'latin1');pdf+='xref\n0 '+obj.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(v=>String(v).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+obj.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  fs.writeFileSync(archivo,Buffer.from(pdf,'latin1'),{mode:0o600});
}
module.exports={generarPDF};
