import { Page, expect, Locator } from '@playwright/test';
import { clickCustom, clickJs, visibleEn } from '../support/dom';
import type { ItemCarrito } from '../fixtures/dataset';
import {
  DATOS_FIJOS,
  barajar,
  descartarSku,
  disponibleConocido,
  generarImei,
  marcarStockConsultado,
  montoDe,
  skuPool,
  stockYaConsultado,
  tieneStockConocido,
} from '../fixtures/dataset';
import { consultarStock, observarStock } from '../support/stock';
import { PersonSearchComponent } from './components/PersonSearchComponent';
import { CargarFacturaDialog } from './CargarFacturaDialog';
import { SuspendedTxDialog } from './SuspendedTxDialog';
import { SupervisorAuthDialog } from './SupervisorAuthDialog';
import { DeliveryPage } from './DeliveryPage';
import { PaymentPage } from './PaymentPage';

/**
 * Pantalla principal del POS: carrito de facturación (/pos-ui/invoice).
 *
 * Expone el flujo central: cargar productos, aplicar descuentos/ofertas,
 * suspender, recuperar, asignar cliente y pasar a entrega o pago.
 */
export class InvoicePage {
  constructor(private readonly page: Page) {
    // Aprende el stock de cada "Continuar" (validate-stock) y captura la sesión
    // para la consulta anticipada de cargarCarritoConTope. Idempotente por página.
    observarStock(page);
  }

  /* ---------- locators privados ---------- */
  // DOM scrape 2026-10-15 (FE 1.12.0-rc.5): id estable para el buscador.
  private readonly buscarSku = this.page.locator(
    '#mf_product_search_product_input, input[placeholder="Buscar producto por SKU"]',
  ).first();
  private readonly infoPendiente = this.page.locator('text=Pendiente');
  private readonly suspenderBtn = this.page.locator(
    '#mf_sale_product_list_table_suspended_sales_transaction',
  );
  private readonly entregaFuturaBtn = this.page.locator(
    '#mf_sale_product_list_table_future_delivery',
  );
  private readonly recuperarSuspendidaBtn = this.page.locator(
    '#mf_prod_search_product_list_table_recover_suspended_sales_transactions',
  );
  private readonly abrirCargarFacturaBtn = this.page.locator(
    '#mf_prod_search_product_list_table_find_invoice',
  );
  private readonly checkboxTodos = this.page.locator('table input[type=checkbox]');
  // Footer /invoice (DOM 2026-10-15):
  //   #mf_sale_button_cancel  → texto "Regresar" (antes "Cancelar")
  //   #mf_sale_button_accept  → texto "Continuar"
  // Hay un segundo par "Regresar"/"Continuar" arriba, el 'Continuar' superior
  // queda disabled y rompía el `.first()` genérico anterior.
  private readonly cancelarBtn = this.page.locator('#mf_sale_button_cancel');
  private readonly confirmarEliminarBtn = this.page.locator('button:has-text("Sí, eliminar")');
  private readonly continuarBtn = this.page.locator('#mf_sale_button_accept');
  /** Modal de error del POS cuando falla POST sales/v1/transaction. */
  private readonly errorTransaccion = this.page
    .getByRole('dialog')
    .filter({ has: this.page.getByRole('heading', { name: /No se pudo generar la transacci[oó]n/i }) });
  /** Indicador del encabezado cuando el POS pierde conexión con el backend. */
  private readonly fueraDeLinea = this.page.getByText('Fuera de línea', { exact: true });

  /**
   * Modal "Validación de saldo" (stock insuficiente al pulsar Continuar).
   * FE 1.12.0-rc.11 (verificado 2026-11-12, CENTRO 004-112): es un `role="dialog"`
   * SIN ancestro `lib-modal` ni `p-dialog`, así que un `xpath=ancestor::` no
   * resuelve a nada. Regla de `context.md:171`: `getByRole('dialog')` + título.
   */
  private readonly validacionSaldo = this.page
    .getByRole('dialog')
    .filter({ hasText: 'Validación de saldo' });

  /** Botón "Confirmar" del diálogo propio de suspensión (NO es el de supervisor). */
  private readonly confirmarSuspension = this.page.locator('button:has-text("Confirmar")');

  /* ---------- locators públicos (asserts) ---------- */
  readonly valorDescuento = this.page.locator('#mf_sale_discount_value');
  readonly totalValor = this.page.locator('#mf_sale_total_value');
  readonly dialogoSuspender = this.page.locator('text=Suspender transacción');
  readonly carritoVacio = this.page.locator('text=$0.00').first();

  readonly persona = new PersonSearchComponent(this.page);

  /** Rango del último `cargarCarritoConTope`; null → el carrito no se armó con tope. */
  private rangoTotal: { min: number; max: number } | null = null;

  /**
   * Precio unitario de cada SKU agregado por `cargarCarritoConTope` (diferencia
   * del total al agregarlo). Dura toda la vida de la Page para que la reposición
   * tras "Validación de saldo" pueda subir cantidades de SKUs de pasadas anteriores.
   */
  private readonly precios = new Map<string, number>();

  /* ---------- info adicional (modal intermedio al agregar SKU que lo exige) ---------- */
  private readonly ia = {
    homologacion: this.page.locator('#homologacion_0'),
    imei: this.page.locator('#imei_0 input'),
    marca: this.page.locator('#marca_0'),
    modelo: this.page.locator('#modelo_0'),
    continuar: this.page.locator('button:has-text("Continuar")'),
  };

  /* ============================================================================
   * Navegación
   * ==========================================================================*/

  async esperarCargada(): Promise<void> {
    await this.page.waitForURL(/pos-ui\/invoice/, { timeout: 30_000 });
    await this.page.waitForTimeout(2_000);
  }

  /**
   * Recarga /pos-ui/invoice (el carrito se conserva en el servidor).
   * FE 1.14.0 (verificado 2026-11-27, CENTRO 082-104): después de `vaciar()` el
   * buscador de cliente deja de responder (Buscar no dispara `GET /api/person/v1`)
   * hasta recargar; sin cliente, Continuar queda deshabilitado con totales altos.
   */
  async recargar(): Promise<void> {
    await this.page.reload({ waitUntil: 'networkidle' });
    await this.esperarCargada();
  }

  /** Pulsa Continuar del footer, atendiendo el modal de descuentos del cliente. */
  /**
   * true si Continuar del footer se habilita en hasta 10 s. FE 1.14.0
   * (verificado 2026-11-27, 082-104): con totales altos queda deshabilitado
   * mientras el carrito no tenga cliente, y se habilita con retraso al asignarlo.
   */
  private async continuarHabilitado(): Promise<boolean> {
    return expect(this.continuarBtn.first().locator('button').first())
      .toBeEnabled({ timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
  }

  private async pulsarContinuar(): Promise<void> {
    // El modal "Descuentos disponibles para el cliente" (1.13.0) deshabilita
    // Continuar mientras está abierto; puede quedar abierto o salir al pulsar.
    await this.persona.cerrarDescuentosClienteSiAplica();
    if (!(await this.continuarHabilitado())) {
      throw new Error(
        `"Continuar" del carrito está deshabilitado (total ${await this.totalValor.innerText().catch(() => '?')}). ` +
          'Causa típica en FE 1.14.0: el carrito no tiene cliente asignado (el POS lo borra al ' +
          'quitar el último producto o al vaciar).',
      );
    }
    // Varios paneles (cliente, resumen) dejan p-dialog-mask residuales que
    // interceptan el click incluso con force → JS click directo.
    await clickJs(this.continuarBtn.first());
    if (await this.persona.cerrarDescuentosClienteSiAplica()) {
      await clickJs(this.continuarBtn.first());
    }
  }

  /**
   * Pasa a /pos-ui/pay. Devuelve la Page de pago.
   *
   * Si el POS responde con "Validación de saldo" (SKUs sin stock en esta caja),
   * NO solicita ajuste de inventario: quita esos SKUs, los descarta para el
   * resto de la corrida, repone el carrito con otros del pool y reintenta
   * (hasta 3 rondas). Ver `reemplazarSinStock`.
   */
  async continuar(): Promise<PaymentPage> {
    for (let ronda = 1; ; ronda++) {
      await this.pulsarContinuar();
      // Los "Cancelar"/"Continuar" que se ven detrás del modal son los del panel
      // de resumen. Verificado 2026-11-12 en FE 1.12.0-rc.11.
      const modalSaldo = this.validacionSaldo.first();
      const saldoInsuficiente = await visibleEn(modalSaldo, 7_000);
      if (!saldoInsuficiente) break;
      if (ronda > 3) {
        throw new Error(
          'El POS sigue reportando "Validación de saldo" tras 3 rondas de reemplazo de SKUs sin stock. ' +
            'Revisa el stock de la caja o corre npm run explorar:skus.',
        );
      }
      await this.reemplazarSinStock(modalSaldo, ronda);
    }
    const pay = new PaymentPage(this.page);
    for (let intento = 1; ; intento++) {
      const llego = await this.page
        .waitForURL(/pos-ui\/pay/, { timeout: 30_000 })
        .then(() => true)
        .catch(() => false);
      if (llego) break;
      const sinTransaccion = await this.errorTransaccion.isVisible().catch(() => false);
      if (!sinTransaccion || intento === 3) {
        const offline = await this.fueraDeLinea.isVisible().catch(() => false);
        throw new Error(
          'No se pudo pasar a /pos-ui/pay' +
            (sinTransaccion ? ': el POS respondió "No se pudo generar la transacción"' : '') +
            (offline ? ' y está "Fuera de línea" (perdió conexión con el backend).' : '.'),
        );
      }
      // Visto el 2026-10-26: connection-status y sales/v1/transaction → 500 al
      // presionar Continuar. Se espera a que el POS vuelva en línea y se reintenta.
      console.log(`[InvoicePage.continuar] intento ${intento}: "No se pudo generar la transacción" → esperar conexión y reintentar`);
      await this.page.keyboard.press('Escape');
      await this.errorTransaccion.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
      await this.fueraDeLinea.waitFor({ state: 'hidden', timeout: 90_000 }).catch(() => undefined);
      await this.page.waitForTimeout(3_000);
      await clickJs(this.continuarBtn.first());
    }
    await pay.esperarCargada();
    return pay;
  }

  /** Entrega futura: selecciona todo + autoriza supervisor + navega a /delivery. */
  async irAEntregaFuturaConAutorizacion(): Promise<DeliveryPage> {
    await clickJs(this.checkboxTodos.first());
    await clickCustom(this.entregaFuturaBtn);
    const auth = new SupervisorAuthDialog(this.page);
    await auth.autorizar();
    const delivery = new DeliveryPage(this.page);
    await delivery.esperarCargada();
    return delivery;
  }

  /** Espera a que la app llegue a /pos-ui/delivery (tras autorizar por fuera). */
  async esperarEntregaFutura(): Promise<DeliveryPage> {
    const delivery = new DeliveryPage(this.page);
    await delivery.esperarCargada();
    return delivery;
  }

  /** Variante que NO autoriza: útil para validar que el modal aparece (Caso 4). */
  async abrirEntregaFutura(): Promise<SupervisorAuthDialog> {
    await clickJs(this.checkboxTodos.first());
    await clickCustom(this.entregaFuturaBtn);
    return new SupervisorAuthDialog(this.page);
  }

  /* ============================================================================
   * Carrito
   * ==========================================================================*/

  cantidadInputLocator(sku: string): Locator {
    return this.page.locator(`#mf_sale_product_list_table_quantity_${sku} input`);
  }

  /**
   * Carga items resolviendo la "Info adicional" (IMEI) cuando el SKU la exige.
   *
   * Tolerante a SKUs del pool general que no existen en esta caja: si tras
   * presionar Enter la fila del SKU no aparece en 3s, cierra el modal
   * "Producto no encontrado", descarta el SKU para el resto de la corrida y,
   * con `reponer` (por defecto), lo reemplaza por otro del pool que no esté
   * en el carrito (hasta 3 reemplazos por item pedido).
   *
   * El stock NO se valida aquí: desde FE 1.12.0-rc.11 el POS acepta SKUs sin
   * stock en el carrito y lo valida al pulsar Continuar (ver `continuar()`).
   *
   * @returns los SKUs que sí quedaron en el carrito.
   */
  async cargarCarrito(items: ItemCarrito[], { reponer = true } = {}): Promise<string[]> {
    const cargados: string[] = [];
    const saltados: string[] = [];
    const pendientes = [...items];
    const probados = new Set([...items.map((i) => i.sku), ...(await this.skusEnCarrito())]);
    // Tope de reemplazos: cada SKU inexistente cuesta ~5 s.
    let reemplazosDisponibles = items.length * 3;
    while (pendientes.length > 0) {
      const { sku, cantidad } = pendientes.shift() as ItemCarrito;
      await this.buscarSku.fill(sku);
      await this.page.keyboard.press('Enter');
      await this.page.waitForTimeout(2_000);

      const pendiente = this.infoPendiente.first();
      if (await pendiente.isVisible().catch(() => false)) {
        await pendiente.click();
        await this.ia.homologacion.fill(DATOS_FIJOS.infoAdicional.homologacion);
        await this.ia.imei.fill(generarImei());
        await this.ia.marca.fill(DATOS_FIJOS.infoAdicional.marca);
        await this.ia.modelo.fill(DATOS_FIJOS.infoAdicional.modelo);
        await this.ia.continuar.first().click();
        await this.page.waitForTimeout(1_000);
      }

      // Verificar que la fila del SKU apareció en la tabla
      const filaOk = await this.page
        .locator(`#mf_sale_product_list_table_row_${sku}`)
        .waitFor({ state: 'attached', timeout: 3_000 })
        .then(() => true)
        .catch(() => false);
      if (!filaOk) {
        await this.cerrarProductoNoEncontrado();
        descartarSku(sku, 'no existe en la caja');
        saltados.push(sku);
        const reemplazo = reponer && reemplazosDisponibles > 0
          ? skuPool().find((s) => !probados.has(s))
          : undefined;
        if (reemplazo) {
          reemplazosDisponibles--;
          probados.add(reemplazo);
          pendientes.push({ sku: reemplazo, cantidad });
        }
        console.log(
          `[InvoicePage.cargarCarrito] ⚠️ SKU=${sku} no se agregó al carrito (no existe en la caja)` +
            (reemplazo ? ` → reemplazo ${reemplazo}` : ' → skip'),
        );
        continue;
      }

      if (cantidad > 1) {
        const input = this.cantidadInputLocator(sku);
        await input.fill(String(cantidad)).catch(() => undefined);
        await input.press('Tab').catch(() => undefined);
        await this.page.waitForTimeout(600);
      }
      cargados.push(sku);
    }
    console.log(
      `[InvoicePage.cargarCarrito] Resumen: cargados=${cargados.length} ` +
        `saltados=${saltados.length} (${saltados.join(', ')})`,
    );
    if (cargados.length === 0) {
      throw new Error(
        'Ningún SKU del carrito pudo agregarse. Verifica que el pool general ' +
          '(tests/fixtures/centros.ts) tenga SKUs que existan en esta caja. SKUs probados: ' +
          saltados.join(', '),
      );
    }
    return cargados;
  }

  /**
   * SKUs que hoy están en el carrito, leídos de los ids de fila (`mf_sale_product_list_table_row_<sku>`).
   * FE 1.14.0 (trace 2026-11-27, 082-104): el modal "Validación de saldo" reusa la
   * tabla `mf_sale_product_list_table` con filas de id SIN sufijo
   * (`mf_sale_product_list_table_row_`) → se filtran los vacíos.
   */
  private async skusEnCarrito(): Promise<string[]> {
    const prefijo = 'mf_sale_product_list_table_row_';
    const ids = await this.page
      .locator(`[id^="${prefijo}"]`)
      .evaluateAll((els, p) => els.map((e) => e.id.slice(p.length)), prefijo)
      .catch(() => [] as string[]);
    return [...new Set(ids.filter(Boolean))];
  }

  /**
   * SKUs de `candidatos` que el modal "Validación de saldo" marca sin stock.
   * FE 1.14.0: el modal lista TODOS los productos del carrito (columnas Cantidad,
   * Stock, Ajuste, Entrega); los que no alcanzan llevan el chip `.stock-chip-danger`
   * ("Sin Stock"). Por eso no basta con que el SKU aparezca en el texto del modal.
   */
  private async skusEnValidacion(modal: Locator, candidatos: readonly string[]): Promise<string[]> {
    const filasSinStock = await modal
      .locator('tbody tr')
      .filter({ has: this.page.locator('.stock-chip-danger') })
      .allInnerTexts()
      .catch(() => [] as string[]);
    if (filasSinStock.length > 0) {
      return candidatos.filter((sku) => filasSinStock.some((t) => t.includes(sku)));
    }
    // Sin chips reconocibles (otra versión del modal): criterio anterior, por texto.
    const texto = (await modal.innerText().catch(() => '')) || '';
    return candidatos.filter((sku) => texto.includes(sku));
  }

  /**
   * Resuelve un "Validación de saldo" sin pedir ajuste de inventario: cierra el
   * modal con "Cancelar", quita del carrito los SKUs sin stock, los descarta
   * para la corrida y repone el carrito.
   *
   * - Carrito armado con `cargarCarritoConTope` → se repone con el mismo rango.
   * - Cualquier otro carrito (p.ej. el de una proforma) → no se repone: cambiar
   *   sus ítems invalidaría el caso, así que falla con un mensaje de DATO.
   */
  private async reemplazarSinStock(modal: Locator, ronda: number): Promise<void> {
    const sinStock = await this.skusEnValidacion(modal, await this.skusEnCarrito());
    await clickCustom(modal.locator('button:has-text("Cancelar")').first());
    await modal.waitFor({ state: 'hidden', timeout: 20_000 }).catch(() => undefined);
    console.log(
      `[InvoicePage.continuar] ronda ${ronda}: "Validación de saldo" → sin stock: ${sinStock.join(', ') || '(ninguno reconocible)'}`,
    );
    if (sinStock.length === 0) {
      throw new Error(
        '"Validación de saldo" no listó ningún SKU del carrito: no se puede reemplazar. ' +
          'Revisa el modal en el trace.',
      );
    }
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
      const input = this.cantidadInputLocator(sku);
      const pedidas = Number(await input.inputValue().catch(() => '0')) || 0;
      if (disponibles > 0 && disponibles < pedidas) {
        console.log(`[InvoicePage.continuar] ${sku}: pide x${pedidas}, hay ${disponibles} → bajar cantidad`);
        const antes = await this.leerTotal();
        await input.fill(String(disponibles));
        await input.press('Tab');
        await expect.poll(() => this.leerTotal(), { timeout: 10_000 }).not.toBe(antes);
        continue;
      }
      descartarSku(sku, 'sin stock');
      await this.quitarProducto(sku);
    }
    await this.cargarCarritoConTope(this.rangoTotal.min, this.rangoTotal.max);
  }

  /** Cierra el modal "Producto no encontrado" si quedó abierto tras un SKU inexistente. */
  private async cerrarProductoNoEncontrado(): Promise<void> {
    const modal = this.page.getByRole('dialog').filter({
      has: this.page.getByRole('heading', { name: 'Producto no encontrado' }),
    });
    if (await modal.isVisible().catch(() => false)) {
      await modal.getByRole('button', { name: 'Aceptar' }).click().catch(() => undefined);
      await modal.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
    }
  }

  /** Total del carrito leído de `#mf_sale_total_value` ("$1,234.56" → 1234.56). */
  async leerTotal(): Promise<number> {
    return montoDe(await this.totalValor.innerText().catch(() => '0'));
  }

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
  async cargarCarritoConTope(minTotal: number, maxTotal: number, maxIntentos = 40): Promise<ItemCarrito[]> {
    // Recordado para que `continuar()` pueda reponer con el mismo rango si
    // aparece "Validación de saldo".
    this.rangoTotal = { min: minTotal, max: maxTotal };
    await this.consultarStockDelPoolUnaVez();
    const enCarrito = new Set(await this.skusEnCarrito());
    // Primero los SKUs con stock confirmado en esta caja; después el resto, al azar.
    const libres = barajar(skuPool().filter((s) => !enCarrito.has(s)));
    const pool = [
      ...libres.filter((s) => tieneStockConocido(s)),
      ...libres.filter((s) => !tieneStockConocido(s)),
    ].slice(0, maxIntentos);
    const cargados: (ItemCarrito & { precio: number })[] = [];
    for (const sku of pool) {
      const antes = await this.leerTotal();
      if (antes >= minTotal) break;
      try {
        // Sin reponer: este bucle ya elige el siguiente SKU del pool.
        await this.cargarCarrito([{ sku, cantidad: 1 }], { reponer: false });
      } catch {
        continue; // SKU inexistente en la caja (ya quedó descartado)
      }
      const total = await this.leerTotal();
      if (total > maxTotal) {
        console.log(`[cargarCarritoConTope] ${sku} lleva el total a $${total} > $${maxTotal} → quitar`);
        await this.quitarProducto(sku);
        continue;
      }
      cargados.push({ sku, cantidad: 1, precio: total - antes });
      this.precios.set(sku, total - antes);
      console.log(`[cargarCarritoConTope] +${sku} → total=$${total}`);
    }

    if ((await this.leerTotal()) < minTotal) {
      console.log(`[cargarCarritoConTope] pool agotado bajo $${minTotal} → subir cantidades`);
      const candidatos = (await this.skusEnCarrito())
        .filter((sku) => (this.precios.get(sku) ?? 0) > 0)
        .sort((a, b) => (this.precios.get(b) ?? 0) - (this.precios.get(a) ?? 0));
      for (const sku of candidatos) {
        if ((await this.leerTotal()) >= minTotal) break;
        await this.subirCantidadHastaMinimo(sku, this.precios.get(sku) ?? 0, minTotal, maxTotal);
      }
    }

    // Cantidades reales tras la suba (las usa la entrega futura).
    for (const item of cargados) {
      item.cantidad = Number(await this.cantidadInputLocator(item.sku).inputValue().catch(() => '1')) || 1;
    }
    const final = await this.leerTotal();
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
    const input = this.cantidadInputLocator(sku);
    const actual = Number(await input.inputValue().catch(() => '1')) || 1;
    const tope = disponibleConocido(sku) ?? Number.POSITIVE_INFINITY;
    const totalAntes = await this.leerTotal();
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
      await input.fill(String(n));
      await input.press('Tab');
      await this.page.waitForTimeout(1_500);
      const total = await this.leerTotal();
      const real = Number(await input.inputValue().catch(() => String(n))) || n;
      const disp = Number.isFinite(tope) ? `, hay ${tope}` : '';
      console.log(`[cargarCarritoConTope] ${sku} x${n} (POS: x${real}${disp}) → total=$${total}`);
      if (total > maxTotal) {
        // Se pasó del tope: volver a la última cantidad válida.
        await input.fill(String(valida));
        await input.press('Tab');
        await this.page.waitForTimeout(1_500);
        return false;
      }
      if (real < n) return total >= minTotal; // el POS recortó la cantidad: queda lo que aceptó
      valida = n;
      if (total >= minTotal) return true;
    }
    return false;
  }

  /**
   * Pulsa Continuar sólo para que el POS valide el stock del carrito y devuelve
   * los SKUs que reporta con saldo insuficiente. **No emite venta ni solicita
   * ajustes**: cierra el modal con "Cancelar".
   *
   * Es el único oráculo de stock disponible desde la UI. FE 1.12.0-rc.11
   * (2026-11-12): el POS dejó de impedir que un SKU sin stock entre al carrito
   * y lo valida recién acá, con el modal "Validación de saldo", que lista
   * exactamente los productos a ajustar. Lo usa `explorar-skus`.
   *
   * - `[]`      → el carrito entero tiene stock (el POS navegó a /pay y se regresó)
   * - `[...]`   → esos SKUs no tienen stock suficiente
   */
  async skusSinStock(candidatos: readonly string[]): Promise<string[]> {
    // FE 1.14.0 (verificado 2026-11-27, 082-104): sin cliente asignado, Continuar
    // está deshabilitado, el POS no valida nada y el lote parecería "con stock".
    if (!(await this.continuarHabilitado())) {
      throw new Error(
        'skusSinStock: "Continuar" está deshabilitado (¿falta asignar cliente?). ' +
          'Sin validación del POS no se puede saber qué SKUs tienen stock.',
      );
    }
    await clickJs(this.continuarBtn.first());
    const modal = this.validacionSaldo.first();
    const aparecio = await visibleEn(modal, 20_000);
    if (!aparecio) {
      // Sin modal el POS aceptó el carrito: navegó a /pay. Se vuelve sin pagar.
      await this.page.waitForURL(/pos-ui\/pay/, { timeout: 20_000 }).catch(() => undefined);
      if (this.page.url().includes('/pos-ui/pay')) {
        await new PaymentPage(this.page).regresarAlCarrito(20_000);
      }
      return [];
    }
    // El modal lista sólo los productos a ajustar: los demás tienen stock.
    const sinStock = await this.skusEnValidacion(modal, candidatos);
    await clickCustom(modal.locator('button:has-text("Cancelar")').first());
    await modal.waitFor({ state: 'hidden', timeout: 20_000 }).catch(() => undefined);
    return sinStock;
  }

  /** Quita una fila del carrito con el tacho de esa fila (+ confirmación si aparece). */
  async quitarProducto(sku: string): Promise<void> {
    const eraElUltimo = (await this.skusEnCarrito()).length === 1;
    await clickCustom(this.page.locator(`#mf_sale_product_list_table_trash_${sku}`));
    await this.page.waitForTimeout(1_200);
    await clickJs(this.confirmarEliminarBtn.first()).catch(() => undefined);
    await this.page
      .locator(`#mf_sale_product_list_table_row_${sku}`)
      .waitFor({ state: 'detached', timeout: 10_000 });
    // FE 1.14.0 (trace Caso 6, 2026-11-27, CENTRO 082-104): quitar el ÚNICO
    // producto es "Eliminar factura": el POS borra el cliente y su buscador no
    // responde hasta recargar (candidato D-08). Se recarga y se reasigna el mismo
    // cliente para que el caso siga con el cliente que eligió.
    const cliente = this.persona.ultimaAsignacion;
    if (eraElUltimo && cliente) {
      console.log(`[InvoicePage.quitarProducto] ${sku} era el último producto: el POS borró el cliente → recargar y reasignar`);
      await this.recargar();
      await this.persona.asignar(cliente.doc, cliente.tipo);
    }
  }

  /** Vacía el carrito en curso (Cancelar → "Sí, eliminar"). Idempotente. */
  async vaciar(): Promise<void> {
    const cancelar = this.cancelarBtn.last();
    if (!(await cancelar.isVisible().catch(() => false))) return;
    // JS click: la máscara residual del panel de productos puede interceptar.
    await clickJs(cancelar);
    await this.page.waitForTimeout(1_200);
    await clickJs(this.confirmarEliminarBtn.first()).catch(() => undefined);
    await this.page.waitForTimeout(2_500);
    // Vaciar a propósito también borra el cliente: no reasignarlo después.
    this.persona.olvidarAsignacion();
  }

  /* ============================================================================
   * Suspensión / recuperación
   * ==========================================================================*/

  /** Lanza el diálogo de suspensión. NO pide supervisor. */
  async suspender(): Promise<void> {
    // suspenderBtn es un lib-button; clickCustom asegura disparar ngClick del
    // <button> interno aunque haya máscaras p-dialog-mask residuales.
    await clickCustom(this.suspenderBtn);
    await expect(this.dialogoSuspender).toBeVisible();
    await clickCustom(this.confirmarSuspension.first());
    await this.page.waitForTimeout(3_000);
    await expect(this.carritoVacio).toBeVisible();
  }

  /** El botón de suspender está deshabilitado cuando ya hay una suspendida. */
  async esperarSuspenderDeshabilitado(): Promise<void> {
    await expect(this.page.locator('#mf_sale_product_list_table_suspended_sales_transaction button')).toBeDisabled();
  }

  async abrirRecuperarSuspendida(): Promise<SuspendedTxDialog> {
    await clickCustom(this.recuperarSuspendidaBtn);
    const dialog = new SuspendedTxDialog(this.page);
    await dialog.esperarVisible();
    return dialog;
  }

  async abrirRecuperarSuspendidaRaw(): Promise<SuspendedTxDialog> {
    await clickCustom(this.recuperarSuspendidaBtn);
    await this.page.waitForTimeout(2_500);
    return new SuspendedTxDialog(this.page);
  }

  /* ============================================================================
   * Diálogo "Cargar factura" (lupa)
   * ==========================================================================*/

  async abrirCargarFactura(): Promise<CargarFacturaDialog> {
    await clickCustom(this.abrirCargarFacturaBtn);
    const dialog = new CargarFacturaDialog(this.page);
    await dialog.esperarVisible();
    return dialog;
  }

  async cancelar(): Promise<void> {
    // Las máscaras residuales (modal "Recuperar..." o panel de productos)
    // interceptan incluso con force. JS click bypasa el pointer system.
    await clickJs(this.cancelarBtn.first());
  }
}
