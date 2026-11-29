/**
 * Entorno de las pruebas de reglas: el emulador de Firestore con `firestore.rules`.
 *
 * Corre con `npm run test:reglas`, que levanta el emulador (proyecto `demo-transmisor`, sin red ni
 * producción). Las reglas se cargan aquí, por `initializeTestEnvironment`, sobre la base «(default)»
 * del emulador: las reglas usan `$(database)`, así que valen igual que en la base «transmisor».
 * Con REGLAS=<ruta> se prueban otras reglas (p. ej. una copia de las anteriores).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, Timestamp } from 'firebase/firestore';

export const PROYECTO = 'demo-transmisor';
export const CORREO_CONSOLA = 'consola@ejemplo.org';
export const CLAVE = '271828';

export async function crearEntorno() {
  const ruta = resolve(process.env.REGLAS || 'firestore.rules');
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085').split(':');
  return initializeTestEnvironment({
    projectId: PROYECTO,
    firestore: { rules: readFileSync(ruta, 'utf8'), host, port: Number(port) }
  });
}

/** La Consola: Google con el correo en admin/consola y verificado. */
export const consola = (env, uid = 'admin') =>
  env.authenticatedContext(uid, { email: CORREO_CONSOLA, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();

/** Un correo de Google que no está en la lista. */
export const intruso = (env, uid = 'intruso') =>
  env.authenticatedContext(uid, { email: 'otra@ejemplo.org', email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();

/** Una sesión anónima (equipo o pantalla). */
export const anonima = (env, uid) =>
  env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();

export const sinSesion = (env) => env.unauthenticatedContext().firestore();

/**
 * Siembra con las reglas apagadas: admin, una mesa abierta ABIERTA, una cerrada CERRADA, una vieja
 * de 4 letras VIEJ y una OTRAMESA, con un equipo, una señal, un vecino y un tope.
 */
export async function sembrar(env) {
  const ahora = Timestamp.now();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const poner = (ruta, datos) => setDoc(doc(db, ruta), datos);
    await poner('admin/consola', { correos: [CORREO_CONSOLA] });
    await poner('admin/maletin', { clave: CLAVE });
    for (const [mesa, abierta] of [['ABIERTA', true], ['CERRADA', false], ['VIEJ', true], ['OTRAMESA', true]]) {
      await poner(`mesas/${mesa}`, { nombre: mesa, abierta, creada: ahora });
      await poner(`mesas/${mesa}/nombres/los-de-${mesa.toLowerCase()}`, { uid: `eq-${mesa}` });
      await poner(`mesas/${mesa}/equipos/eq-${mesa}`, { nombre: `Los de ${mesa}`, llave: `los-de-${mesa.toLowerCase()}`, creado: ahora });
      await poner(`mesas/${mesa}/senales/s1`, { uid: `eq-${mesa}`, canal: 1, creada: ahora });
      await poner(`mesas/${mesa}/senales/s2`, { uid: 'otro-equipo', canal: 2, creada: ahora });
      await poner(`mesas/${mesa}/vecinos/v1`, { nombre: 'Copetón', canal: 3, andar: 'copas', creado: ahora });
      await poner(`mesas/${mesa}/topes/mesa`, { ventana: 1, n: 1 });
    }
  });
}

/** 'permitido' o 'negado'; cualquier otro error se relanza. */
export async function resultado(promesa) {
  try {
    await promesa;
    return 'permitido';
  } catch (err) {
    if (err?.code === 'permission-denied' || /PERMISSION_DENIED/.test(String(err?.message))) return 'negado';
    throw err;
  }
}
