import { Page, expect } from '@playwright/test';
import { visibleEn } from '../support/dom';
import { CREDENCIALES } from '../fixtures/dataset';

/**
 * Modal "Autorización de Administrador".
 *
 * Detalles descubiertos en reconocimiento:
 *  - El input visible es `readonly`; hay que escribir en el input REAL oculto.
 *  - La trama necesita el prefijo `%` y un salto de línea final, más Enter.
 *    Sin el `%` la app responde "Formulario incompleto: cardNumber, frameData".
 */
export class SupervisorAuthDialog {
  constructor(private readonly page: Page) {}

  readonly modal = this.page.locator('text=Autorización de Administrador');
  private readonly inputTarjeta = this.page.locator('#admin_authorization_card_scan_input');
  private readonly inputClave = this.page.locator('#admin_authorization_pass_input');
  readonly confirmar = this.page.locator('button:has-text("Confirmar")');
  /** Errores que la app muestra si rechaza la trama o la clave (Caso 4: deben NO aparecer). */
  readonly errorLecturaInvalida = this.page.locator('text=Lectura de tarjeta inválida');
  readonly errorFormularioIncompleto = this.page.locator('text=Formulario incompleto');

  async esperarVisible(timeout = 20_000): Promise<void> {
    await expect(this.modal).toBeVisible({ timeout });
  }

  /** Inyecta trama + clave y confirma. */
  async autorizar(): Promise<void> {
    await this.inputTarjeta.waitFor({ state: 'attached', timeout: 25_000 });
    await this.inputTarjeta.fill(`${CREDENCIALES.supervisor.trama}\n`);
    await this.inputTarjeta.press('Enter');
    await this.page.waitForTimeout(1_000);
    await this.inputClave.fill(CREDENCIALES.supervisor.clave);
    await this.page.waitForTimeout(300);
    // Si un lib-custom-modal (ej. "Entregas de caja pendientes") quedó encima,
    // ciérralo primero: su único botón de acción reinyecta la vista y lo cierra.
    const avisoBtn = this.page.locator('lib-custom-modal button').first();
    if (await avisoBtn.isVisible().catch(() => false)) {
      await avisoBtn.click().catch(() => undefined);
      await this.page.waitForTimeout(1_000);
    }
    // En el ajuste de inventario (FE 1.12.0-rc.12, 2026-11-13) el POS autoriza
    // al leer la trama y cierra el modal solo, sin pasar por "Confirmar".
    // Verificado en trace: a los ~4 s de inyectar la clave el modal ya no está
    // y la venta avanza a /pay. Solo se confirma si el modal sigue abierto.
    const sigueAbierto = await visibleEn(this.confirmar.first(), 5_000);
    if (!sigueAbierto) return;
    // force: fallback por si la overlay de PrimeNG aún intercepta pointer events.
    await this.confirmar.first().click({ force: true });
    // Antes 3 s fijos. Trace 2026-12-21_11-34-57 (004-112, 3 autorizaciones):
    // POST authorization/v1/request-authorization responde a <0.1 s del click y
    // lo que sigue (check-inventory, reprint, confirm-auth-token) termina antes
    // de 0.9 s. Se espera que el modal se cierre, con el mismo tope de 3 s; cada
    // llamador espera después su propia condición (URL de /delivery, modal de
    // éxito, aviso de reimpresión), así que no depende de este margen.
    await this.modal.waitFor({ state: 'hidden', timeout: 3_000 }).catch(() => undefined);
  }
}
