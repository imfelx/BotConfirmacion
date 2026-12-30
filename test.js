const test = require('node:test');
const assert = require('node:assert/strict');
const { numero, respuesta, textoMensaje } = require('./util');
test('Normalización dominicana e internacional', () => {
  assert.equal(numero('(809) 555-0100'), '18095550100');
  assert.equal(numero('+34 600 123 456'), '34600123456');
  assert.equal(numero('12'), null);
  assert.equal(numero('abc8095550100'), null);
});
test('Clasificación de respuestas sin adivinar', () => {
  assert.equal(respuesta('Sí, asistiré.'), 'Confirmado');
  assert.equal(respuesta('2'), 'No asistirá');
  assert.equal(respuesta('BAJA'), 'Baja');
  assert.equal(respuesta('Sí voy'), 'Confirmado');
  assert.equal(respuesta('No voy'), 'No asistirá');
  assert.equal(respuesta('No sé si voy'), 'Revisar respuesta');
  assert.equal(respuesta('Tengo una pregunta'), 'Revisar respuesta');
});
test('Personalización', () => {
  assert.equal(textoMensaje('Hola, {nombre}', 'Ana'), 'Hola, Ana');
  assert.equal(textoMensaje('Hola, {nombre}', ''), 'Hola, cliente');
});

test('Opciones con texto adicional y casos ambiguos', () => {
  for (const t of ['1 si ire', '1 estaré allá', '1, claro que sí', '1️⃣. Muchas gracias', 'Buenas tardes, 1', 'Mi respuesta es 1', '1si ire']) assert.equal(respuesta(t), 'Confirmado', t);
  for (const t of ['2 no podré asistir', '2 gracias por invitarme', 'Opción 2', '2️⃣ no puedo ir']) assert.equal(respuesta(t), 'No asistirá', t);
  for (const t of ['12', '1234567890', '1 829 555 5555', '1:30', '1 pm', '1.5', '1 de enero', '1 persona', '1 o 2', '1 no podré asistir', '2 sí iré', '1 no sé', '¿Es a la 1?', 'Tengo 2 preguntas', '1, 2']) assert.equal(respuesta(t), 'Revisar respuesta', t);
});

test('Confirmaciones con faltas de ortografía', () => {
  for (const t of ['1 aya estare', 'aya estare', 'si boy', 'sii voi', 'si acistire', 'estare ai', 'zi estare aya', '1 ai stare', '1 estaree alla', 'si hire']) assert.equal(respuesta(t), 'Confirmado', t);
  for (const t of ['no boy', 'no acistire', '2 no voi', 'noo hire', 'no estare aya']) assert.equal(respuesta(t), 'No asistirá', t);
  for (const t of ['1 no boy', '2 sii voy', '1 nose', 'nose si boy', '1:30', 'el dia 1']) {
    assert.equal(respuesta(t), 'Revisar respuesta', t);
  }
});
