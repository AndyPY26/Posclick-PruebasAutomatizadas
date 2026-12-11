import { Page, expect } from '@playwright/test';
import { clickCustom, visibleEn } from '../support/dom';

import { SupervisorAuthDialog } from './SupervisorAuthDialog';

/**
 * Pantalla "Entrega de caja" (/pos-ui/box-delivery).
 *
 * Selectores verificados contra el DOM real (scrape 2026-10-13; botones y modal
 * reverificados con MCP el 2026-11-12, FE 1.12.0-rc.11, CENTRO 004-112, todos
 * con querySelectorAll().length === 1):
 *  - Form IDs con prefijo `mf_posop_box_delivery_*`
 *  - Procesar / Cancelar: `#mf_posop_box_delivery_button_{accept,cancel}`
 *  - Modal éxito: `#mf_posop_box_delivery_success_modal`
 */
export class BoxDeliveryPage {
  constructor(private readonly page: Page) {}

  // Form read-only con datos de contexto
  readonly inputLugar = this.page.locator('#mf_posop_box_delivery_place');
  readonly inputCaja = this.page.locator('#mf_posop_box_delivery_box');
  readonly inputFecha = this.page.locator('#mf_posop_box_delivery_date');
  readonly inputCajero = this.page.locator('#mf_posop_box_delivery_cashierName');
  readonly inputCodigoCajero = this.page.locator('#mf_posop_box_delivery_cashier_code');

  // El <button> vive dentro de <lib-button><p-button id="...">: se clickea con
  // clickCustom. Antes era `button:has-text("Procesar")` (nivel 6, texto).
  private readonly procesarBtn = this.page.locator('#mf_posop_box_delivery_button_accept');
  readonly exitoModal = this.page.locator('#mf_posop_box_delivery_success_modal');
  readonly exito = this.exitoModal; // alias retro-compat

  async esperarCargada(): Promise<void> {
    await this.page.waitForURL(/box-delivery/, { timeout: 30_000 });
    await this.inputCaja.waitFor({ state: 'attached', timeout: 20_000 });
  }

  /**
   * Fecha que `GET /pos/v1/daily-deposit-status` dejó en el formulario, o `null`
   * si quedó vacía. El campo está deshabilitado y lo llena el backend: sin fecha
   * no hay entrega procesable (`daily-deposit` → 400 "The Date field is required.").
   */
  async fechaEntrega(): Promise<string | null> {
    const valor = (await this.inputFecha.inputValue().catch(() => '')).trim();
    return valor.length > 0 ? valor : null;
  }

  /**
   * Espera (hasta 10 s) a que la Fecha tenga valor, después de que respondió
   * `GET /pos/v1/daily-deposit-status`. Leerla al vuelo daba `null` si la
   * respuesta todavía no había llenado el campo (diagnóstico 2026-12-11).
   * `null` vuelve a la guarda de `DashboardPage`, que sigue cortando la corrida.
   */
  async esperarFechaEntrega(): Promise<string | null> {
    try {
      await expect(this.inputFecha).not.toHaveValue('', { timeout: 10_000 });
    } catch {
      return null;
    }
    return this.fechaEntrega();
  }

  /**
   * Procesa la entrega; dispara autorización de supervisor.
   *
   * Devuelve `true` solo si el FE confirmó con el modal de éxito. Antes esperaba
   * 5 s fijos y devolvía siempre: un rechazo del backend pasaba por entrega hecha.
   * TODO: confirmar selector — `#mf_posop_box_delivery_success_modal` existe y es
   * único, pero no se vio volverse visible (el mapeo no ejerció "Procesar").
   */
  async procesarYAutorizar(): Promise<boolean> {
    await clickCustom(this.procesarBtn);
    const auth = new SupervisorAuthDialog(this.page);
    await auth.autorizar();
    return visibleEn(this.exitoModal, 30_000);
  }
}
