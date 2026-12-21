import { Page, expect } from '@playwright/test';
import { barajar, type ItemCarrito } from '../fixtures/dataset';
import {
  descartarSku,
  disponibleConocido,
  marcarStockConsultado,
  skuPool,
  stockYaConsultado,
  tieneStockConocido,
} from './registro-skus';
import { consultarStock } from './stock';
// Solo el tipo: InvoicePage crea esta clase, así que importarla como valor
// formaría un ciclo de módulos en tiempo de ejecución (ARQUITECTURA.md §2).
import type { InvoicePage } from '../pages/InvoicePage';

/* ============================================================================
 * CARRITO CON TOPE — algoritmo para armar un carrito cuyo total quede en un
 * rango (D-07: tope de efectivo). Vivía dentro de InvoicePage hasta el
 * 2026-12-21; se separó sin cambiar comportamiento (mismos pasos, esperas y logs).
 *
 * No declara selectores: todo lo que toca la pantalla lo hace InvoicePage
 * (`cargarCarrito`, `quitarProducto`, `leerTotal`, `skusEnCarrito`,
 * `leerCantidad`, `fijarCantidad`). Lo crea y lo usa InvoicePage:
 *   - `cargarCarritoConTope()` → `armar()`
 *   - "Validación de saldo" en `continuar()` → `reponerSinStock()`
 * ==========================================================================*/

/**
 * `cargarCarrito` no pudo agregar ningún SKU (no existen en esta caja). Es un
 * problema de DATO, no de la suite: `armar` lo usa para pasar al siguiente SKU
 * sin tragarse otros errores.
 */
export class SinSkusCargadosError extends Error {
  override name = 'SinSkusCargadosError';
}

export class CarritoConTope {
  constructor(
    private readonly invoice: InvoicePage,
    private readonly page: Page,
  ) {}

  /** Rango del último `armar`; null → el carrito no se armó con tope. */
  private rangoTotal: { min: number; max: number } | null = null;

  /**
   * Precio unitario de cada SKU agregado por `armar` (diferencia del total al
   * agregarlo). Dura toda la vida de la Page para que la reposición tras
   * "Validación de saldo" pueda subir cantidades de SKUs de pasadas anteriores.
   */
  private readonly precios = new Map<string, number>();

  /**
   * Arma un carrito cuyo total quede dentro de [minTotal, maxTotal].
   *
   * Los precios no están en el dataset: se agregan SKUs aleatorios de a 1 unidad,
   * se lee el total real tras cada uno y, si se pasa del tope, se quita ese SKU.
   * Útil para esquivar el límite de $2,000 por pago en efectivo (D-07).
   *
   * Si el pool del centro se agota sin llegar a `minTotal` (centros con pocos
   * SKUs), sube la cantidad de TODOS los artículos del carrito con precio
   * conocido (también los de pasadas anteriores, p.ej. en la reposición tras
   * "Validación de saldo"), del más caro al más barato, sin pedir más unidades
   * de las que informó validate-stock y sin pasarse del tope. La suba se reparte:
   * si un SKU llega a su máximo sin alcanzar el mínimo, se sigue con el próximo.
   *
   * @returns los items del carrito con su cantidad final.
   */
  async armar(minTotal: number, maxTotal: number, maxIntentos = 40): Promise<ItemCarrito[]> {
    // Recordado para que `reponerSinStock` reponga con el mismo rango si
    // aparece "Validación de saldo".
    this.rangoTotal = { min: minTotal, max: maxTotal };
    await this.consultarStockDelPoolUnaVez();
    const enCarrito = new Set(await this.invoice.skusEnCarrito());
    // Primero los SKUs con stock confirmado en esta caja; después el resto, al azar.
    const libres = barajar(skuPool().filter((s) => !enCarrito.has(s)));
    const pool = [
      ...libres.filter((s) => tieneStockConocido(s)),
      ...libres.filter((s) => !tieneStockConocido(s)),
    ].slice(0, maxIntentos);
    const cargados: (ItemCarrito & { precio: number })[] = [];
    for (const sku of pool) {
      const antes = await this.invoice.leerTotal();
      if (antes >= minTotal) break;
      try {
        // Sin reponer: este bucle ya elige el siguiente SKU del pool.
        await this.invoice.cargarCarrito([{ sku, cantidad: 1 }], { reponer: false });
      } catch (e) {
        // Solo el SKU inexistente en la caja (ya quedó descartado) pasa al
        // siguiente. Un timeout o una página cerrada (ENTORNO/SUITE) se propaga:
        // antes se tragaba y aparecía 40 intentos después como "pool agotado".
        if (e instanceof SinSkusCargadosError) continue;
        throw e;
      }
      // cargarCarrito ya no espera 2 s fijos sino la respuesta de offers/validate:
      // el total puede pintarse un instante después, y leerlo viejo daría precio 0.
      await expect
        .poll(() => this.invoice.leerTotal(), { timeout: 3_000 })
        .not.toBe(antes)
        .catch(() => console.log(`[cargarCarritoConTope] ${sku}: el total no cambió en 3 s`));
      const total = await this.invoice.leerTotal();
      if (total > maxTotal) {
        console.log(`[cargarCarritoConTope] ${sku} lleva el total a $${total} > $${maxTotal} → quitar`);
        await this.invoice.quitarProducto(sku);
        continue;
      }
      cargados.push({ sku, cantidad: 1, precio: total - antes });
      this.precios.set(sku, total - antes);
      console.log(`[cargarCarritoConTope] +${sku} → total=$${total}`);
    }

    if ((await this.invoice.leerTotal()) < minTotal) {
      console.log(`[cargarCarritoConTope] pool agotado bajo $${minTotal} → subir cantidades`);
      const candidatos = (await this.invoice.skusEnCarrito())
        .filter((sku) => (this.precios.get(sku) ?? 0) > 0)
        .sort((a, b) => (this.precios.get(b) ?? 0) - (this.precios.get(a) ?? 0));
      for (const sku of candidatos) {
        if ((await this.invoice.leerTotal()) >= minTotal) break;
        await this.subirCantidadHastaMinimo(sku, this.precios.get(sku) ?? 0, minTotal, maxTotal);
      }
    }

    // Cantidades reales tras la suba (las usa la entrega futura).
    for (const item of cargados) {
      item.cantidad = await this.invoice.leerCantidad(item.sku, 1);
    }
    const final = await this.invoice.leerTotal();
    const resumen = cargados.map((i) => (i.cantidad > 1 ? `${i.sku}x${i.cantidad}` : i.sku));
    console.log(`[cargarCarritoConTope] total final=$${final} skus=${resumen.join(', ')}`);
    if (final < minTotal || final > maxTotal) {
      throw new Error(
        `No se pudo armar un carrito entre $${minTotal} y $${maxTotal} (quedó en $${final}).`,
      );
    }
    return cargados.map(({ sku, cantidad }) => ({ sku, cantidad }));
  }

  /**
   * Repone el carrito después de un "Validación de saldo" (el modal ya está
   * cerrado). Por cada SKU sin stock: si faltan unidades y no el producto, baja
   * la cantidad a lo disponible; si no, lo descarta y lo quita. Después vuelve a
   * armar con el mismo rango.
   *
   * - Carrito armado con `armar` → se repone con el mismo rango.
   * - Cualquier otro carrito (p.ej. el de una proforma) → no se repone: cambiar
   *   sus ítems invalidaría el caso, así que falla con un mensaje de DATO.
   */
  async reponerSinStock(sinStock: readonly string[]): Promise<void> {
    if (!this.rangoTotal) {
      throw new Error(
        `Sin stock en esta caja: ${sinStock.join(', ')}. Este carrito no se armó con tope ` +
          '(p.ej. una proforma), así que no se reemplazan sus ítems.',
      );
    }
    for (const sku of sinStock) {
      // Si faltan unidades y no el producto, se baja la cantidad a lo disponible
      // en vez de quitarlo (2026-12-17 10-16-40, 082-101: quitar Y09126 dejó el
      // carrito en $93.19, por debajo de los $98.94 que tenía antes de subirlo).
      const disponibles = disponibleConocido(sku) ?? 0;
      const pedidas = await this.invoice.leerCantidad(sku, 0);
      if (disponibles > 0 && disponibles < pedidas) {
        console.log(`[InvoicePage.continuar] ${sku}: pide x${pedidas}, hay ${disponibles} → bajar cantidad`);
        const antes = await this.invoice.leerTotal();
        await this.invoice.fijarCantidad(sku, disponibles);
        await expect.poll(() => this.invoice.leerTotal(), { timeout: 10_000 }).not.toBe(antes);
        continue;
      }
      descartarSku(sku, 'sin stock');
      await this.invoice.quitarProducto(sku);
    }
    await this.armar(this.rangoTotal.min, this.rangoTotal.max);
  }

  /**
   * Una vez por corrida: consulta el stock de todo el pool en esta caja con el
   * mismo endpoint que usa el POS al Continuar (ver tests/support/stock.ts). Los
   * SKUs sin stock quedan descartados antes de tocar el carrito. Si la consulta
   * no responde, se sigue con el modo al azar + "Validación de saldo".
   */
  private async consultarStockDelPoolUnaVez(): Promise<void> {
    if (stockYaConsultado()) return;
    const pool = skuPool();
    const conStock = await consultarStock(this.page, pool);
    if (conStock === null) {
      // Sin sesión capturada aún o endpoint caído: se reintenta en el próximo carrito.
      console.log('[cargarCarritoConTope] consulta de stock no disponible → SKUs al azar');
      return;
    }
    marcarStockConsultado();
    // Solo el conteo: la lista de SKUs sin stock inundaba la salida.
    console.log(`[cargarCarritoConTope] stock en esta caja: ${conStock.length} de ${pool.length} SKUs del pool`);
  }

  /**
   * Sube la cantidad de `sku` en el carrito hacia `minTotal`. Calcula las
   * unidades con el precio unitario y corrige con el total real que muestra el
   * POS (descuentos por volumen). Nunca pide más unidades de las que informó
   * validate-stock (`disponibleConocido`; sin dato, no hay límite) ni se pasa de
   * `maxTotal`. Si no alcanza el mínimo, deja el SKU en la mayor cantidad
   * válida (no vuelve a 1) para que el próximo SKU sume sobre eso.
   *
   * @returns true si el total alcanzó `minTotal`.
   */
  private async subirCantidadHastaMinimo(
    sku: string,
    precio: number,
    minTotal: number,
    maxTotal: number,
  ): Promise<boolean> {
    if (precio <= 0) return false;
    const actual = await this.invoice.leerCantidad(sku, 1);
    const tope = disponibleConocido(sku) ?? Number.POSITIVE_INFINITY;
    const totalAntes = await this.invoice.leerTotal();
    const faltan = Math.ceil((minTotal - totalAntes) / precio);
    const caben = Math.floor((maxTotal - totalAntes) / precio);
    const extra = Math.min(faltan, caben, tope - actual);
    if (extra <= 0) {
      const motivo = tope - actual <= 0 ? `sin más unidades (hay ${tope})` : 'no cabe en el rango';
      console.log(`[cargarCarritoConTope] ${sku} ($${precio}) ${motivo} → siguiente`);
      return false;
    }

    let valida = actual; // última cantidad que dejó el total dentro del tope
    for (let n = actual + extra; n <= Math.min(actual + extra + 3, tope); n++) {
      await this.invoice.fijarCantidad(sku, n);
      await this.page.waitForTimeout(1_500);
      const total = await this.invoice.leerTotal();
      const real = await this.invoice.leerCantidad(sku, n);
      const disp = Number.isFinite(tope) ? `, hay ${tope}` : '';
      console.log(`[cargarCarritoConTope] ${sku} x${n} (POS: x${real}${disp}) → total=$${total}`);
      if (total > maxTotal) {
        // Se pasó del tope: volver a la última cantidad válida.
        await this.invoice.fijarCantidad(sku, valida);
        await this.page.waitForTimeout(1_500);
        return false;
      }
      if (real < n) return total >= minTotal; // el POS recortó la cantidad: queda lo que aceptó
      valida = n;
      if (total >= minTotal) return true;
    }
    return false;
  }
}
