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

  // Form read-only con datos de contexto (lugar, cajero y código también tienen
  // id `mf_posop_box_delivery_*`; se quitaron por no usarse, ver git log).
  readonly inputCaja = this.page.locator('#mf_posop_box_delivery_box');
  readonly inputFecha = this.page.locator('#mf_posop_box_delivery_date');

  // El <button> vive dentro de <lib-button><p-button id="...">: se clickea con
  // clickCustom. Antes era `button:has-text("Procesar")` (nivel 6, texto).
  private readonly procesarBtn = this.page.locator('#mf_posop_box_delivery_button_accept');
  /**
   * Confirmación de éxito: el "Aceptar" del modal "La caja X fue entregada con
   * éxito". El host `#mf_posop_box_delivery_success_modal` queda vacío y oculto
   * aunque el modal se vea (su contenido se dibuja en otro nodo), así que
   * esperar ese id daba "sin modal de éxito" con la entrega hecha. El botón
   * conserva su id y SÍ es visible: corrida 2026-12-21_10-06-49, CENTRO 004-112,
   * "[Dashboard] diálogos visibles: … #mf_posop_box_delivery_success_modal_button_accept".
   */
  readonly exitoModal = this.page.locator('#mf_posop_box_delivery_success_modal_button_accept');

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
   */
  async procesarYAutorizar(): Promise<boolean> {
    await clickCustom(this.procesarBtn);
    const auth = new SupervisorAuthDialog(this.page);
    await auth.autorizar();
    return visibleEn(this.exitoModal, 30_000);
  }
}
