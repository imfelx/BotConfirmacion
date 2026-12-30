function numero(valor) {
  const raw = String(valor ?? '').trim();
  if (!/^(?:\+)?[\d\s().-]+$/.test(raw)) return null;
  const d = raw.replace(/\D/g, '');
  if (/^(809|829|849)\d{7}$/.test(d)) return '1' + d;
  if (d.length < 8 || d.length > 15 || d.startsWith('0')) return null;
  return d;
}
function respuesta(texto) {
  const t = String(texto ?? '').trim().toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f\uFE0F\u20E3]/g, '').replace(/\s+/g, ' ')
    .replace(/[.!¡¿?]+$/g, '').trim()
    // Variantes ortográficas frecuentes; se sustituyen palabras completas, no fragmentos.
    .replace(/\b(?:aya|halla|ahi|alli|ai)\b/g, 'alla')
    .replace(/\b(?:boy|boi|voi)\b/g, 'voy')
    .replace(/\b(?:sii+|zi|ci)\b/g, 'si')
    .replace(/\b(?:noo+|nno)\b/g, 'no')
    .replace(/\b(?:stare|estaree+)\b/g, 'estare')
    .replace(/\b(?:acistire|asistiree+|asitere|asitire)\b/g, 'asistire')
    .replace(/\b(?:hire|iree+)\b/g, 'ire')
    .replace(/\b(?:podree+|pudre)\b/g, 'podre')
    .replace(/\b(?:nose|noc)\b/g, 'no se');
  if (['baja', 'stop', 'cancelar suscripcion', 'no contactar'].includes(t)) return 'Baja';
  if (['1', 'si', 'confirmo', 'si asistire', 'si, asistire', 'asistire', 'confirmado', 'si voy', 'si, voy', 'voy', 'si ire', 'ire', 'si voy a asistir', 'confirmo mi asistencia', 'estare alla', 'si estare alla', 'alli estare', 'alla estare', 'si alla estare', 'si, alla estare', 'estare', 'si estare', 'cuenten conmigo'].includes(t)) return 'Confirmado';
  if (['2', 'no', 'no asistire', 'no podre asistir', 'no, no podre asistir', 'no voy', 'no ire', 'no voy a asistir', 'no podre ir', 'no estare alla', 'no estare', 'no alla estare', 'no puedo asistir', 'no puedo ir'].includes(t)) return 'No asistirá';

  // Acepta el número de la opción con texto adicional. Evita números de teléfono,
  // horas, fechas, cantidades y respuestas con opciones contradictorias.
  const prefijo = t.match(/^(?:(?:hola|buenos dias|buenas tardes|buenas noches|buenas|saludos|gracias)[\s,!.:-]+)*(?:(?:opcion|respuesta|numero)\s*(?:es\s+)?[:#-]?\s*)?([12])(?=$|[^\p{L}\p{N}]|(?:si|no)\b)/u);
  const marcado = prefijo || t.match(/\b(?:opcion|respuesta|numero)\s*(?:es\s+)?[:#-]?\s*([12])(?=$|[^\p{L}\p{N}])/u);
  if (marcado) {
    const resto = t.slice((marcado.index || 0) + marcado[0].length);
    if (/^\s*[,.:/+-]?\s*\d/.test(resto) || /^\s*(?:o|y)\s+[12]\b/.test(resto) ||
        /^\s*[,.:-]?\s*(?:a\.?\s*m\.?|p\.?\s*m\.?|horas?|minutos?|personas?|invitados?|dias?|semanas?|de enero|de febrero|de marzo|de abril|de mayo|de junio|de julio|de agosto|de septiembre|de octubre|de noviembre|de diciembre)\b/.test(resto)) {
      return 'Revisar respuesta';
    }
    if (/\b(?:no se|tal vez|quizas|aun no se|no estoy seguro|depende)\b/.test(resto)) return 'Revisar respuesta';
    const negativo = /\bno[\s,]+(?:voy|ire|asistire|podre|puedo|estare)\b/.test(resto);
    const positivo = /\bsi[\s,]+(?:voy|ire|asistire|estare|puedo)\b|\bconfirmo\b/.test(resto);
    if (marcado[1] === '1' && negativo || marcado[1] === '2' && positivo) return 'Revisar respuesta';
    if (/\b(?:opcion|respuesta|numero)\s*[:#-]?\s*[12]\b/.test(resto)) return 'Revisar respuesta';
    return marcado[1] === '1' ? 'Confirmado' : 'No asistirá';
  }
  return 'Revisar respuesta';
}
function textoMensaje(plantilla, nombre) {
  return plantilla.replaceAll('{nombre}', nombre || 'cliente');
}
module.exports = { numero, respuesta, textoMensaje };
