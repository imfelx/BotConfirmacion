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
