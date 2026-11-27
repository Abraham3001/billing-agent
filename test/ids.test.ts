import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claveAcceso, digitoClave, tipoIdentificacion, validarCedula, validarRuc } from '../src/ids.ts';

test('cédula check digit', () => {
  assert.equal(validarCedula('1316018157'), true);
  assert.equal(validarCedula('1316018158'), false);
  assert.equal(validarCedula('9916018157'), false); // province 99 does not exist
});

test('RUC for people and companies', () => {
  assert.equal(validarRuc('2342199359001'), true); // person
  assert.equal(validarRuc('1798190934001'), true); // company (third digit 9)
  assert.equal(validarRuc('1798190935001'), false);
  assert.equal(validarRuc('2342199359000'), false);
});

test('identification types', () => {
  assert.equal(tipoIdentificacion('9999999999999'), 'consumidor_final');
  assert.equal(tipoIdentificacion('1743016618'), 'cedula');
  assert.equal(tipoIdentificacion('12345'), null);
});

test('access key has 49 digits and a valid mod-11 check digit', () => {
  const k = claveAcceso({ fecha: new Date('2026-11-26T12:00:00Z'), ruc: '2342199359001', ambiente: 1, serie: '001001', secuencial: 123, codigo: '12345678' });
  assert.equal(k.length, 49);
  assert.ok(k.startsWith('2611202601'));
  assert.equal(digitoClave(k.slice(0, 48)), Number(k[48]));
});
