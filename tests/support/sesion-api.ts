import { Page } from '@playwright/test';

/**
 * Sesión del backend del POS, capturada de las llamadas que hace el propio front.
 *
 * El backend autentica con la cabecera `Authorization` (JWT; sin ella → 401) y
 * espera además las cabeceras de caja (`posId`, `posIp`, `userId`, …). En vez de
 * reconstruirlas, se copian de cualquier llamada del front a `{API}/…`
 * (trace 2026-12-01, FE 1.14.0, 004-126). La usan `stock.ts` (validate-stock) y
 * `oferta.ts` (special-offer) para consultar el backend por adelantado.
 */

// Cabeceras que manda el front a la API (trace 2026-12-01, FE 1.14.0).
const CABECERAS_SESION = ['authorization', 'x-offline-mode', 'bearertoken', 'posid', 'posip', 'userid'] as const;

export interface SesionApi {
  /** Base de la API, p.ej. `http://localhost:3000/api`. */
  readonly base: string;
  readonly headers: Record<string, string>;
}

const capturando = new WeakSet<Page>();
const sesiones = new WeakMap<Page, SesionApi>();

/** Idempotente: empieza a copiar la sesión de las llamadas del front de esta página. */
export function capturarSesion(page: Page): void {
  if (capturando.has(page)) return;
  capturando.add(page);
  page.on('request', async (req) => {
    const m = /^(https?:\/\/[^/]+\/api)\//.exec(req.url());
    if (!m) return;
    // allHeaders(), no headers(): headers() oculta Authorization.
    const h = await req.allHeaders().catch(() => ({} as Record<string, string>));
    if (!h.authorization || !h.bearertoken) return;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    for (const k of CABECERAS_SESION) if (h[k]) headers[k] = h[k];
    sesiones.set(page, { base: m[1], headers });
  });
}

/** Última sesión capturada en la página, o undefined si el front aún no llamó a la API. */
export function sesionDe(page: Page): SesionApi | undefined {
  return sesiones.get(page);
}
