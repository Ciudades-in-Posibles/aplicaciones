/**
 * Hallazgos de la revisión de seguridad de noviembre de 2026 (M1a, M1b, M2, B2, B3).
 *
 * Cada caso dice qué pasaba con las reglas anteriores (`antes`) y qué debe pasar con las de hoy
 * (`ahora`). Con ANTES=1 y REGLAS=<copia de las reglas anteriores> se comprueba que el hallazgo se
 * reproducía; sin ANTES, que quedó cerrado.
 */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { crearEntorno, sembrar, anonima, consola, resultado } from './entorno.js';

const ANTES = process.env.ANTES === '1';
let env;

before(async () => { env = await crearEntorno(); });
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await sembrar(env); });

async function caso(nombre, esperado, hacer) {
  const real = await resultado(hacer());
  const quiere = ANTES ? esperado.antes : esperado.ahora;
  console.log(`  ${nombre}: ${real} (se espera ${quiere})`);
  assert.equal(real, quiere, nombre);
}

test('M1a: pantalla en una mesa que no existe', async () => {
  const db = anonima(env, 'pantalla-1');
  await caso('M1a · crear pantallas en mesas/NOEXISTE', { antes: 'permitido', ahora: 'negado' },
    () => setDoc(doc(db, 'mesas/NOEXISTE/pantallas/pantalla-1'), { creada: serverTimestamp() }));
});

test('M1a: «creada» de cualquier tipo', async () => {
  const db = anonima(env, 'pantalla-2');
  await caso('M1a · creada = cadena de 100 000 caracteres', { antes: 'permitido', ahora: 'negado' },
    () => setDoc(doc(db, 'mesas/ABIERTA/pantallas/pantalla-2'), { creada: 'x'.repeat(100000) }));
  const db3 = anonima(env, 'pantalla-3');
  await caso('M1a · creada = número', { antes: 'permitido', ahora: 'negado' },
    () => setDoc(doc(db3, 'mesas/ABIERTA/pantallas/pantalla-3'), { creada: 7 }));
});

// Cerrado por decisión de MangleRojo: una mesa cerrada no admite pantallas nuevas. Las que
// se unieron con la mesa abierta siguen leyendo (ver «Pantalla» en permitidos.test.js).
test('M1b: una pantalla nueva no se une a una mesa cerrada ni la lee', async () => {
  const db = anonima(env, 'pantalla-4');
  await caso('M1b · crear pantalla en CERRADA', { antes: 'permitido', ahora: 'negado' },
    () => setDoc(doc(db, 'mesas/CERRADA/pantallas/pantalla-4'), { creada: serverTimestamp() }));
  for (const sub of ['equipos', 'vecinos', 'senales']) {
    await caso(`M1b · leer CERRADA/${sub}`, { antes: 'permitido', ahora: 'negado' },
      () => getDocs(collection(db, `mesas/CERRADA/${sub}`)));
  }
});

test('M2: get de cualquier mesa sirve de oráculo (se mantiene: el cliente lo necesita)', async () => {
  const db = anonima(env, 'curioso');
  await caso('M2 · get mesas/ABIERTA', { antes: 'permitido', ahora: 'permitido' }, () => getDoc(doc(db, 'mesas/ABIERTA')));
  await caso('M2 · get mesas/NOEXISTE', { antes: 'permitido', ahora: 'permitido' }, () => getDoc(doc(db, 'mesas/NOEXISTE')));
  const existe = (await getDoc(doc(db, 'mesas/ABIERTA'))).exists();
  const noExiste = (await getDoc(doc(db, 'mesas/NOEXISTE'))).exists();
  assert.deepEqual([existe, noExiste], [true, false], 'el get distingue la mesa que existe de la que no');
});

test('M2: la Consola crea mesas de 4 o 5 caracteres', async () => {
  const db = consola(env);
  const mesa = (codigo) => setDoc(doc(db, `mesas/${codigo}`), { nombre: codigo, abierta: true, creada: serverTimestamp() });
  await caso('M2 · crear mesa ABCD (4)', { antes: 'permitido', ahora: 'negado' }, () => mesa('ABCD'));
  await caso('M2 · crear mesa ABCDE (5)', { antes: 'permitido', ahora: 'negado' }, () => mesa('ABCDE'));
});

test('B2: una sesión que no es equipo reserva varias llaves', async () => {
  const db = anonima(env, 'acaparador');
  for (const llave of ['uno', 'dos', 'tres']) {
    await caso(`B2 · crear nombres/${llave} sin equipo`, { antes: 'permitido', ahora: 'negado' },
      () => setDoc(doc(db, `mesas/ABIERTA/nombres/${llave}`), { uid: 'acaparador' }));
  }
});

test('B2: en un mismo lote, dos llaves y un equipo', async () => {
  const db = anonima(env, 'acaparador-2');
  await caso('B2 · lote nombres/cuatro + nombres/cinco + equipo con llave cuatro', { antes: 'permitido', ahora: 'negado' }, () => {
    const b = writeBatch(db);
    b.set(doc(db, 'mesas/ABIERTA/nombres/cuatro'), { uid: 'acaparador-2' });
    b.set(doc(db, 'mesas/ABIERTA/nombres/cinco'), { uid: 'acaparador-2' });
    b.set(doc(db, 'mesas/ABIERTA/equipos/acaparador-2'), { nombre: 'Cuatro', llave: 'cuatro', creado: serverTimestamp() });
    return b.commit();
  });
});

test('B2: un equipo ya unido suma otra llave', async () => {
  const db = anonima(env, 'eq-ABIERTA');
  await caso('B2 · equipo crea nombres/otra-mas', { antes: 'permitido', ahora: 'negado' },
    () => setDoc(doc(db, 'mesas/ABIERTA/nombres/otra-mas'), { uid: 'eq-ABIERTA' }));
});

test('B3: equipo con la llave de otra palabra, el nombre de otro equipo y «creado» libre', async () => {
  await caso('B3 · llave zzz, nombre «Los de ABIERTA», creado = cadena', { antes: 'permitido', ahora: 'negado' }, () => {
    const db = anonima(env, 'suplantador-1');
    const b = writeBatch(db);
    b.set(doc(db, 'mesas/ABIERTA/nombres/zzz'), { uid: 'suplantador-1' });
    b.set(doc(db, 'mesas/ABIERTA/equipos/suplantador-1'), { nombre: 'Los de ABIERTA', llave: 'zzz', creado: 'mañana' });
    return b.commit();
  });
  await caso('B3 · nombre de 1 letra', { antes: 'permitido', ahora: 'negado' }, () => {
    const db = anonima(env, 'suplantador-2');
    const b = writeBatch(db);
    b.set(doc(db, 'mesas/ABIERTA/nombres/yy'), { uid: 'suplantador-2' });
    b.set(doc(db, 'mesas/ABIERTA/equipos/suplantador-2'), { nombre: 'Y', llave: 'yy', creado: serverTimestamp() });
    return b.commit();
  });
  // Queda abierto: las reglas no pueden rehacer llaveNombre (NFD), así que con una llave cualquiera
  // el nombre visible puede repetir el de otro equipo.
  await caso('B3 · llave xxx y nombre repetido, con creado = hora del servidor', { antes: 'permitido', ahora: 'permitido' }, () => {
    const db = anonima(env, 'suplantador-3');
    const b = writeBatch(db);
    b.set(doc(db, 'mesas/ABIERTA/nombres/xxx'), { uid: 'suplantador-3' });
    b.set(doc(db, 'mesas/ABIERTA/equipos/suplantador-3'), { nombre: 'Los de ABIERTA', llave: 'xxx', creado: serverTimestamp() });
    return b.commit();
  });
});
