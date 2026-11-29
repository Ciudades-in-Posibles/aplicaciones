import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contarLectura, contarEnTopes, ventanaDe, VENTANA_MS, MAX_LECTURAS_POR_HORA, MAX_LECTURAS_POR_MESA_POR_HORA } from '../src/tope.js';

const T0 = 10 * VENTANA_MS + 5000;

test('la primera lectura abre la ventana', () => {
  const r = contarLectura(undefined, T0);
  assert.deepEqual(r, { permitido: true, lecturas: { ventana: 10, n: 1 } });
});

test('cuenta dentro de la misma ventana', () => {
  const r = contarLectura({ ventana: 10, n: 7 }, T0 + 1000);
  assert.deepEqual(r.lecturas, { ventana: 10, n: 8 });
  assert.equal(r.permitido, true);
});

test('la lectura 61 de la hora se niega y no cuenta', () => {
  const r = contarLectura({ ventana: 10, n: MAX_LECTURAS_POR_HORA }, T0);
  assert.equal(r.permitido, false);
  assert.equal(r.lecturas.n, MAX_LECTURAS_POR_HORA);
  assert.equal(contarLectura({ ventana: 10, n: MAX_LECTURAS_POR_HORA - 1 }, T0).permitido, true);
});

test('una ventana nueva reinicia la cuenta', () => {
  const r = contarLectura({ ventana: 10, n: 60 }, 11 * VENTANA_MS);
  assert.deepEqual(r, { permitido: true, lecturas: { ventana: 11, n: 1 } });
});

test('datos guardados raros se tratan como cuenta cero', () => {
  assert.equal(contarLectura({ ventana: 10, n: 'x' }, T0).lecturas.n, 1);
  assert.equal(contarLectura({ ventana: 10, n: -4 }, T0).lecturas.n, 1);
  assert.equal(ventanaDe(0), 0);
});

test('un tope propio', () => {
  assert.equal(contarLectura({ ventana: 10, n: 2 }, T0, 2).permitido, false);
});

test('el tope de la mesa es 600 por hora', () => {
  assert.equal(MAX_LECTURAS_POR_MESA_POR_HORA, 600);
});

test('dos topes: cuenta en los dos si los dos tienen cupo; topes/mesa inexistente empieza en cero', () => {
  assert.deepEqual(contarEnTopes({ ventana: 10, n: 4 }, undefined, T0), { permitido: true, equipo: { ventana: 10, n: 5 }, mesa: { ventana: 10, n: 1 } });
});

test('dos topes: la lectura 601 de la mesa se niega aunque el equipo tenga cupo', () => {
  assert.deepEqual(contarEnTopes({ ventana: 10, n: 0 }, { ventana: 10, n: MAX_LECTURAS_POR_MESA_POR_HORA }, T0), { permitido: false, negado: 'mesa' });
  assert.equal(contarEnTopes(undefined, { ventana: 10, n: MAX_LECTURAS_POR_MESA_POR_HORA - 1 }, T0).permitido, true);
});

test('dos topes: el del equipo niega aunque la mesa tenga cupo; si los dos están agotados, gana el del equipo', () => {
  assert.deepEqual(contarEnTopes({ ventana: 10, n: MAX_LECTURAS_POR_HORA }, { ventana: 10, n: 3 }, T0), { permitido: false, negado: 'equipo' });
  assert.deepEqual(contarEnTopes({ ventana: 10, n: MAX_LECTURAS_POR_HORA }, { ventana: 10, n: MAX_LECTURAS_POR_MESA_POR_HORA }, T0), { permitido: false, negado: 'equipo' });
});

test('dos topes: una ventana nueva reinicia la mesa', () => {
  assert.deepEqual(contarEnTopes(undefined, { ventana: 10, n: MAX_LECTURAS_POR_MESA_POR_HORA }, 11 * VENTANA_MS).mesa, { ventana: 11, n: 1 });
});
