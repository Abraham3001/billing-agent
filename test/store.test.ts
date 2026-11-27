import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BusinessError, Store } from '../src/store.ts';

test('seed totals are computed in cents', () => {
  const s = new Store();
  assert.equal(s.factura('001-001-000000107').totalCents, 32775); // 5 x 40 + 100 x 0.85 = 285.00 + 15% IVA
});

test('emitting assigns the next sequence and a 49-digit access key', () => {
  const s = new Store();
  const f = s.emitirFactura({ clienteId: 'c1', items: [{ codigo: 'SRV-SOPORTE', cantidad: 3 }], formaPago: 'transferencia' });
  assert.equal(f.numero, '001-001-000000112');
  assert.equal(f.totalCents, 8625);
  assert.equal(f.claveAcceso?.length, 49);
});

test('RIMPE Negocio Popular cannot charge VAT', () => {
  const s = new Store();
  s.state.emisor.regimen = 'RIMPE_NEGOCIO_POPULAR';
  assert.throws(() => s.emitirFactura({ clienteId: 'c1', items: [{ codigo: 'SRV-SOPORTE', cantidad: 1 }], formaPago: 'efectivo' }), BusinessError);
  const ok = s.emitirFactura({ clienteId: 'c1', items: [{ codigo: 'SRV-SOPORTE', cantidad: 1, ivaPorcentaje: 0 }], formaPago: 'efectivo' });
  assert.equal(ok.ivaCents, 0);
});

test('final-consumer invoices are capped', () => {
  const s = new Store();
  assert.throws(() => s.emitirFactura({ clienteId: 'cf', items: [{ codigo: 'SRV-SOPORTE', cantidad: 4 }], formaPago: 'efectivo' }), /Consumidor Final/);
});

test('invalid IDs are rejected, not fixed', () => {
  const s = new Store();
  assert.throws(() => s.crearCliente({ identificacion: '1749603089', nombre: 'Pedro' }), /no es una cédula/);
  assert.equal(s.crearCliente({ identificacion: '1749603088', nombre: 'Pedro' }).identificacion, '1749603088');
});

test('only authorized invoices can be voided', () => {
  const s = new Store();
  assert.throws(() => s.anularFactura('001-001-000000109', 'x'), /ANULADA/);
  assert.equal(s.anularFactura('001-001-000000102', 'Cliente equivocado').estado, 'ANULADA');
});

test('listing returns totals by state', () => {
  const s = new Store();
  const r = s.listarFacturas({ clienteId: 'c4', desde: '2026-10-01', hasta: '2026-10-31' });
  assert.equal(r.resumen.totalAutorizado, '$855.25');
  assert.equal(r.resumen.totalAnulado, '$115.00');
});
