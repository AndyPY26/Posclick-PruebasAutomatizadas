import { Page, expect, Locator, Response } from '@playwright/test';
import { clickCustom, clickJs, visibleEn } from '../support/dom';
import type { ItemCarrito } from '../fixtures/dataset';
import { DATOS_FIJOS, generarImei, montoDe } from '../fixtures/dataset';
import { descartarSku, skuPool } from '../support/registro-skus';
import { observarStock } from '../support/stock';
import { CarritoConTope, SinSkusCargadosError } from '../support/carrito-con-tope';
import { PersonSearchComponent } from './components/PersonSearchComponent';
import { CargarFacturaDialog } from './CargarFacturaDialog';
import { SuspendedTxDialog } from './SuspendedTxDialog';
import { SupervisorAuthDialog } from './SupervisorAuthDialog';
import { DeliveryPage } from './DeliveryPage';
import { PaymentPage } from './PaymentPage';

/** POST que crea la venta al pulsar Continuar del carrito. */
const RUTA_TRANSACCION = /\/api\/sales\/v1\/transaction$/;

/** Respuesta de `POST sales/v1/transaction` (el cuerpo se lee en segundo plano). */
type RespuestaTx = { status: number; cuerpo: Promise<string> };

/** "HTTP 500 DB_CONN_ERROR: <mensaje>" para el error y el log. */
async function detalleTransaccion(tx: RespuestaTx | null): Promise<string> {
  if (!tx) return 'sin respuesta HTTP de sales/v1/transaction';
  const cuerpo = await tx.cuerpo;
  try {
    const j = JSON.parse(cuerpo) as { code?: string; message?: string; cause?: { code?: string } };
    const codigo = j.cause?.code ?? j.code ?? '';
    return `HTTP ${tx.status}${codigo ? ` ${codigo}` : ''}: ${j.message ?? ''}`.slice(0, 300);
  } catch {
    return `HTTP ${tx.status}: ${cuerpo.slice(0, 200)}`;
  }
}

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

  /**
   * Algoritmo del carrito con tope (tests/support/carrito-con-tope.ts). Vive lo
   * mismo que la Page: guarda el rango y los precios para reponer tras
   * "Validación de saldo". Sin selectores: usa los métodos de esta Page.
   */
  private readonly carrito = new CarritoConTope(this, this.page);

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
   *
   * Si el POS responde "No se pudo generar la transacción", solo reintenta
   * cuando el problema es de conexión (ver `esReintentable`).
   */
  async continuar(): Promise<PaymentPage> {
    // Última respuesta de POST sales/v1/transaction: decide si el reintento es seguro.
    let ultimaTx: RespuestaTx | null = null;
    const escuchar = (res: Response): void => {
      if (RUTA_TRANSACCION.test(res.url()) && res.request().method() === 'POST') {
        ultimaTx = { status: res.status(), cuerpo: res.text().catch(() => '') };
      }
    };
    this.page.on('response', escuchar);
    try {
      return await this.continuarHastaPago(() => ultimaTx);
    } finally {
      this.page.off('response', escuchar);
    }
  }

  private async continuarHastaPago(ultimaTx: () => RespuestaTx | null): Promise<PaymentPage> {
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
      const offline = await this.fueraDeLinea.isVisible().catch(() => false);
      const tx = ultimaTx();
      const detalle = sinTransaccion ? ` (${await detalleTransaccion(tx)})` : '';
      if (!sinTransaccion || intento === 3 || !this.esReintentable(tx, offline)) {
        throw new Error(
          'No se pudo pasar a /pos-ui/pay' +
            (sinTransaccion ? `: el POS respondió "No se pudo generar la transacción"${detalle}` : '') +
            (offline ? ' y está "Fuera de línea" (perdió conexión con el backend).' : '.') +
            (sinTransaccion && !offline
              ? ' Sin reintento: el backend respondió con el POS en línea, reintentar reenvía la misma ' +
                'venta (transactionId vacío, no idempotente) y en las corridas del 11 y 14-dic nunca sirvió.'
              : ''),
        );
      }
      // Visto el 2026-10-26: connection-status y sales/v1/transaction → 500 al
      // presionar Continuar. Se espera a que el POS vuelva en línea y se reintenta.
      console.log(
        `[InvoicePage.continuar] intento ${intento}: "No se pudo generar la transacción"${detalle} ` +
          'con el POS "Fuera de línea" → esperar conexión y reintentar',
      );
      await this.page.keyboard.press('Escape');
      await this.errorTransaccion.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
      await this.fueraDeLinea.waitFor({ state: 'hidden', timeout: 90_000 }).catch(() => undefined);
      await this.page.waitForTimeout(3_000);
      await clickJs(this.continuarBtn.first());
    }
    await pay.esperarCargada();
    return pay;
  }

  /**
   * ¿Es seguro reenviar la venta? `POST sales/v1/transaction` va con
   * `transactionId` vacío (el id lo pone el backend): no es idempotente, y si un
   * intento fallido llegó a guardar algo, otro POST lo duplica.
   *
   * - POS "Fuera de línea" → sí: problema de conexión (2026-10-26), esperar sirve.
   * - Sin respuesta HTTP registrada → sí: la venta no llegó al backend.
   * - Respuesta del backend con el POS en línea (p.ej. 500 `DB_CONN_ERROR`
   *   "Column 'co_secuencia' cannot be null") → no: es determinista. En las 6
   *   corridas del 11 y 14-dic los 2 reintentos repitieron el mismo 500 con el
   *   mismo body; no sirvieron y solo mandaban la venta otra vez.
   */
  private esReintentable(tx: RespuestaTx | null, offline: boolean): boolean {
    return offline || tx === null;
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

  private cantidadInputLocator(sku: string): Locator {
    return this.page.locator(`#mf_sale_product_list_table_quantity_${sku} input`);
  }

  /** Cantidad del SKU en el carrito; `porDefecto` si no se puede leer o no es un número > 0. */
  async leerCantidad(sku: string, porDefecto: number): Promise<number> {
    const valor = await this.cantidadInputLocator(sku).inputValue().catch(() => String(porDefecto));
    return Number(valor) || porDefecto;
  }

  /**
   * Escribe la cantidad del SKU y confirma con Tab. Este `p-inputnumber` sí
   * acepta `fill` (context.md §Selectores, verificado 2026-11-27). No espera:
   * el llamador decide cómo esperar el recálculo del total.
   */
  async fijarCantidad(sku: string, cantidad: number): Promise<void> {
    const input = this.cantidadInputLocator(sku);
    await input.fill(String(cantidad));
    await input.press('Tab');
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
      const agregado = this.esperarAgregado(sku);
      await this.page.keyboard.press('Enter');
      await agregado;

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
      throw new SinSkusCargadosError(
        'Ningún SKU del carrito pudo agregarse. Verifica que el pool general ' +
          '(tests/fixtures/centros.ts) tenga SKUs que existan en esta caja. SKUs probados: ' +
          saltados.join(', '),
      );
    }
    return cargados;
  }

  /**
   * Espera a que el POS termine de procesar el Enter del buscador para `sku`.
   *
   * Medido en 4 traces (2026-12-11 → 16, 004-126 y 082-101, 62 SKUs): tras el
   * Enter el FE hace `GET product/v1/<sku>` (termina a ~0.5 s) y, si el producto
   * existe, `POST offers/v1/validate` (termina entre 1.0 y 1.6 s), que es lo
   * último antes de que la fila y el total queden listos. Se espera esa
   * respuesta, o un GET de producto no-OK (SKU inexistente).
   *
   * Tope de 2 s: el valor fijo que había antes. Un SKU que no dispare ninguna de
   * las dos (p.ej. el de "Info adicional", no medido) espera lo mismo que antes:
   * nunca es más lento que la espera fija que reemplaza.
   */
  private esperarAgregado(sku: string): Promise<unknown> {
    return this.page
      .waitForResponse(
        (r) => {
          const ruta = new URL(r.url()).pathname;
          if (r.request().method() === 'POST' && ruta.endsWith('/api/offers/v1/validate')) return true;
          return ruta.endsWith(`/api/product/v1/${sku}`) && !r.ok();
        },
        { timeout: 2_000 },
      )
      .catch(() => null);
  }

  /**
   * SKUs que hoy están en el carrito, leídos de los ids de fila (`mf_sale_product_list_table_row_<sku>`).
   * FE 1.14.0 (trace 2026-11-27, 082-104): el modal "Validación de saldo" reusa la
   * tabla `mf_sale_product_list_table` con filas de id SIN sufijo
   * (`mf_sale_product_list_table_row_`) → se filtran los vacíos.
   */
  async skusEnCarrito(): Promise<string[]> {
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
   * Resuelve un "Validación de saldo" sin pedir ajuste de inventario: lee los
   * SKUs sin stock, cierra el modal con "Cancelar" y delega la reposición en
   * `CarritoConTope.reponerSinStock` (baja cantidades o quita y descarta SKUs, y
   * vuelve a armar con el mismo rango; un carrito sin tope falla con mensaje de DATO).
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
    await this.carrito.reponerSinStock(sinStock);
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
   * Arma un carrito cuyo total quede dentro de [minTotal, maxTotal] (D-07). El
   * algoritmo vive en `tests/support/carrito-con-tope.ts` (`CarritoConTope.armar`):
   * SKUs de a 1 (primero los de stock conocido), quita el que pasa del tope y,
   * si el pool se agota bajo el mínimo, sube cantidades del más caro al más barato.
   *
   * @returns los items del carrito con su cantidad final.
   */
  cargarCarritoConTope(minTotal: number, maxTotal: number, maxIntentos = 40): Promise<ItemCarrito[]> {
    return this.carrito.armar(minTotal, maxTotal, maxIntentos);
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
    const fila = this.page.locator(`#mf_sale_product_list_table_row_${sku}`);
    const confirmar = this.confirmarEliminarBtn.first();
    const totalAntes = await this.leerTotal();
    await clickCustom(this.page.locator(`#mf_sale_product_list_table_trash_${sku}`));
    // Antes 1.2 s fijos. El tacho quita la fila sin confirmación (context.md
    // §Trucos): en el trace 2026-12-21_11-34-57 (004-112, 9 SKUs quitados) el FE
    // recalcula con POST offers/v1/validate, que termina entre 0.45 y 0.66 s del
    // click. Se espera lo que ocurra primero: la fila desaparece o aparece
    // "Sí, eliminar" (no visto en ninguna corrida; se conserva por si acaso).
    await expect
      .poll(async () => (await fila.count()) === 0 || (await confirmar.isVisible().catch(() => false)), {
        timeout: 10_000,
      })
      .toBe(true);
    if (await confirmar.isVisible().catch(() => false)) {
      await clickJs(confirmar).catch(() => undefined);
    }
    await fila.waitFor({ state: 'detached', timeout: 10_000 });
    // La fila puede irse antes de que offers/validate recalcule el total: quien
    // llama (armar) lee el total justo después como base del próximo SKU.
    await expect
      .poll(() => this.leerTotal(), { timeout: 3_000 })
      .not.toBe(totalAntes)
      .catch(() => console.log(`[InvoicePage.quitarProducto] ${sku}: el total no cambió en 3 s`));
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
