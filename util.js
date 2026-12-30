function numero(valor) {
  const raw = String(valor ?? '').trim();
  if (!/^(?:\+)?[\d\s().-]+$/.test(raw)) return null;
  const d = raw.replace(/\D/g, '');
  if (/^(809|829|849)\d{7}$/.test(d)) return '1' + d;
  if (d.length < 8 || d.length > 15 || d.startsWith('0')) return null;
  return d;
}
function respuesta(texto) {
  const t = String(texto ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.!¡¿?]+$/g, '').trim();
  if (['baja', 'stop', 'cancelar suscripcion', 'no contactar'].includes(t)) return 'Baja';
  if (['1', 'si', 'confirmo', 'si asistire', 'si, asistire', 'asistire', 'confirmado', 'si voy', 'si, voy', 'voy', 'si ire', 'ire', 'si voy a asistir', 'confirmo mi asistencia'].includes(t)) return 'Confirmado';
  if (['2', 'no', 'no asistire', 'no podre asistir', 'no, no podre asistir', 'no voy', 'no ire', 'no voy a asistir', 'no podre ir'].includes(t)) return 'No asistirá';
  return 'Revisar respuesta';
}
function textoMensaje(plantilla, nombre) {
  return plantilla.replaceAll('{nombre}', nombre || 'cliente');
}
module.exports = { numero, respuesta, textoMensaje };
