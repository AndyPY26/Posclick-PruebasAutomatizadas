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
 * Crédito: pool general E2E_CREDITO_POOL (el cupo es del cliente, no de la caja);
 * el Caso 5 revisa el cupo de cada cédula en pantalla y usa la de mayor cupo.
 * Rango de efectivo: general E2E_RANGO_EFECTIVO (decisión QA 2026-12-14); vacío → $1,000–$1,500.
 * Oferta: pool general E2E_OFERTA_POOL que globalSetup verifica contra el POS;
 * se usa la primera válida en la caja (ver ofertasCandidatas).
 * Sin datos válidos → el caso que los necesita (2 o 5) se salta, no falla.
 * Las cédulas y cupones NO van en este archivo (son datos de clientes reales).
 * ==========================================================================*/

import skusJson from './skus.json';

/** Oferta especial de .env, aún sin verificar contra el POS. */
export interface OfertaCandidata {
  readonly cupon: string;
  readonly cedula: string;
  /** Posición en E2E_OFERTA_POOL, p.ej. `E2E_OFERTA_POOL #2`. */
  readonly origen: string;
}

export interface OfertaCentro {
  readonly cupon: string;
  readonly cedula: string;
  /**
   * true solo si globalSetup la verificó contra el POS en esta caja
   * (GET special-offer 2xx). false/null → el Caso 2 se salta.
   */
  readonly vigente: boolean;
}

/**
 * Variable con la que globalSetup publica a los workers la oferta verificada
 * (`cupon:cedula`; vacía si ninguna sirve). La lee `datosCentro().oferta`.
 */
export const ENV_OFERTA_VERIFICADA = 'E2E_OFERTA_VERIFICADA';

export interface RangoTotal {
  readonly min: number;
  readonly max: number;
}

export interface DatosCentro {
  readonly oferta: OfertaCentro | null;
  /** Cédulas de E2E_CREDITO_POOL (Caso 5, pool general); vacío → el Caso 5 se salta. */
  readonly credito: readonly string[];
  /**
   * Rango del total del carrito en los casos que cobran en efectivo (3, 6, 7).
   * Sale de E2E_RANGO_EFECTIVO (general, todas las cajas); vacío → $1,000–$1,500
   * (bajo el tope de $2,000 de D-07).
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

/**
 * Cédulas con Crédito PYCCA (Caso 5), de E2E_CREDITO_POOL=cedula,cedula. Pool
 * GENERAL: el cupo es del cliente, no de la caja (en 004-112 servían las mismas
 * cédulas que en 004-150). Las antiguas E2E_<centro>_CREDITO ya no se leen.
 */
function creditoPool(): string[] {
  return (process.env.E2E_CREDITO_POOL ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Ofertas especiales a probar, de E2E_OFERTA_POOL=cupon:cedula,cupon:cedula.
 * Es un pool GENERAL (no por centro): globalSetup las verifica contra el POS
 * en la caja detectada (tests/support/oferta.ts) y usa la primera válida.
 */
export function ofertasCandidatas(): OfertaCandidata[] {
  const candidatas: OfertaCandidata[] = [];
  const pool = (process.env.E2E_OFERTA_POOL ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  pool.forEach((par, i) => {
    const [c, d, ...resto] = par.split(':').map((v) => v.trim());
    if (!c || !d || resto.length) {
      throw new Error(
        `E2E_OFERTA_POOL: el elemento ${i + 1} no tiene la forma "cupon:cedula" (sin espacios, separados por coma).`,
      );
    }
    if (!candidatas.some((x) => x.cupon === c && x.cedula === d)) {
      candidatas.push({ cupon: c, cedula: d, origen: `E2E_OFERTA_POOL #${i + 1}` });
    }
  });
  return candidatas;
}

/** Oferta verificada por globalSetup en esta corrida (null si ninguna sirvió). */
function ofertaVerificada(): OfertaCentro | null {
  const valor = process.env[ENV_OFERTA_VERIFICADA]?.trim() ?? '';
  const [cupon, cedula] = valor.split(':');
  return cupon && cedula ? { cupon, cedula, vigente: true } : null;
}

/**
 * E2E_RANGO_EFECTIVO=min-max (p.ej. "1000-1500"), general para todas las cajas
 * (decisión QA 2026-12-14; antes E2E_<centro>_RANGO_EFECTIVO, que ya no se lee).
 * Vacío → por defecto $1,000–$1,500. Solo enteros, sin separador de miles:
 * "1.000-1.500" se rechaza (con decimales se leería como $1.00–$1.50).
 * En una caja con poco stock caro (082-104: ~$150 en total, 2026-11-27) un
 * rango alto es inalcanzable y los Casos 3, 6 y 7 fallan al armar el carrito.
 */
function rangoEfectivoEnv(): RangoTotal {
  const valor = process.env.E2E_RANGO_EFECTIVO?.trim() ?? '';
  if (!valor) return RANGO_EFECTIVO_POR_DEFECTO;
  // Separador "-" o "," (p.ej. "1000-1500" o "1000,1500"). Solo dos enteros.
  const m = /^\s*(\d+)\s*[-,]\s*(\d+)\s*$/.exec(valor);
  const min = Number(m?.[1]);
  const max = Number(m?.[2]);
  if (!m || !(min > 0) || !(max > min) || max >= 2_000) {
    throw new Error(
      `E2E_RANGO_EFECTIVO="${valor}" no es válido: usar "min-max" con enteros y sin separador de miles ` +
        '(p.ej. 1000-1500) y 0 < min < max < 2000 (tope de efectivo, D-07).',
    );
  }
  return { min, max };
}

/** Datos de prueba de cualquier centro, leídos del .env al usarlos (getters). */
export function datosCentro(_centro: string): DatosCentro {
  return {
    get oferta() {
      return ofertaVerificada();
    },
    get credito() {
      return creditoPool();
    },
    get rangoEfectivo() {
      return rangoEfectivoEnv();
    },
  };
}
