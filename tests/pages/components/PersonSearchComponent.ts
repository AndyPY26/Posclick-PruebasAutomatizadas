import { Page } from '@playwright/test';
import { clickCustom, visibleEn } from '../../support/dom';

/**
 * Componente reutilizable "búsqueda / asignación de persona".
 *
 * Se usa en dos lugares con IDs idénticos:
 *  - /pos-ui/invoice  → cliente de facturación.
 *  - /pos-ui/delivery → "Envío a" (persona de retiro).
 *
 * En /delivery conviven ambas instancias en el DOM (la de facturación oculta),
 * por eso todos los locators se filtran con `:visible`.
 */
export class PersonSearchComponent {
  constructor(private readonly page: Page) {}

  private readonly tipoDoc = this.page.locator('#mf_person_customer_search_document_type:visible').first();
  private readonly documento = this.page.locator('#mf_person_customer_search_document_number:visible').first();
  private readonly buscar = this.page.locator('#mf_person_customer_search_find_button:visible').first();
  // `add_button` (siempre visible) es "agregar cliente nuevo", NO limpiar.
  private readonly limpiar = this.page.locator('#mf_person_customer_search_clear_button:visible').first();

  /**
   * Última persona asignada con `asignar()` (null si no hubo o se olvidó). La usa
   * `InvoicePage` para reasignar el cliente cuando el POS lo borra al quedar el
   * carrito vacío (FE 1.14.0). Solo vive en memoria; nunca se loguea.
   */
  ultimaAsignacion: { doc: string; tipo: 'CC' | 'RUC' } | null = null;

  /** Olvida la última asignación (el carrito se vació a propósito). */
  olvidarAsignacion(): void {
    this.ultimaAsignacion = null;
  }

  /**
   * Asigna una persona. Si ya hay una asignada hay que limpiarla primero,
   * o el campo de búsqueda no existe.
   */
  async asignar(doc: string, tipo: 'CC' | 'RUC' = 'CC'): Promise<void> {
    this.ultimaAsignacion = { doc, tipo };
    if (await this.limpiar.isVisible().catch(() => false)) {
      await clickCustom(this.limpiar).catch(() => this.limpiar.click({ force: true }));
      await this.page.waitForTimeout(1_500);
    }
    if (tipo === 'RUC') {
      await this.tipoDoc.click();
      await this.page.locator('text=RUC').first().click({ force: true });
    }
    // FE 1.14.0 (2026-11-27): tras vaciar el carrito el campo conserva el último
    // documento y re-escribir el mismo valor no dispara la búsqueda → borrar antes.
    await this.documento.fill('');
    await this.documento.fill(doc);
    // Antes 2.5 s fijos, que se quedaban cortos: GET person/v1 tardó 2.9, 3.3,
    // 5.9 y 15.2 s en los traces 2026-12-11_11-44-43 y 2026-12-14_11-55-52, y la
    // ventana de 3 s de cerrarDescuentosClienteSiAplica podía cerrarse antes de
    // que llegara el cliente (y con él el modal de descuentos). Se espera la
    // respuesta; tope de 30 s (> 15.2 s, el peor visto) y si no llega se sigue
    // como antes. El documento va en la query: no se loguea la URL.
    const persona = this.page
      .waitForResponse(
        (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith('/api/person/v1'),
        { timeout: 30_000 },
      )
      .catch(() => null);
    await clickCustom(this.buscar).catch(() => this.documento.press('Enter'));
    if (!(await persona)) console.log('[PersonSearch] sin respuesta de person/v1 en 30 s');
    await this.cerrarDescuentosClienteSiAplica();
  }

  /**
   * FE 1.13.0: clientes con descuento permanente/colaborador abren el modal
   * informativo "Descuentos disponibles para el cliente" (solo botón Aceptar).
   * Si no se acepta, la asignación del cliente no se completa y bloquea
   * "Continuar" del carrito.
   */
  async cerrarDescuentosClienteSiAplica(): Promise<boolean> {
    const titulo = this.page.locator('text=Descuentos disponibles para el cliente');
    const visible = await visibleEn(titulo, 3_000);
    if (!visible) return false;
    console.log('[PersonSearch] modal "Descuentos disponibles para el cliente" → Aceptar');
    await this.page.evaluate(() => {
      const d = Array.from(document.querySelectorAll('.p-dialog')).find((x) =>
        /Descuentos disponibles para el cliente/.test(x.textContent || ''),
      );
      const btn = Array.from(d?.querySelectorAll('button') ?? []).find((b) =>
        /Aceptar/.test(b.textContent || ''),
      ) as HTMLButtonElement | undefined;
      btn?.click();
    });
    await titulo.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => undefined);
    await this.page.waitForTimeout(1_500);
    return true;
  }
}
