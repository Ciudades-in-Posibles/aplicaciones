/**
 * Núcleo de transmisorTransmitir: comprueba mesa y equipo, aplica los topes del equipo y de la
 * mesa, lee la toma con el LLM (imagen y textos del equipo) y escribe la señal.
 * Recibe sus dependencias para poder probarse sin red.
 */

import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { validarEntrada, EntradaInvalida } from './entrada.js';
import { mensajesLectura, lecturaFalsa, validarLectura } from './lectura.js';
import { contarEnTopes } from './tope.js';

const yaExiste = (err) => err?.code === 6 || err?.code === 'already-exists' || /ALREADY_EXISTS/.test(err?.message || '');

/** Aviso al agotar el tope de la mesa (propuesta: el equipo lo revisa antes de publicar). */
export const AVISO_TOPE_MESA = 'Entre todos los equipos ya miramos mucho en esta hora. Intenten de nuevo más tarde.';
export const AVISO_TOPE_EQUIPO = 'Este equipo llegó al tope de lecturas por hora. Intenten de nuevo más tarde.';

/**
 * Reserva una lectura en los topes del equipo y de la mesa, en UNA transacción que lee los dos
 * documentos: solo cuenta si los dos lo permiten; si uno niega, ninguno se incrementa.
 * topes/mesa puede no existir todavía: se crea en la primera lectura.
 * @returns {Promise<null|'equipo'|'mesa'>} null si se reservó; si no, el tope que negó
 */
async function reservarLectura(db, refEquipo, refTopeMesa, ahoraMs) {
  return db.runTransaction(async (tx) => {
    const snapEquipo = await tx.get(refEquipo);
    const snapTope = await tx.get(refTopeMesa);
    const r = contarEnTopes(snapEquipo.data()?.lecturas, snapTope.exists ? snapTope.data() : undefined, ahoraMs);
    if (!r.permitido) return r.negado;
    tx.update(refEquipo, { lecturas: r.equipo });
    tx.set(refTopeMesa, r.mesa);
    return null;
  });
}

/**
 * @param {object} deps
 * @param {import('firebase-admin/firestore').Firestore} deps.db  base «transmisor»
 * @param {string} deps.uid
 * @param {unknown} deps.datos  request.data
 * @param {(mensajes: object[]) => Promise<object>} deps.llamarLLM  devuelve el JSON del modelo
 * @param {boolean} [deps.lecturaFalsa]
 * @param {number} [deps.ahora]
 * @returns {Promise<{estado: 'al-aire', descripcion: string} | {estado: 'rechazada', motivo: string}>}
 */
export async function transmitir({ db, uid, datos, llamarLLM, lecturaFalsa: falsa = false, ahora = Date.now() }) {
  let entrada;
  try {
    entrada = validarEntrada(datos, ahora);
  } catch (err) {
    if (err instanceof EntradaInvalida) throw new HttpsError('invalid-argument', err.message);
    throw err;
  }
  const { mesa, toma, canal, rastro } = entrada;

  const refMesa = db.doc(`mesas/${mesa}`);
  const refEquipo = db.doc(`mesas/${mesa}/equipos/${uid}`);
  const refSenal = db.doc(`mesas/${mesa}/senales/${toma.id}`);
  const refTopeMesa = db.doc(`mesas/${mesa}/topes/mesa`);

  const [snapMesa, snapEquipo] = await Promise.all([refMesa.get(), refEquipo.get()]);
  if (!snapMesa.exists) throw new HttpsError('failed-precondition', 'La mesa no existe.');
  if (snapMesa.data().abierta === false) throw new HttpsError('failed-precondition', 'La mesa está cerrada.');
  if (!snapEquipo.exists) throw new HttpsError('permission-denied', 'Este equipo no está en la mesa.');
  const equipo = snapEquipo.data().nombre;
  if (typeof equipo !== 'string' || !equipo) throw new HttpsError('failed-precondition', 'El equipo no tiene nombre.');

  // idempotencia: un reintento de una toma que ya salió no vuelve a gastar lectura
  const previa = await refSenal.get();
  if (previa.exists) return { estado: 'al-aire', descripcion: previa.data().descripcion || '' };

  const negado = await reservarLectura(db, refEquipo, refTopeMesa, ahora);
  if (negado) {
    // details.tope deja que el cliente distinga los dos topes si algún día muestra avisos distintos
    throw new HttpsError('resource-exhausted', negado === 'mesa' ? AVISO_TOPE_MESA : AVISO_TOPE_EQUIPO, { tope: negado });
  }

  let lectura;
  if (falsa) {
    lectura = validarLectura(lecturaFalsa(canal));
  } else {
    let respuesta;
    try {
      // los textos del equipo van como datos en el mensaje de usuario, nunca en el de sistema
      respuesta = await llamarLLM(mensajesLectura(canal, toma.imagen, { nota: toma.nota, equipo }));
    } catch (err) {
      console.error('Lectura del Transmisor:', err?.message);
      throw new HttpsError('internal', 'No alcancé a leer esta toma. Intenten de nuevo.');
    }
    lectura = validarLectura(respuesta);
  }
  if (!lectura.ok) {
    if (lectura.tipo === 'invalida') throw new HttpsError('internal', lectura.motivo);
    return { estado: 'rechazada', motivo: lectura.motivo };
  }

  try {
    await refSenal.create({
      uid,
      equipo,
      canal: canal.n,
      canalNombre: canal.nombre,
      lente: canal.lente,
      codigo: toma.codigo,
      nota: toma.nota,
      pregunta: '', // la pregunta se retiró el 31 oct; el campo queda vacío
      descripcion: lectura.descripcion,
      imagen: toma.imagen,
      creada: toma.creada,
      ...(rastro && { celda: rastro.celda, vecino: rastro.vecino }),
      hora: FieldValue.serverTimestamp()
    });
  } catch (err) {
    // otra llamada con el mismo id ganó la carrera: la señal ya está al aire
    if (!yaExiste(err)) throw err;
  }
  return { estado: 'al-aire', descripcion: lectura.descripcion };
}
