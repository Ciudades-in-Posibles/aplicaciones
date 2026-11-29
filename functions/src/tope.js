/**
 * Topes de lecturas: ventana fija de una hora, con la forma `{ ventana, n }`.
 * - Por equipo: campo `lecturas` del documento mesas/{mesa}/equipos/{uid}.
 * - Por mesa: documento mesas/{mesa}/topes/mesa, para que una sesión anónima nueva
 *   no empiece de cero el gasto de toda la mesa.
 * Lógica pura; la transacción vive en transmitir.js.
 */

export const MAX_LECTURAS_POR_HORA = 60;
export const MAX_LECTURAS_POR_MESA_POR_HORA = 600;
export const VENTANA_MS = 60 * 60 * 1000;

/** Número de la ventana de una hora a la que pertenece el instante. */
export function ventanaDe(ahoraMs) {
  return Math.floor(ahoraMs / VENTANA_MS);
}

/**
 * Cuenta una lectura más si cabe en la ventana actual.
 * @param {{ventana?: number, n?: number}|undefined} lecturas  lo que hay guardado
 * @param {number} ahoraMs
 * @param {number} [maximo]
 * @returns {{permitido: boolean, lecturas: {ventana: number, n: number}}}
 *   lecturas: el valor que debe quedar guardado (sin cambios si no se permitió)
 */
export function contarLectura(lecturas, ahoraMs, maximo = MAX_LECTURAS_POR_HORA) {
  const ventana = ventanaDe(ahoraMs);
  const n = lecturas && lecturas.ventana === ventana && Number.isInteger(lecturas.n) && lecturas.n >= 0 ? lecturas.n : 0;
  if (n >= maximo) return { permitido: false, lecturas: { ventana, n } };
  return { permitido: true, lecturas: { ventana, n: n + 1 } };
}

/**
 * Cuenta una lectura en los dos topes a la vez: solo se permite si los dos tienen cupo.
 * Si uno niega, ninguno debe guardarse incrementado.
 * @param {{ventana?: number, n?: number}|undefined} equipo  campo `lecturas` del equipo
 * @param {{ventana?: number, n?: number}|undefined} mesa  documento topes/mesa (puede no existir)
 * @param {number} ahoraMs
 * @returns {{permitido: true, equipo: {ventana: number, n: number}, mesa: {ventana: number, n: number}}
 *   | {permitido: false, negado: 'mesa'|'equipo'}}
 */
export function contarEnTopes(equipo, mesa, ahoraMs) {
  // si los dos están agotados, gana el del equipo: es el que el equipo conoce
  const delEquipo = contarLectura(equipo, ahoraMs, MAX_LECTURAS_POR_HORA);
  if (!delEquipo.permitido) return { permitido: false, negado: 'equipo' };
  const deMesa = contarLectura(mesa, ahoraMs, MAX_LECTURAS_POR_MESA_POR_HORA);
  if (!deMesa.permitido) return { permitido: false, negado: 'mesa' };
  return { permitido: true, equipo: delEquipo.lecturas, mesa: deMesa.lecturas };
}
