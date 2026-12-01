import { Page } from '@playwright/test';
import { montoDe, numeroDeCuotas } from '../../fixtures/dataset';
import { clickCustom, clickJs, visibleEn } from '../../support/dom';

/**
 * Formulario Crédito PYCCA (sub-componente de PaymentPage), FE 1.13.0.
 *
 * Los ids no cambiaron, pero:
 *  - Los `p-select` (tarjeta, financiamiento) tienen `appendTo="body"` y el
 *    layout del panel derecho intercepta el click de mouse: se abren con foco
 *    en su `[role=combobox]` + Enter, y la opción se elige con click DOM.
 *  - El financiamiento se habilita recién cuando "Valor a pagar" pierde el foco
 *    (Tab) → `POST /api/payment/v1/installments-plan`.
 *  - Opciones de financiamiento: "N CUOTAS-PAGA EN ENERO $X" y
 *    "DIF. CON INTERESES - (N CUOTAS) $X" (48 opciones para $749).
 *  - "Agregar" abre "Actualización de datos clientes club Pycca" (se cancela
 *    para no modificar datos reales del cliente; el pago se registra igual) y
 *    luego "Captaciones de seguros" (Cerrar).
 * Una tarjeta bloqueada se marca con `p-disabled` / `aria-disabled`.
 */
export class CreditoPyccaForm {
  constructor(private readonly page: Page) {}

  readonly cedulaInput = this.page.locator(
    '#mf_pay_pycca_direct_credit_form_identification_number_input',
  );
  readonly tarjetaSelect = '#mf_pay_pycca_direct_credit_form_credit_select';
  readonly disponibleInput = this.page.locator(
    '#mf_pay_pycca_direct_credit_form_credit_available_input',
  );
  readonly valorAPagarInput = this.page.locator(
    '#mf_pay_pycca_direct_credit_form_value_to_pay_input',
  );
  readonly financiamientoSelect = '#mf_pay_pycca_direct_credit_form_financing_select';
  readonly financiamientoLocator = this.page.locator(
    '#mf_pay_pycca_direct_credit_form_financing_select',
  );
  readonly cuotaInput = this.page.locator('#mf_pay_pycca_direct_credit_form_fee_value_input');
  readonly agregarBtn = this.page.locator('#mf_pay_pycca_direct_credit_form_add_button');
  readonly opcionTarjeta = this.page.locator('[role=option]');
  readonly pagoRegistradoRow = this.page
    .locator('#mf_pay_recorded_payments_table_row_0_actions')
    .locator('..');
  /** Monto del primer pago registrado (la fila completa incluye el nº de tarjeta). */
  readonly pagoRegistradoMonto = this.page.locator('#mf_pay_recorded_payments_table_row_0_amount');

  async setCedula(cedula: string): Promise<void> {
    await this.cedulaInput.fill(cedula);
    await this.cedulaInput.press('Tab');
    await this.page.waitForTimeout(2_500);
  }

  /** Abre un p-select con teclado (el click de mouse lo intercepta el layout). */
  private async abrirSelect(selector: string): Promise<void> {
    await this.page.locator(`${selector} [role=combobox]`).focus();
    await this.page.keyboard.press('Enter');
    await this.page.waitForTimeout(1_500);
  }

  private async opcionesVisibles(): Promise<string[]> {
    return this.page.$$eval('[role=option]', (els) =>
      (els as HTMLElement[]).map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()),
    );
  }

  private async clickOpcion(indice: number): Promise<void> {
    await clickJs(this.opcionTarjeta.nth(indice));
    await this.page.waitForTimeout(2_500);
  }

  async abrirTarjetaDropdown(): Promise<void> {
    await this.abrirSelect(this.tarjetaSelect);
  }

  /** Cierra el overlay abierto sin seleccionar. */
  async cerrarOverlay(): Promise<void> {
    await this.page.keyboard.press('Escape');
    await this.page.waitForTimeout(600);
  }

  async seleccionarTarjeta(posicion = 1): Promise<void> {
    if (!(await this.opcionTarjeta.first().isVisible().catch(() => false))) {
      await this.abrirTarjetaDropdown();
    }
    await this.clickOpcion(posicion - 1);
  }

  /** True si la primera tarjeta del dropdown abierto está bloqueada. */
  async primeraTarjetaBloqueada(): Promise<{ hayTarjeta: boolean; bloqueada: boolean }> {
    const opcion = this.opcionTarjeta.first();
    const hayTarjeta = await opcion.isVisible().catch(() => false);
    const bloqueada = hayTarjeta
      ? await opcion
          .evaluate(
            (el) => el.classList.contains('p-disabled') || el.getAttribute('aria-disabled') === 'true',
          )
          .catch(() => true)
      : true;
    return { hayTarjeta, bloqueada };
  }

  private async financiamientoDeshabilitado(): Promise<boolean> {
    return this.financiamientoLocator
      .evaluate((el) => el.classList.contains('p-disabled'))
      .catch(() => true);
  }

  /**
   * Ajusta "Valor a pagar" al cupo si hace falta y confirma con Tab: es el blur
   * de ese campo lo que pide el plan de cuotas y habilita el financiamiento.
   */
  private async habilitarFinancing(): Promise<void> {
    const disponible = montoDe(await this.disponibleInput.inputValue().catch(() => ''));
    const valor = montoDe(await this.valorAPagarInput.inputValue().catch(() => ''));
    console.log(`[CreditoPycca] disponible=${disponible} valorAPagar=${valor}`);

    await this.valorAPagarInput.focus();
    if (disponible > 0 && valor > disponible) {
      console.log(`[CreditoPycca] ajustando valorAPagar a ${disponible.toFixed(2)}`);
      await this.valorAPagarInput.evaluate((el: HTMLInputElement) => el.select());
      // p-inputnumber: hay que teclear, `fill` no sincroniza el model.
      await this.valorAPagarInput.pressSequentially(disponible.toFixed(2));
    }
    const plan = this.page
      .waitForResponse((r) => /\/payment\/v1\/installments-plan/.test(r.url()), { timeout: 15_000 })
      .catch(() => null);
    await this.page.keyboard.press('Tab');
    await plan;
    await this.page.waitForTimeout(1_500);
  }

  /**
   * Elige un plan "DIF. CON INTERESES - (N CUOTAS)" con N = `cuotas` si existe;
   * si no, el primer plan con más de 1 cuota.
   */
  async seleccionarFinanciamiento(cuotas = 3): Promise<void> {
    await this.habilitarFinancing();
    if (await this.financiamientoDeshabilitado()) {
      throw new Error(
        'El select de financiamiento no se habilitó (sigue p-disabled). Causa típica: ' +
          'la cédula no tiene cupo real (D-03) o installments-plan no respondió.',
      );
    }
    await this.abrirSelect(this.financiamientoSelect);
    const opciones = await this.opcionesVisibles();
    let idx = opciones.findIndex((o) => numeroDeCuotas(o) === cuotas);
    if (idx < 0) idx = opciones.findIndex((o) => numeroDeCuotas(o) > 1);
    if (idx < 0) idx = 0;
    console.log(
      `[CreditoPycca.seleccionarFinanciamiento] ${opciones.length} opciones → "${opciones[idx] ?? '?'}"`,
    );
    await this.clickOpcion(idx);
  }

  /** Cierra un modal por título con el botón indicado (click real; JS si algo lo tapa). */
  private async cerrarModalSiAplica(titulo: RegExp, boton: RegExp, timeout: number): Promise<boolean> {
    // Por rol + texto: en FE pbd-9-sync-develop estos modales ya no usan .p-dialog
    // (host con id dinámico modal_dialog_id_*), visto el 2026-10-26.
    const modal = this.page.getByRole('dialog').filter({ hasText: titulo }).first();
    if (!(await visibleEn(modal, timeout))) return false;
    const btn = modal.getByRole('button', { name: boton }).first();
    await btn.click({ timeout: 5_000 }).catch(() => clickJs(btn));
    await modal.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => undefined);
    await this.page.waitForTimeout(1_000);
    return true;
  }

  async agregar(): Promise<void> {
    console.log('[CreditoPycca.agregar] click Agregar');
    await clickCustom(this.agregarBtn);
    // No se completan datos reales del cliente: Cancelar registra el pago igual.
    if (await this.cerrarModalSiAplica(/Actualizaci[oó]n de datos clientes/, /Cancelar/, 15_000)) {
      console.log('[CreditoPycca.agregar] "Actualización de datos clientes club Pycca" → Cancelar');
    }
    if (await this.cerrarModalSiAplica(/Captaciones de seguros/, /Cerrar/, 5_000)) {
      console.log('[CreditoPycca.agregar] "Captaciones de seguros" → Cerrar');
    }
    const filaOk = await this.pagoRegistradoRow
      .waitFor({ state: 'attached', timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    console.log(`[CreditoPycca.agregar] fila pago registrado ${filaOk ? 'visible ✅' : 'NO apareció'}`);
  }
}
