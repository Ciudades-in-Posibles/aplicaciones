/**
 * Cola de salida: lo que espera señal para salir del teléfono.
 * Cada elemento es {id, tipo: 'senal', ref, intentos, siguiente}.
 * Funciones puras; quien la procesa vive en transmisor/red/transmitir.js.
 */

const ESPERA_BASE_MS = 5000;
const ESPERA_MAX_MS = 5 * 60 * 1000;

/** Mesa cerrada: se vuelve a preguntar cada minuto. */
export const ESPERA_CERRADA_MS = 60 * 1000;
/** Tope de lecturas por hora: no tiene sentido insistir antes de unos minutos. */
export const ESPERA_TOPE_MS = 5 * 60 * 1000;

export function nuevoElemento({ id, tipo, ref, ahora }) {
  return { id, tipo, ref, intentos: 0, siguiente: ahora };
}

/** Elementos listos para intentar, en orden de llegada. */
export function listos(cola, ahora) {
  return cola.filter((e) => e.siguiente <= ahora);
}

/** Tras un fallo de red, espera el doble cada vez, hasta 5 minutos. */
export function reprogramar(elemento, ahora) {
  const intentos = elemento.intentos + 1;
  const espera = Math.min(ESPERA_BASE_MS * 2 ** (intentos - 1), ESPERA_MAX_MS);
  return { ...elemento, intentos, siguiente: ahora + espera };
}

/**
 * Reintento en bloque: el primero espera como tras un fallo de red y los demás esperan con él,
 * para que la cola no rote un elemento distinto en cada vuelta (p. ej. sin App Check, todos fallarían igual).
 * @returns {object[]} los elementos reprogramados, en el mismo orden
 */
export function reprogramarJuntos(elementos, ahora) {
  if (!elementos.length) return [];
  const [primero, ...resto] = elementos;
  const p = reprogramar(primero, ahora);
  return [p, ...resto.map((e) => ({ ...e, siguiente: Math.max(e.siguiente, p.siguiente) }))];
}

/** Deja el elemento para después, sin tratarlo como un fallo de red. */
export function aplazar(elemento, ahora, esperaMs) {
  return { ...elemento, siguiente: ahora + esperaMs };
}

/**
 * Qué hacer con el error de una señal. Los errores de la callable llegan como «functions/<código>».
 * @returns {'tope'|'revisar-mesa'|'invalida'|'sin-verificar'|'reintentar'}
 *   tope: se llegó al tope de lecturas por hora (del equipo o de la mesa); revisar-mesa: la mesa o el equipo
 *   no están en orden (cerrada, fuera); invalida: la toma no la acepta el servidor;
 *   sin-verificar: el servidor no pudo verificar el teléfono (App Check; la sesión ya estaba abierta);
 *   reintentar: red o servidor, con espera creciente.
 */
export function clasificarError(err) {
  const codigo = String(err?.code || '').replace(/^functions\//, '');
  if (codigo === 'resource-exhausted') return 'tope';
  if (codigo === 'permission-denied' || codigo === 'failed-precondition') return 'revisar-mesa';
  if (codigo === 'invalid-argument') return 'invalida';
  if (codigo === 'unauthenticated') return 'sin-verificar';
  return 'reintentar';
}

/** De quién es el tope que el servidor avisa en `details.tope`: 'mesa' o 'equipo' (por omisión, el del equipo). */
export function topeDeError(err) {
  return err?.details?.tope === 'mesa' ? 'mesa' : 'equipo';
}

/** Cada cuánto, como mucho, se repite un mismo aviso de tope o de teléfono sin verificar. */
export const ESPERA_AVISO_MS = 5 * 60 * 1000;

export const TEXTO_RECHAZO_SIN_MOTIVO = 'La toma no sale al aire porque presenta información personal.';
export const TEXTO_TOPE_MESA = 'Se sobrepasó el límite de visualizaciones por hora.';
export const TEXTO_TOPE_EQUIPO = 'Llegaron al tope de tomas por hora. Se mandan solas más tarde.';
export const TEXTO_SIN_VERIFICAR = 'No se pudo verificar este teléfono. Recargar la aplicación.';

/** Aviso de una toma rechazada: el motivo del servidor tal cual; sin motivo, el texto de siempre. */
export function textoDeRechazo(motivo) {
  return typeof motivo === 'string' && motivo.trim() ? motivo : TEXTO_RECHAZO_SIN_MOTIVO;
}

/** Aviso de tope según quién lo alcanzó ('mesa' o, por omisión, el equipo). */
export function textoDeTope(tope) {
  return tope === 'mesa' ? TEXTO_TOPE_MESA : TEXTO_TOPE_EQUIPO;
}
