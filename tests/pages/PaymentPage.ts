import { Page, expect } from '@playwright/test';
import { montoDe } from '../fixtures/dataset';
import { clickCustom, clickJs, visibleEn } from '../support/dom';
import { CreditoPyccaForm } from './components/CreditoPyccaForm';

/**
 * Pantalla de cobro (/pos-ui/pay).
 *
 * Contiene el flujo de pago en efectivo y un sub-componente `CreditoPyccaForm`
 * para pagos a crédito directo PYCCA.
 */
export class PaymentPage {
  constructor(private readonly page: Page) {}

  readonly efectivo = this.page.locator('text=EFECTIVO');
  readonly creditoPycca = this.page.locator('text=CREDITO PYCCA');
  readonly transaccionFinalizada = this.page.locator('text=Transacción finalizada');
  // Modal de promo "Compra x Compra". Cambia de forma segun el FE:
  //  - 1.13.0 / rc.5: "Seleccionar regalo", un input[type=radio] por regalo.
  //  - 1.12.0-rc.12 : "Seleccionar Productos" (mf-prod-modal-product-selector),
  //    un p-checkbox por fila + #button_aceptar (disabled hasta marcar uno).
  // El host es un p-dialog con id dinamico (modal_dialog_id_*): se filtra por rol.
  readonly modalRegalo = this.page
    .getByRole('dialog')
    .filter({ hasText: /Seleccionar (regalo|Productos)/ });
  /**
   * Modal "Descuentos disponibles" que abre "Continuar" de /pay para clientes
   * con descuento (colaborador/permanente): un radio por descuento, "Cancelar" y
   * "Aceptar" (deshabilitado hasta elegir uno). Visto en el DOM al fallar el
   * Caso 6 (corrida 2026-12-21_10-15-56, CENTRO 004-112): `dialog` > heading
   * "Descuentos disponibles" (h2) > radio "Dscto. Permanente/Colabora.".
   * NO es "Descuentos disponibles para el cliente" (carrito, solo Aceptar, ver
   * PersonSearchComponent): `exact` en el heading evita confundirlos.
   */
  private readonly modalDescuentos = this.page.getByRole('dialog').filter({
    has: this.page.getByRole('heading', { name: 'Descuentos disponibles', exact: true }),
  });
  readonly valorTotalRow = this.page.locator('text=Valor total').locator('..');
  // Input "Valor a pagar" en /pos-ui/pay.
  // DOM 2026-10-15: #valueToPay es el wrapper <p-inputnumber>, no un <input>.
  // El <input> real vive adentro (sin id) y el placeholder "$ 0.00" lo identifica.
  readonly inputPrincipal = this.page
    .locator('#valueToPay input, input[placeholder="$ 0.00"]')
    .first();

  // IDs reales descubiertos vía scrape DOM (v2026-10): el botón "Agregar"
  // y los "Continuar/Procesar" tienen IDs estables que no requieren
  // ambiguos text matchers.
  private readonly agregarBtn = this.page.locator('#button_agregar').first();
  // DOM 2026-10-15: en /pos-ui/pay hay DOS botones "Continuar" (el del header
  // está disabled). El summary panel usa un <lib-button id="button_actions.continue">
  // con un botón interno; el id está escapado porque contiene punto literal.
  private readonly continuarBtn = this.page.locator('[id="button_actions.continue"]').first();
  // El botón "Procesar" vive dentro del modal "Procesando Pago" (p-dialog con
  // clase p-button-success). Usar `button.p-button-success:has-text("Procesar")`
  // apunta al <button> real que dispara el handler Angular.
  private readonly procesarBtn = this.page
    .locator('button.p-button-success:has-text("Procesar"), button:has-text("Procesar")')
    .first();
  // Modal "Registro de pago en efectivo" (FE 1.13.0).
  private readonly pagarMontoInput = this.page.locator('input#paymentAmount');
  private readonly recibidoInput = this.page.locator('input#receivedAmount');
  private readonly aceptarRegistroEfectivoBtn = this.page.locator('[id="button_actions.accept"]').last();

  readonly credito = new CreditoPyccaForm(this.page);

  /** "Regresar" del summary panel; id con punto literal → selector escapado. */
  private readonly regresarBtn = this.page.locator('[id="button_actions.return"]').first();

  /**
   * Vuelve de /pos-ui/pay al carrito SIN pagar. Tolerante: si el botón no está o
   * la navegación no llega, no lanza (el llamador decide qué hacer después).
   */
  async regresarAlCarrito(timeout = 30_000): Promise<void> {
    await clickCustom(this.regresarBtn).catch(() => undefined);
    await this.page.waitForURL(/pos-ui\/invoice/, { timeout }).catch(() => undefined);
  }

  async esperarCargada(): Promise<void> {
    await this.page.waitForURL(/pos-ui\/pay/, { timeout: 30_000 });
    // El modal "Pagos pendientes sin facturar" puede aparecer también en /pay
    // tras llegar con estado dirty de ejecuciones anteriores.
    const pagosPend = this.page.locator('text=Pagos pendientes sin facturar');
    if (await pagosPend.isVisible({ timeout: 2_000 }).catch(() => false)) {
      // "Ahora no" es menos invasivo que "Reversar" (que requiere auth).
      const ahoraNo = this.page.locator('button:has-text("Ahora no")');
      if (await ahoraNo.isVisible().catch(() => false)) {
        await clickJs(ahoraNo.first()).catch(() => {});
        await this.page.waitForTimeout(2_000);
      }
    }
  }

  /**
   * Resumen del summary panel de /pos-ui/pay (FE 1.13.0). Los valores no tienen
   * id: "Valor total", "Valor registrado" y "Descuento" son pares <h2> etiqueta
   * + <h2> valor, y "Pendiente" es un <span> seguido del único <h1> del panel.
   * "Pendiente" es el monto exacto que el POS exige para dejar finalizar.
   */
  async leerResumen(): Promise<{ total: number; registrado: number; descuento: number; pendiente: number }> {
    return this.page.evaluate(() => {
      const num = (t?: string | null) => Number((t || '').replace(/[^0-9.]/g, '')) || 0;
      const panel = document.querySelector('[id^="summary_panel_body"]');
      const h2 = Array.from(panel?.querySelectorAll('h2') ?? []).map((h) => (h.textContent || '').trim());
      const valor = (label: string) => {
        const i = h2.indexOf(label);
        return i >= 0 ? num(h2[i + 1]) : 0;
      };
      const total = valor('Valor total');
      const registrado = valor('Valor registrado');
      // El <h1> muestra el valor absoluto: si ya se registró de más (p.ej. el
      // descuento de colaborador por EFECTIVO bajó el total después de Agregar)
      // el pendiente real es negativo (sobrepago).
      const absPendiente = num(panel?.querySelector('h1')?.textContent);
      const pendiente = registrado > total + 0.005 ? -absPendiente : absPendiente;
      return { total, registrado, descuento: valor('Descuento'), pendiente };
    });
  }

  /** Borra todos los pagos de la tabla "Pagos registrados" (tacho de cada fila). */
  private async eliminarPagosRegistrados(): Promise<void> {
    for (let i = 0; i < 5; i++) {
      const borrado = await this.page.evaluate(() => {
        const fila = document.querySelector('#mf_pay_recorded_payments_table_row_0_actions');
        const botones = Array.from(fila?.querySelectorAll('button') ?? []) as HTMLButtonElement[];
        const tacho = botones[botones.length - 1];
        tacho?.click();
        return !!tacho;
      });
      if (!borrado) return;
      await this.page.waitForTimeout(2_000);
    }
  }

  /** Selecciona EFECTIVO si no está marcado (el regalo lo deselecciona). */
  private async seleccionarEfectivo(): Promise<void> {
    const marcado = await this.page
      .locator('#check1')
      .isChecked()
      .catch(() => false);
    if (marcado) return;
    await clickJs(this.page.locator('label[for=check1]')).catch(() => clickJs(this.efectivo.first()));
    await this.page.waitForTimeout(1_500);
  }

  /**
   * Si aparece el modal "Seleccionar regalo", elige el primer regalo y acepta.
   * Devuelve true si hubo regalo: en 1.13.0 el regalo SUMA su precio al total
   * (p.ej. tiradera $2.99) y deselecciona el método de pago, así que queda un
   * pendiente nuevo que hay que cubrir.
   */
  private async resolverRegaloSiAplica(): Promise<boolean> {
    const visible = await visibleEn(this.modalRegalo, 4_000);
    if (!visible) return false;
    // tbody: evita el checkbox "seleccionar todo" del thead.
    const primerRegalo = this.modalRegalo
      .locator('input[type=radio], tbody input.p-checkbox-input')
      .first();
    await clickJs(primerRegalo).catch(() => primerRegalo.click({ force: true }).catch(() => undefined));
    await this.page.waitForTimeout(800);
    // `#button_aceptar` es un <p-button> wrapper; el <button> real vive adentro.
    // En la variante con radios el "Aceptar" ya es el <button>: se cubren las dos.
    const aceptarBtn = this.modalRegalo
      .locator('#button_aceptar button, button:has-text("Aceptar")')
      .first();
    await expect(aceptarBtn).toBeEnabled({ timeout: 5_000 });
    await clickCustom(aceptarBtn);
    await this.page.waitForTimeout(2_500);
    return true;
  }

  /**
   * Elige el descuento del modal "Descuentos disponibles" y acepta (decisión QA
   * 2026-12-21: si el POS lo ofrece, se toma; si no aparece, el cobro es el normal).
   * El descuento baja el total con el pago ya registrado: queda sobrepago, que
   * `registrarEfectivoHastaCubrir` resuelve borrando el pago y repagando.
   */
  private async aplicarDescuentoDisponible(): Promise<void> {
    const modal = this.modalDescuentos.first();
    // La corrida que lo mostró tenía una sola opción; se registra cuál se elige.
    const opcion = modal.getByRole('radio').first();
    const etiqueta = ((await opcion.getAttribute('aria-label').catch(() => null)) ??
      (await modal.innerText().catch(() => ''))).replace(/\s+/g, ' ').slice(0, 120);
    console.log(`[pagarEnEfectivo] modal "Descuentos disponibles" → elegir: ${etiqueta}`);
    const antes = (await this.leerResumen()).descuento;
    await clickJs(opcion).catch(() => opcion.click({ force: true }));
    const aceptar = modal.getByRole('button', { name: 'Aceptar' });
    // Aceptar se habilita solo con un descuento elegido: confirma que el radio tomó.
    await expect(aceptar).toBeEnabled({ timeout: 5_000 });
    await clickCustom(aceptar);
    await modal.waitFor({ state: 'hidden', timeout: 15_000 });
    // Esperar a que el resumen refleje el descuento antes de recalcular el pago.
    try {
      await expect
        .poll(async () => (await this.leerResumen()).descuento, { timeout: 10_000 })
        .toBeGreaterThan(antes);
    } catch {
      console.log('[pagarEnEfectivo] el resumen no mostró descuento nuevo en 10 s → se sigue con el total actual');
    }
    const r = await this.leerResumen();
    console.log(
      `[pagarEnEfectivo] descuento aplicado → total=$${r.total} descuento=$${r.descuento} pendiente=$${r.pendiente}`,
    );
  }

  /**
   * Registra pagos en efectivo hasta que el pendiente del resumen llegue a 0.
   * Cada pago se limita a $2,000 (tope por transacción en efectivo; ver D-07).
   */
  private async registrarEfectivoHastaCubrir(): Promise<void> {
    const LIMITE_EFECTIVO = 2000;
    for (let i = 0; i < 15; i++) {
      let r = await this.leerResumen();
      console.log(
        `[pagarEnEfectivo] iter=${i} total=$${r.total} registrado=$${r.registrado} pendiente=$${r.pendiente}`,
      );
      if (r.pendiente === 0) return;
      if (r.pendiente < 0) {
        // Clientes colaboradores tienen 10% de descuento pagando en EFECTIVO: el
        // total baja después de registrar el pago y queda sobrepago. Se borra el
        // pago y se vuelve a pagar el total ya descontado.
        console.log(`[pagarEnEfectivo] sobrepago de $${-r.pendiente} → borrar pagos y repagar`);
        await this.eliminarPagosRegistrados();
        continue;
      }

      await this.seleccionarEfectivo();
      // Elegir EFECTIVO puede aplicar el descuento por forma de pago: releer.
      r = await this.leerResumen();
      if (r.pendiente <= 0) continue;
      const monto = Math.min(r.pendiente, LIMITE_EFECTIVO);
      // focus + select + fill + Tab sincroniza el model de p-inputnumber.
      await this.inputPrincipal
        .evaluate((el: HTMLInputElement) => {
          el.focus();
          el.select();
        })
        .catch(() => undefined);
      await this.inputPrincipal.fill(monto.toFixed(2));
      await this.inputPrincipal.press('Tab');
      await this.page.waitForTimeout(700);
      await clickCustom(this.agregarBtn);
      await this.page.waitForTimeout(2_000);
    }
    throw new Error('El pendiente no llegó a $0 tras 15 pagos en efectivo.');
  }

  /**
   * Pago completo en efectivo (FE 1.13.0):
   *  1. Registrar pagos hasta pendiente $0.
   *  2. Continuar → puede aparecer:
   *     - "Descuentos disponibles" (cliente con descuento): se elige y acepta;
   *       el total baja → volver al paso 1 y Continuar de nuevo.
   *     - "Seleccionar regalo": el regalo agrega su precio al total → idem.
   *     Sin ninguno de los dos, el cobro sigue normal.
   *  3. Confirmar cada modal "Procesando Pago" (uno por pago) con "Procesar".
   */
  async pagarEnEfectivo(): Promise<void> {
    for (let ronda = 0; ronda < 3; ronda++) {
      await this.registrarEfectivoHastaCubrir();
      await clickCustom(this.continuarBtn);
      await this.page.waitForTimeout(2_000);
      // Una sola espera para los dos modales posibles: el camino sin modales
      // no suma tiempo respecto de antes (la misma espera de 4 s del regalo).
      const hayModal = await visibleEn(this.modalDescuentos.or(this.modalRegalo).first(), 4_000);
      if (!hayModal) break;
      if (await this.modalDescuentos.first().isVisible().catch(() => false)) {
        await this.aplicarDescuentoDisponible();
        continue;
      }
      if (!(await this.resolverRegaloSiAplica())) break;
      const r = await this.leerResumen();
      console.log(`[pagarEnEfectivo] regalo agregado → total=$${r.total} pendiente=$${r.pendiente}`);
    }

    // Por cada pago: "Procesando Pago" (Procesar) → "Registro de pago en
    // efectivo" (Recibido + Aceptar). Se repite hasta "Transacción finalizada".
    for (let i = 0; i < 10; i++) {
      if (await this.transaccionFinalizada.isVisible().catch(() => false)) break;

      const procesarVisible = await visibleEn(this.procesarBtn, 5_000);
      if (procesarVisible) {
        console.log(`[pagarEnEfectivo] "Procesando Pago" #${i + 1} → Procesar`);
        await this.procesarBtn.click({ force: true }).catch(() => undefined);
        await this.page.waitForTimeout(2_500);
      }

      const registrado = await this.registrarEfectivoRecibidoSiAplica();
      if (!procesarVisible && !registrado) break;
    }

    await expect(this.transaccionFinalizada).toBeVisible({ timeout: 90_000 });
  }

  /**
   * Modal "Registro de pago en efectivo" (FE 1.13.0), tras "Procesar":
   *   #paymentAmount (Pagar, disabled) · #receivedAmount (Recibido *) ·
   *   #changeAmount (Cambio, disabled) · #newBanknoteValue / #newBanknoteSerial
   *   (registro opcional de billetes de $50/$100) · [id="button_actions.accept"].
   * Se registra Recibido = Pagar (cambio $0). La UI no exige registrar billetes
   * para habilitar Aceptar (verificado con $14.99 y $1,500).
   * `#receivedAmount` es p-inputnumber: hay que teclear, `fill` no sincroniza el model.
   */
  private async registrarEfectivoRecibidoSiAplica(): Promise<boolean> {
    const titulo = this.page.locator('text=Registro de pago en efectivo');
    const visible = await visibleEn(titulo, 5_000);
    if (!visible) return false;

    const pagar = montoDe(await this.pagarMontoInput.inputValue().catch(() => '0'));
    console.log(`[pagarEnEfectivo] "Registro de pago en efectivo" → Recibido=$${pagar}`);
    await this.recibidoInput.evaluate((el: HTMLInputElement) => {
      el.focus();
      el.select();
    });
    await this.recibidoInput.pressSequentially(pagar.toFixed(2));
    await this.recibidoInput.press('Tab');
    await this.page.waitForTimeout(800);
    await clickCustom(this.aceptarRegistroEfectivoBtn);
    await titulo.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => undefined);
    await this.page.waitForTimeout(1_500);
    return true;
  }

  async seleccionarCreditoPycca(): Promise<CreditoPyccaForm> {
    await clickJs(this.page.locator('label[for=check5]')).catch(() => this.creditoPycca.first().click());
    await this.page.waitForTimeout(2_000);
    return this.credito;
  }
}
