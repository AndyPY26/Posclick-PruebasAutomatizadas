import { SKU_POOL } from '../fixtures/centros';

/* ============================================================================
 * REGISTRO DE SKUs — estado de la corrida sobre el pool GENERAL de SKUs.
 *
 * SKUs: pool GENERAL para cualquier caja (centros.ts). Los que en esta caja no
 * existen o no tienen stock se descartan al detectarlos (InvoicePage, stock.ts)
 * y ya no se vuelven a ofrecer en la corrida. workers: 1 → un solo proceso, así
 * que el registro vale para todos los casos de la corrida.
 *
 * Vivía en `fixtures/dataset.ts` hasta el 2026-12-21: es estado mutable de la
 * corrida, no datos (CLAUDE.md §6: `dataset.ts` solo tiene datos). Se movió tal
 * cual, sin cambiar comportamiento.
 * ==========================================================================*/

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
