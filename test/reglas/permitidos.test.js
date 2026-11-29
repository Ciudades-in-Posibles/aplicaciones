/**
 * Lo que el juego necesita que siga pasando con las reglas, y lo que nadie más puede hacer.
 * Los datos se siembran con las reglas apagadas (ver entorno.js).
 */

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, increment, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch
} from 'firebase/firestore';
import { crearEntorno, sembrar, anonima, consola, intruso, sinSesion, resultado, CLAVE } from './entorno.js';

let env;

before(async () => { env = await crearEntorno(); });
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await sembrar(env); });

const permitido = async (p) => assert.equal(await resultado(p), 'permitido');
const negado = async (p) => assert.equal(await resultado(p), 'negado');

/** La misma transacción que unirseAMesa en src/comun/red/mesa.js. */
function unirse(db, uid, mesa, nombre, llave) {
  const refEquipo = doc(db, 'mesas', mesa, 'equipos', uid);
  const refNombre = doc(db, 'mesas', mesa, 'nombres', llave);
  return runTransaction(db, async (tx) => {
    const yo = await tx.get(refEquipo);
    const otro = await tx.get(refNombre);
    if (otro.exists() && otro.data().uid !== uid) throw new Error('nombre tomado');
    if (yo.exists()) return 'ya-estaba';
    tx.set(refNombre, { uid });
    tx.set(refEquipo, { nombre, llave, creado: serverTimestamp() });
    return 'unido';
  });
}

/** Como unirPantalla en src/comun/red/mesa.js. */
const unirPantalla = (db, uid, mesa) => setDoc(doc(db, 'mesas', mesa, 'pantallas', uid), { creada: serverTimestamp() });

describe('Consola', () => {
  test('crea una mesa de 6 a 16 caracteres; no de 4, 17 ni en minúsculas', async () => {
    const db = consola(env);
    const mesa = (c) => setDoc(doc(db, 'mesas', c), { nombre: c, abierta: true, creada: serverTimestamp() });
    await permitido(mesa('NUEVA1'));
    await permitido(mesa('A'.repeat(16)));
    await negado(mesa('ABCD'));
    await negado(mesa('A'.repeat(17)));
    await negado(mesa('nueva2'));
  });

  test('cierra, abre y renombra una mesa (también una vieja de 4 caracteres)', async () => {
    const db = consola(env);
    for (const mesa of ['ABIERTA', 'VIEJ']) {
      await permitido(updateDoc(doc(db, 'mesas', mesa), { abierta: false }));
      await permitido(updateDoc(doc(db, 'mesas', mesa), { abierta: true }));
      await permitido(updateDoc(doc(db, 'mesas', mesa), { nombre: 'Mesa de prueba' }));
    }
  });

  test('lista mesas, equipos, pantallas, nombres y topes', async () => {
    const db = consola(env);
    await permitido(getDocs(collection(db, 'mesas')));
    for (const sub of ['equipos', 'pantallas', 'nombres', 'topes', 'senales', 'vecinos']) {
      await permitido(getDocs(collection(db, 'mesas', 'ABIERTA', sub)));
    }
  });

  test('manda el maletín: abre con la clave, no abre con otra', async () => {
    const db = consola(env);
    const ref = doc(db, 'mesas', 'ABIERTA');
    await permitido(updateDoc(ref, { 'maletin.digitos': CLAVE, 'maletin.n': increment(1), 'maletin.abre': true }));
    await permitido(updateDoc(ref, { 'maletin.digitos': '123', 'maletin.n': increment(1), 'maletin.abre': false }));
    await permitido(updateDoc(ref, { 'maletin.digitos': '', 'maletin.n': increment(1), 'maletin.abre': false }));
    await negado(updateDoc(ref, { 'maletin.digitos': '000000', 'maletin.n': increment(1), 'maletin.abre': true }));
    await negado(updateDoc(ref, { 'maletin.digitos': CLAVE, 'maletin.n': increment(1), 'maletin.abre': false }));
    assert.equal((await getDoc(ref)).data().maletin.n, 3);
  });

  test('crea, cambia y borra vecinos', async () => {
    const db = consola(env);
    const nuevo = await addDoc(collection(db, 'mesas', 'ABIERTA', 'vecinos'), { nombre: 'Tingua', canal: 5, andar: 'rio', creado: serverTimestamp() });
    await permitido(setDoc(doc(db, 'mesas', 'ABIERTA', 'vecinos', nuevo.id), { nombre: 'Tingua azul', canal: 5, andar: 'rio', creado: serverTimestamp() }));
    await permitido(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'vecinos', nuevo.id)));
  });

  test('lee admin/maletin, pero no admin/consola', async () => {
    const db = consola(env);
    await permitido(getDoc(doc(db, 'admin', 'maletin')));
    await negado(getDoc(doc(db, 'admin', 'consola')));
    await negado(setDoc(doc(db, 'admin', 'maletin'), { clave: '000000' }));
  });

  test('lee y borra topes, pero no los escribe', async () => {
    const db = consola(env);
    await permitido(getDoc(doc(db, 'mesas', 'ABIERTA', 'topes', 'mesa')));
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'topes', 'mesa'), { ventana: 0, n: 0 }));
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'topes', 'otro'), { ventana: 0, n: 0 }));
    await permitido(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'topes', 'mesa')));
  });

  test('saca una señal del aire y libera un equipo con su nombre', async () => {
    const db = consola(env);
    await permitido(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'senales', 's2')));
    const b = writeBatch(db);
    b.delete(doc(db, 'mesas', 'ABIERTA', 'equipos', 'eq-ABIERTA'));
    b.delete(doc(db, 'mesas', 'ABIERTA', 'nombres', 'los-de-abierta'));
    await permitido(b.commit());
  });

  test('borra la mesa entera: subcolecciones (con topes) y al final la mesa', async () => {
    const db = consola(env);
    const mesa = 'ABIERTA';
    const rutas = [];
    for (const sub of ['senales', 'equipos', 'nombres', 'pantallas', 'vecinos', 'topes']) {
      for (const d of (await getDocs(collection(db, 'mesas', mesa, sub))).docs) rutas.push(['mesas', mesa, sub, d.id]);
    }
    assert.ok(rutas.some((r) => r[2] === 'topes'));
    const b = writeBatch(db);
    rutas.forEach((r) => b.delete(doc(db, ...r)));
    await permitido(b.commit());
    await permitido(deleteDoc(doc(db, 'mesas', mesa)));
    assert.equal((await getDoc(doc(db, 'mesas', mesa))).exists(), false);
  });

  test('un correo de Google fuera de la lista no administra', async () => {
    const db = intruso(env);
    await negado(setDoc(doc(db, 'mesas', 'NUEVA1'), { nombre: 'x', abierta: true, creada: serverTimestamp() }));
    await negado(updateDoc(doc(db, 'mesas', 'ABIERTA'), { abierta: false }));
    await negado(getDocs(collection(db, 'mesas')));
    await negado(getDoc(doc(db, 'admin', 'maletin')));
  });

  test('un correo sin verificar no administra', async () => {
    const db = env.authenticatedContext('sin-verificar', { email: 'consola@ejemplo.org', email_verified: false }).firestore();
    await negado(getDocs(collection(db, 'mesas')));
  });
});

describe('Equipo', () => {
  test('se une con la transacción del cliente, y al volver no escribe nada', async () => {
    const db = anonima(env, 'nuevo');
    assert.equal(await unirse(db, 'nuevo', 'ABIERTA', 'Las Tinguas', 'las-tinguas'), 'unido');
    assert.equal(await unirse(db, 'nuevo', 'ABIERTA', 'Las Tinguas', 'las-tinguas'), 'ya-estaba');
    // mismo teléfono con otro nombre: conserva el suyo y no escribe
    assert.equal(await unirse(db, 'nuevo', 'ABIERTA', 'Otro nombre', 'otro-nombre'), 'ya-estaba');
    const yo = (await getDoc(doc(db, 'mesas', 'ABIERTA', 'equipos', 'nuevo'))).data();
    assert.equal(yo.nombre, 'Las Tinguas');
    assert.equal(yo.llave, 'las-tinguas');
  });

  test('se une a una mesa vieja de 4 caracteres', async () => {
    const db = anonima(env, 'nuevo-viej');
    assert.equal(await unirse(db, 'nuevo-viej', 'VIEJ', 'Copetones', 'copetones'), 'unido');
  });

  test('no se une a una mesa cerrada ni a una que no existe', async () => {
    const db = anonima(env, 'tarde');
    await negado(unirse(db, 'tarde', 'CERRADA', 'Tarde', 'tarde'));
    await negado(unirse(db, 'tarde', 'NOEXISTE', 'Tarde', 'tarde'));
  });

  test('no toma el nombre de otro equipo', async () => {
    const db = anonima(env, 'copion');
    await assert.rejects(unirse(db, 'copion', 'ABIERTA', 'Los de ABIERTA', 'los-de-abierta'), /nombre tomado/);
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'nombres', 'los-de-abierta'), { uid: 'copion' }));
  });

  test('no se une con llave fuera de forma ni nombre de más de 32', async () => {
    const db = anonima(env, 'raro');
    await negado(unirse(db, 'raro', 'ABIERTA', 'Raro', 'Raro'));
    await negado(unirse(db, 'raro', 'ABIERTA', 'Raro', 'r'));
    await negado(unirse(db, 'raro', 'ABIERTA', 'x'.repeat(33), 'x'.repeat(33)));
  });

  test('lee el muro de su mesa: mesa, señales, vecinos y equipos', async () => {
    const db = anonima(env, 'eq-ABIERTA');
    await permitido(getDoc(doc(db, 'mesas', 'ABIERTA')));
    for (const sub of ['senales', 'vecinos', 'equipos']) await permitido(getDocs(collection(db, 'mesas', 'ABIERTA', sub)));
  });

  test('borra su propia señal, no la de otro', async () => {
    const db = anonima(env, 'eq-ABIERTA');
    await permitido(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'senales', 's1')));
    await negado(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'senales', 's2')));
  });

  test('no escribe señales, vecinos ni topes, ni edita su equipo', async () => {
    const db = anonima(env, 'eq-ABIERTA');
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'senales', 's9'), { uid: 'eq-ABIERTA', canal: 1 }));
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'vecinos', 'v9'), { nombre: 'x', canal: 1, andar: 'rio' }));
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'topes', 'mesa'), { ventana: 0, n: 0 }));
    await negado(updateDoc(doc(db, 'mesas', 'ABIERTA', 'equipos', 'eq-ABIERTA'), { nombre: 'Otro' }));
  });

  test('un equipo de otra mesa no lee esta', async () => {
    const db = anonima(env, 'eq-OTRAMESA');
    for (const sub of ['senales', 'vecinos', 'equipos', 'topes']) await negado(getDocs(collection(db, 'mesas', 'ABIERTA', sub)));
    await negado(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'senales', 's2')));
  });
});

describe('Pantalla', () => {
  test('se une a una mesa que existe y lee', async () => {
    const db = anonima(env, 'proyector');
    await permitido(unirPantalla(db, 'proyector', 'ABIERTA'));
    await permitido(getDoc(doc(db, 'mesas', 'ABIERTA', 'pantallas', 'proyector')));
    for (const sub of ['senales', 'vecinos', 'equipos']) await permitido(getDocs(collection(db, 'mesas', 'ABIERTA', sub)));
    // la segunda escritura cuenta como edición
    await negado(unirPantalla(db, 'proyector', 'ABIERTA'));
  });

  test('se une a una mesa vieja de 4 caracteres', async () => {
    const db = anonima(env, 'proyector-viej');
    await permitido(unirPantalla(db, 'proyector-viej', 'VIEJ'));
    await permitido(getDocs(collection(db, 'mesas', 'VIEJ', 'senales')));
  });

  test('no se une a una mesa cerrada; la que se unió abierta sigue leyendo al cerrarse', async () => {
    const db = anonima(env, 'proyector-antes');
    await permitido(unirPantalla(db, 'proyector-antes', 'ABIERTA'));
    await permitido(updateDoc(doc(consola(env), 'mesas', 'ABIERTA'), { abierta: false }));
    // al recargar: lee su registro, la mesa y las señales, y no vuelve a escribir
    await permitido(getDoc(doc(db, 'mesas', 'ABIERTA', 'pantallas', 'proyector-antes')));
    await permitido(getDoc(doc(db, 'mesas', 'ABIERTA')));
    for (const sub of ['senales', 'vecinos', 'equipos']) await permitido(getDocs(collection(db, 'mesas', 'ABIERTA', sub)));
    // una pantalla nueva ya no entra, ni en esa mesa ni en la que estaba cerrada desde antes
    const tarde = anonima(env, 'proyector-tarde');
    await negado(unirPantalla(tarde, 'proyector-tarde', 'ABIERTA'));
    await negado(unirPantalla(tarde, 'proyector-tarde', 'CERRADA'));
    await negado(getDocs(collection(tarde, 'mesas', 'ABIERTA', 'senales')));
  });

  test('se une a una mesa sin el campo «abierta»', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'mesas', 'SINCAMPO'), { nombre: 'Sin campo', creada: serverTimestamp() }));
    const db = anonima(env, 'proyector-sin-campo');
    await permitido(unirPantalla(db, 'proyector-sin-campo', 'SINCAMPO'));
    await permitido(getDoc(doc(db, 'mesas', 'SINCAMPO')));
    await permitido(getDocs(collection(db, 'mesas', 'SINCAMPO', 'senales')));
  });

  test('no se une con la pantalla de otra sesión ni con campos de más', async () => {
    const db = anonima(env, 'proyector-2');
    await negado(unirPantalla(db, 'otra-sesion', 'ABIERTA'));
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'pantallas', 'proyector-2'), { creada: serverTimestamp(), extra: 1 }));
    await negado(setDoc(doc(db, 'mesas', 'ABIERTA', 'pantallas', 'proyector-2'), {}));
  });

  test('no lee topes ni borra señales', async () => {
    const db = anonima(env, 'proyector-3');
    await permitido(unirPantalla(db, 'proyector-3', 'ABIERTA'));
    await negado(getDocs(collection(db, 'mesas', 'ABIERTA', 'topes')));
    await negado(deleteDoc(doc(db, 'mesas', 'ABIERTA', 'senales', 's1')));
  });
});

describe('Nadie más', () => {
  test('sin ser Consola, nadie lee admin/* ni topes', async () => {
    for (const db of [anonima(env, 'eq-ABIERTA'), anonima(env, 'cualquiera'), intruso(env), sinSesion(env)]) {
      await negado(getDoc(doc(db, 'admin', 'consola')));
      await negado(getDoc(doc(db, 'admin', 'maletin')));
      await negado(getDoc(doc(db, 'mesas', 'ABIERTA', 'topes', 'mesa')));
      await negado(getDocs(collection(db, 'mesas', 'ABIERTA', 'topes')));
    }
  });

  test('sin sesión no se lee ni la mesa', async () => {
    const db = sinSesion(env);
    await negado(getDoc(doc(db, 'mesas', 'ABIERTA')));
  });

  test('una sesión que no es equipo ni pantalla no lee la mesa por dentro', async () => {
    const db = anonima(env, 'cualquiera');
    for (const sub of ['senales', 'vecinos', 'equipos', 'nombres', 'pantallas']) await negado(getDocs(collection(db, 'mesas', 'ABIERTA', sub)));
  });
});
