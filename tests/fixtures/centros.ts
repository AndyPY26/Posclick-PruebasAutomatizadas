/* ============================================================================
 * CENTROS — datos de prueba de la suite, válidos para CUALQUIER caja.
 *
 * SKUs: un único pool GENERAL (`SKU_POOL`, en `skus.json`), no uno por centro. Cada caja tiene
 * su propio catálogo y stock, así que no todos los SKUs existen o tienen stock
 * en todas: la suite lo resuelve en ejecución (InvoicePage):
 *   - SKU inexistente en la caja → se salta y se reemplaza por otro del pool.
 *   - SKU sin stock (modal "Validación de saldo" al Continuar) → se quita del
 *     carrito, se reemplaza por otro y se reintenta. NO se solicita ajuste.
 *   Los SKUs descartados no se vuelven a probar en la misma corrida.
 * Para revisar la cobertura del pool en una caja: `npm run explorar:skus`.
 * Los SKUs nuevos se agregan a `skus.json` (sirven para todas las cajas).
 *
 * Oferta y crédito sí son por centro y se leen del .env con el prefijo del
 * centro (p.ej. E2E_004_150_CREDITO), para cualquier centro que detecte el POS.
 * Sin variables → el caso que las necesita (2 o 5) se salta, no falla.
 * Las cédulas y cupones NO van en este archivo (son datos de clientes reales).
 * ==========================================================================*/

import skusJson from './skus.json';

export interface OfertaCentro {
  readonly cupon: string;
  readonly cedula: string;
  /** false → el Caso 2 se salta (cupón vencido o inexistente en el centro). */
  readonly vigente: boolean;
}

export interface RangoTotal {
  readonly min: number;
  readonly max: number;
}

export interface DatosCentro {
  readonly oferta: OfertaCentro | null;
  /** Cédulas con cupo de Crédito PYCCA (Caso 5); vacío → el Caso 5 se salta. */
  readonly credito: readonly string[];
  /**
   * Rango del total del carrito en los casos que cobran en efectivo (3, 6, 7).
   * Por defecto $1,000–$1,500 (bajo el tope de $2,000 de D-07). Un centro con
   * poco stock de artículos caros lo baja con E2E_<centro>_RANGO_EFECTIVO.
   */
  readonly rangoEfectivo: RangoTotal;
}

/** Rango por defecto de los casos en efectivo (criterio original del Caso 6). */
export const RANGO_EFECTIVO_POR_DEFECTO: RangoTotal = { min: 1_000, max: 1_500 };

/**
 * Pool general de SKUs, válido para cualquier caja, leído de `skus.json`
 * (agrupado por centro de origen solo como referencia; la suite usa la unión).
 * Verificado en vivo el 2026-11-27 en 082-104 (Polipapel, FE 1.14.0): los 79
 * probados existen; con stock solo 22, casi todos de la familia Y.
 */
export const SKU_POOL: readonly string[] = [
  ...new Set(
    Object.entries(skusJson)
      .filter(([clave, valor]) => !clave.startsWith('_') && Array.isArray(valor))
      .flatMap(([, valor]) => valor as string[]),
  ),
];

/** Prefijo de variables del centro: '004-150' → 'E2E_004_150_'. */
function prefijo(centro: string): string {
  return `E2E_${centro.replace(/-/g, '_')}_`;
}

function envCentro(centro: string, clave: string): string {
  return process.env[prefijo(centro) + clave]?.trim() ?? '';
}

function listaEnv(centro: string, clave: string): string[] {
  return envCentro(centro, clave)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Oferta del centro. `vigente` exige E2E_<centro>_OFERTA_VIGENTE=true; sin
 * esa variable el Caso 2 se salta (BG961 responde 404 en 004-150 desde
 * 2026-10-16; H0867 en 004-112 sin validar).
 */
function ofertaEnv(centro: string): OfertaCentro | null {
  const cupon = envCentro(centro, 'OFERTA_CUPON');
  const cedula = envCentro(centro, 'OFERTA_CEDULA');
  const vigente = envCentro(centro, 'OFERTA_VIGENTE').toLowerCase() === 'true';
  return cupon && cedula ? { cupon, cedula, vigente } : null;
}

/**
 * E2E_<centro>_RANGO_EFECTIVO=min-max (p.ej. "50-120"). Vacío → por defecto.
 * Decisión QA 2026-11-27: en 082-104 (Polipapel) solo la familia Y tiene stock
 * (22 SKUs, ~$150 en total), así que $1,000–$1,500 es inalcanzable ahí.
 */
function rangoEfectivoEnv(centro: string): RangoTotal {
  const valor = envCentro(centro, 'RANGO_EFECTIVO');
  if (!valor) return RANGO_EFECTIVO_POR_DEFECTO;
  // Separador "-" o "," (p.ej. "100-200" o "100,200"). Solo dos números simples:
  // "1,000-1,500" no encaja y falla con el mensaje de abajo.
  const m = /^\s*(\d+(?:\.\d+)?)\s*[-,]\s*(\d+(?:\.\d+)?)\s*$/.exec(valor);
  const min = Number(m?.[1]);
  const max = Number(m?.[2]);
  if (!m || !(min > 0) || !(max > min) || max >= 2_000) {
    throw new Error(
      `${prefijo(centro)}RANGO_EFECTIVO="${valor}" no es válido: usar "min-max" o "min,max" ` +
        '(p.ej. 100-200) con 0 < min < max < 2000 (tope de efectivo, D-07).',
    );
  }
  return { min, max };
}

/** Datos de prueba de cualquier centro, leídos del .env al usarlos (getters). */
export function datosCentro(centro: string): DatosCentro {
  return {
    get oferta() {
      return ofertaEnv(centro);
    },
    get credito() {
      return listaEnv(centro, 'CREDITO');
    },
    get rangoEfectivo() {
      return rangoEfectivoEnv(centro);
    },
  };
}
