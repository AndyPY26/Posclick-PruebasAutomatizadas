import { Page } from '@playwright/test';
import { enmascarar } from '../fixtures/dataset';
import type { OfertaCandidata } from '../fixtures/centros';
import { sesionDe } from './sesion-api';

/**
 * Verifica qué oferta especial sirve en la caja ANTES de los casos (globalSetup),
 * con la misma consulta que hace el front en "Cargar factura → Oferta Especial":
 *
 *   GET {API}/offers/v1/special-offer?accessToken=<número de autorización>&customerId=<número de documento>
 *
 * Verificado con el MCP el 2026-12-14 (FE 1.14.0): con datos inexistentes responde
 * 404 `{"code":"NOT_FOUND","message":"No se encontraron datos.","cause":{"code":"DB_NO_DATA"}}`
 * y el front muestra "Advertencia – No se encontraron datos.".
 * Es una consulta: no carga la proforma al carrito ni consume la oferta.
 * SIN FUENTE: la respuesta con una oferta válida (se asume 2xx).
 */

export type ResultadoOferta =
  | { readonly oferta: OfertaCandidata; readonly motivo: string }
  | { readonly oferta: null; readonly motivo: string };

/** Cupón enmascarado para logs: solo los 2 últimos caracteres. */
export function enmascararCupon(cupon: string): string {
  return `****${cupon.slice(-2)}`;
}

/**
 * Prueba las candidatas en orden y devuelve la primera que el backend reconoce
 * en ESTA caja (la sesión lleva el posId de la caja). Nunca lanza: si no hay
 * sesión o el backend no responde, devuelve null con el motivo.
 */
export async function verificarOfertas(
  page: Page,
  candidatas: readonly OfertaCandidata[],
): Promise<ResultadoOferta> {
  if (candidatas.length === 0) {
    return { oferta: null, motivo: 'sin ofertas en .env (E2E_OFERTA_POOL vacío)' };
  }
  const s = sesionDe(page);
  if (!s) {
    return { oferta: null, motivo: 'no se pudo verificar: sin sesión del POS capturada' };
  }
  const rechazos: string[] = [];
  for (const c of candidatas) {
    const etiqueta = `${enmascararCupon(c.cupon)}/${enmascarar(c.cedula)} (${c.origen})`;
    const url =
      `${s.base}/offers/v1/special-offer?accessToken=${encodeURIComponent(c.cupon)}` +
      `&customerId=${encodeURIComponent(c.cedula)}`;
    const status = await page
      .evaluate(
        async ({ url, headers }) => {
          const { 'content-type': _ct, ...sinContentType } = headers;
          const res = await fetch(url, { method: 'GET', headers: sinContentType });
          return res.status;
        },
        { url, headers: s.headers },
      )
      .catch(() => -1);
    if (status >= 200 && status < 300) {
      console.log(`[oferta] ${etiqueta} → HTTP ${status}: válida en esta caja`);
      return { oferta: c, motivo: `oferta ${enmascararCupon(c.cupon)} válida (${c.origen})` };
    }
    const lectura = status === 404 ? 'no existe o vencida' : status === -1 ? 'sin respuesta' : 'no verificable';
    console.log(`[oferta] ${etiqueta} → HTTP ${status}: ${lectura}`);
    rechazos.push(`${enmascararCupon(c.cupon)} HTTP ${status}`);
  }
  return { oferta: null, motivo: `ninguna oferta válida en esta caja (${rechazos.join(', ')})` };
}
