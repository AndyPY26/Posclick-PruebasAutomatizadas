import { SKU_POOL, datosCentro, type DatosCentro, type RangoTotal } from './centros';

/* ============================================================================
 * DATASET — datos de prueba y utilidades puras (sin DOM).
 *
 * Desde el 2026-11-27 las utilidades de DOM genéricas (`clickCustom`,
 * `clickJs`, `visibleEn`, `neutralizarOverlays`, `porTexto`, `cerrarDialogos`,
 * `mockImpresion`, `evidencia`) viven en `tests/support/dom.ts`.
 * ==========================================================================*/

/* ----------------------------------------------------------------------------
 * Datos por centro: globalSetup detecta el centro del POS y lo publica en
 * process.env.CAJA_ACTUAL; aquí se resuelven los datos de ese centro.
 *
 * Son funciones y no constantes: este módulo también lo importa globalSetup
 * ANTES de que exista CAJA_ACTUAL, y `playwright test --list` no corre
 * globalSetup. Una constante evaluada al importar rompería ambos.
 * --------------------------------------------------------------------------*/

/** Centro detectado por globalSetup (ej. "004-150"). */
export function cajaActual(): string {
  const caja = process.env.CAJA_ACTUAL?.trim();
  if (!caja) {
    throw new Error('CAJA_ACTUAL no está definida: la suite debe arrancar con globalSetup.');
  }
  return caja;
}

/** Datos de prueba del centro actual (oferta, crédito y rango de efectivo, desde el .env). */
export function datosCaja(): DatosCentro {
  return datosCentro(cajaActual());
}

/** Rango del total para los casos que cobran en efectivo en el centro actual. */
export function rangoEfectivo(): RangoTotal {
  return datosCaja().rangoEfectivo;
}

/* ----------------------------------------------------------------------------
 * SKUs: pool GENERAL para cualquier caja (centros.ts). Los que en esta caja no
 * existen o no tienen stock se descartan al detectarlos (InvoicePage) y ya no
 * se vuelven a ofrecer en la corrida. workers: 1 → un solo proceso, así que el
 * registro vale para todos los casos de la corrida.
 * --------------------------------------------------------------------------*/

const skusDescartados = new Map<string, string>();
const skusConStock = new Set<string>();
// Unidades que validate-stock informó por SKU (quantityAvailable). Sirve para no
// pedir más de lo que hay al subir cantidades (2026-12-17, 082-101).
const skusDisponibles = new Map<string, number>();
let stockConsultado = false;

/** Marca un SKU como inservible en esta caja durante la corrida (con el motivo). */
export function descartarSku(sku: string, motivo: string, silencioso = false): void {
  if (skusDescartados.has(sku)) return;
  skusDescartados.set(sku, motivo);
  skusConStock.delete(sku);
  skusDisponibles.delete(sku);
  if (!silencioso) {
    console.log(`[dataset] SKU ${sku} descartado en esta caja (${motivo}); quedan ${skuPool().length} en el pool`);
  }
}

/** Registra que el POS reportó stock para el SKU en esta caja (validate-stock). */
export function marcarConStock(sku: string): void {
  if (!skusDescartados.has(sku)) skusConStock.add(sku);
}

/** Guarda las unidades disponibles del SKU en esta caja (última respuesta de validate-stock). */
export function registrarDisponible(sku: string, unidades: number): void {
  if (!skusDescartados.has(sku)) skusDisponibles.set(sku, unidades);
}

/** Unidades disponibles conocidas del SKU en esta caja; undefined si no hay dato. */
export function disponibleConocido(sku: string): number | undefined {
  return skusDisponibles.get(sku);
}

/** true si el SKU ya se confirmó con stock en esta caja durante la corrida. */
export function tieneStockConocido(sku: string): boolean {
  return skusConStock.has(sku);
}

/** La consulta anticipada de stock del pool se hace una vez por corrida (workers: 1). */
export function stockYaConsultado(): boolean {
  return stockConsultado;
}
export function marcarStockConsultado(): void {
  stockConsultado = true;
}

/** SKUs del pool general que todavía no se descartaron en esta caja. */
export function skuPool(): readonly string[] {
  return SKU_POOL.filter((sku) => !skusDescartados.has(sku));
}

/* ----------------------------------------------------------------------------
 * Datos sensibles: se leen del `.env` (ver `.env.example`), nunca del código.
 * `playwright.config.ts` carga el `.env` con dotenv antes de correr la suite.
 * Las lecturas son perezosas (getters): una variable que falta solo rompe el
 * caso que la usa, con un mensaje que dice exactamente qué agregar.
 * --------------------------------------------------------------------------*/

function envRequerida(nombre: string): string {
  const valor = process.env[nombre]?.trim();
  if (!valor) {
    throw new Error(
      `Falta la variable ${nombre} en el .env. Copia .env.example a .env y complétala.`,
    );
  }
  return valor;
}

function envOpcional(nombre: string, porDefecto: string): string {
  return process.env[nombre]?.trim() || porDefecto;
}

/** Cédulas de clientes de prueba (CLUB PYCCA), separadas por coma en E2E_CEDULA_POOL. */
export function cedulaPool(): string[] {
  const pool = envRequerida('E2E_CEDULA_POOL')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  if (pool.length === 0) throw new Error('E2E_CEDULA_POOL no tiene cédulas.');
  return pool;
}

/**
 * Centro exigido por E2E_CENTRO_ESPERADO. Vacío → modo automático: la suite
 * corre en cualquier centro que detecte el POS.
 */
export function centroEsperado(): string {
  return envOpcional('E2E_CENTRO_ESPERADO', '');
}

export const CREDENCIALES = {
  sso: {
    get email() {
      return envRequerida('E2E_SSO_EMAIL');
    },
    get password() {
      return envRequerida('E2E_SSO_PASSWORD');
    },
  },
  /** Autorización de supervisor (entrega de caja, entrega futura, reimpresión). */
  supervisor: {
    /** Trama tal como la emite el lector de banda magnética (con el `%` inicial). */
    get trama() {
      return envRequerida('E2E_SUPERVISOR_TRAMA');
    },
    get clave() {
      return envRequerida('E2E_SUPERVISOR_CLAVE');
    },
    /** Por defecto, el tercer campo de la trama (`%tarjeta;id;NOMBRE`). */
    get nombre() {
      return envOpcional('E2E_SUPERVISOR_NOMBRE', this.trama.split(';')[2] ?? '');
    },
  },
  get codigoVendedor() {
    return envRequerida('E2E_CODIGO_VENDEDOR');
  },
};

/**
 * Valores fijos NO sensibles que la suite escribe en formularios. Centralizados
 * aquí (antes eran literales en el spec y en las Pages).
 */
export const DATOS_FIJOS = {
  /** Teléfono de contacto de la entrega futura (E2E_TELEFONO_ENTREGA, opcional). */
  get telefonoEntrega() {
    return envOpcional('E2E_TELEFONO_ENTREGA', '0991234567');
  },
  /** Modal "Info adicional" que exigen algunos SKUs (celulares): datos sintéticos. */
  infoAdicional: {
    homologacion: 'HOM-2026-001',
    marca: 'GENERICA',
    modelo: 'MODELO-TEST',
  },
} as const;

/* ----------------------------------------------------------------------------
 * Aleatoriedad reproducible. Toda elección aleatoria de la suite (SKUs,
 * cédulas, IMEI) sale de este generador. La semilla se imprime al primer uso:
 * para repetir un rojo con el mismo carrito, correr con E2E_SEED=<semilla>.
 * --------------------------------------------------------------------------*/

let estadoAleatorio: number | null = null;

/** Número en [0, 1) del generador mulberry32 sembrado con E2E_SEED (o al azar). */
export function aleatorio(): number {
  if (estadoAleatorio === null) {
    const env = envOpcional('E2E_SEED', '');
    const semilla = env ? Number(env) >>> 0 : Math.floor(Math.random() * 2 ** 32);
    if (env && !Number.isFinite(Number(env))) {
      throw new Error(`E2E_SEED="${env}" no es un número.`);
    }
    estadoAleatorio = semilla;
    console.log(`[dataset] semilla aleatoria ${semilla} (para repetir: E2E_SEED=${semilla})`);
  }
  estadoAleatorio = (estadoAleatorio + 0x6d2b79f5) >>> 0;
  let t = estadoAleatorio;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
}

/** Copia barajada (Fisher-Yates) con el generador sembrado. No muta la entrada. */
export function barajar<T>(items: readonly T[]): T[] {
  const copia = [...items];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(aleatorio() * (i + 1));
    [copia[i], copia[j]] = [copia[j] as T, copia[i] as T];
  }
  return copia;
}

export type ItemCarrito = { sku: string; cantidad: number };

/** Entre 10 y 12 SKUs distintos, cantidad aleatoria > 1 (2..5). */
export function generarCarrito(min = 10, max = 12): ItemCarrito[] {
  const n = Math.floor(aleatorio() * (max - min + 1)) + min;
  return barajar(skuPool())
    .slice(0, n)
    .map((sku) => ({ sku, cantidad: Math.floor(aleatorio() * 4) + 2 }));
}

export function tomarCedulas(n: number): string[] {
  return barajar(cedulaPool()).slice(0, n);
}

export function generarImei(): string {
  return `3597475${Math.floor(10_000_000 + aleatorio() * 89_999_999)}`;
}

/** "$1,234.56" → 1234.56. Texto sin número → 0. */
export const montoDe = (texto: string): number =>
  Number((/([\d]+[\d.,]*)/.exec(texto)?.[1] ?? '0').replace(/,/g, ''));

/** "DIF. CON INTERESES - (3 CUOTAS) $X" → 3. Sin plazo → 0. */
export const numeroDeCuotas = (texto: string): number =>
  Number(/\(\s*(\d+)\s*CUOTAS?\)/i.exec(texto)?.[1] ?? 0);

/** Cédula para logs: solo los últimos 4 dígitos (son datos de clientes reales). */
export function enmascarar(cedula: string): string {
  return `******${cedula.slice(-4)}`;
}
