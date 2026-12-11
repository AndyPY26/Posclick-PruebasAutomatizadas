import { Page } from '@playwright/test';
import { descartarSku, marcarConStock } from '../fixtures/dataset';
import { SKU_POOL } from '../fixtures/centros';

/**
 * Stock de la caja a partir del endpoint que el propio POS usa al pulsar
 * "Continuar" en el carrito (verificado en trace 2026-11-27, FE 1.14.0, 082-104):
 *
 *   POST {API}/product/v1/validate-stock
 *   body: [{ product, quantityRequested, quantityCartBilling, quantityService }]
 *   resp: [{ product, quantityRequested, quantityAvailable, totalBalance, isValid }]
 *
 * Es una consulta: el front la llama en cada Continuar y, si algún producto
 * viene con isValid=false, muestra "Validación de saldo". No reserva ni mueve stock.
 *
 * Dos usos:
 *  - `observarStock(page)`: escucha pasivamente cada respuesta del front y
 *    registra qué SKUs tienen stock y cuáles no (dataset).
 *  - `consultarStock(page, skus)`: hace la misma consulta por adelantado con las
 *    cabeceras de sesión que ya usa el front, para armar el carrito solo con SKUs
 *    que tienen stock en ESTA caja (los pools generales tienen ~6% con stock en
 *    082-104). Si falla, devuelve null y la suite sigue con el modo al azar.
 */

const RUTA = /\/api\/product\/v1\/validate-stock$/;
// Cabeceras que manda el front en validate-stock (trace 2026-12-01, FE 1.14.0).
const CABECERAS_SESION = ['authorization', 'x-offline-mode', 'bearertoken', 'posid', 'posip', 'userid'] as const;

interface ItemStock {
  product: string;
  quantityAvailable: number;
  isValid: boolean;
}

const observadas = new WeakSet<Page>();
// Páginas con una consultaStock en curso: sus respuestas pasan también por el
// listener pasivo (el fetch corre en la página) y ya se registran en silencio allí.
const consultando = new WeakSet<Page>();
const sesion = new WeakMap<Page, { base: string; headers: Record<string, string> }>();

/** Idempotente: instala los listeners una sola vez por página. */
export function observarStock(page: Page): void {
  if (observadas.has(page)) return;
  observadas.add(page);
  page.on('request', async (req) => {
    const m = /^(https?:\/\/[^/]+\/api)\//.exec(req.url());
    if (!m) return;
    // allHeaders(), no headers(): headers() oculta Authorization (el JWT con el
    // que autentica el backend; sin él → 401). Trace 2026-12-01, 004-126.
    const h = await req.allHeaders().catch(() => ({} as Record<string, string>));
    if (!h.authorization || !h.bearertoken) return;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    for (const k of CABECERAS_SESION) if (h[k]) headers[k] = h[k];
    sesion.set(page, { base: m[1], headers });
  });
  page.on('response', async (res) => {
    if (!RUTA.test(res.url()) || !res.ok() || consultando.has(page)) return;
    const items = (await res.json().catch(() => null)) as ItemStock[] | null;
    if (Array.isArray(items)) registrar(items, false);
  });
}

function registrar(items: ItemStock[], silencioso: boolean): void {
  for (const i of items) {
    // Solo SKUs del pool: el POS también valida productos que agrega él mismo
    // (p.ej. los del regalo en el pago, familia G), que no son de la suite.
    if (!i?.product || !SKU_POOL.includes(i.product)) continue;
    if (i.isValid && i.quantityAvailable > 0) marcarConStock(i.product);
    else descartarSku(i.product, 'sin stock (validate-stock)', silencioso);
  }
}

/**
 * Consulta el stock de `skus` en la caja, de a lotes. Devuelve los que tienen
 * stock, o null si no hay sesión capturada o el endpoint no respondió.
 */
export async function consultarStock(page: Page, skus: readonly string[], lote = 60): Promise<string[] | null> {
  const s = sesion.get(page);
  if (!s) {
    console.log('[stock] sin sesión capturada todavía (ninguna llamada del POS con Authorization desde que se creó la Page)');
    return null;
  }
  const conStock: string[] = [];
  let respondio = false;
  consultando.add(page);
  try {
    let fallos = 0;
    for (let i = 0; i < skus.length; i += lote) {
      const body = skus.slice(i, i + lote).map((product) => ({
        product,
        quantityRequested: 1,
        quantityCartBilling: 1,
        quantityService: 0,
      }));
      const r = await page
        .evaluate(
          async ({ url, headers, body }) => {
            const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
            const texto = await res.text();
            return { status: res.status, texto };
          },
          { url: `${s.base}/product/v1/validate-stock`, headers: s.headers, body },
        )
        .catch((e: Error) => ({ status: -1, texto: e.message }));
      let items: unknown = null;
      if (r.status >= 200 && r.status < 300) {
        try {
          items = JSON.parse(r.texto);
        } catch {
          items = null;
        }
      }
      if (!Array.isArray(items)) {
        // Lote fallido: esos SKUs quedan sin saber. Se loguea solo el primero
        // (status + inicio del cuerpo) para diagnosticar sin inundar la salida.
        if (fallos++ === 0) {
          console.log(`[stock] validate-stock lote ${i / lote + 1} → HTTP ${r.status}: ${r.texto.slice(0, 200)}`);
        }
        continue;
      }
      respondio = true;
      registrar(items as ItemStock[], true);
      for (const it of items as ItemStock[]) if (it.isValid && it.quantityAvailable > 0) conStock.push(it.product);
    }
    return respondio ? conStock : null;
  } finally {
    consultando.delete(page);
  }
}
