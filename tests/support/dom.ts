import { Locator, Page } from '@playwright/test';

/* ============================================================================
 * DOM — utilidades de interacción genéricas (sirven en más de una pantalla).
 *
 * Separadas de `fixtures/dataset.ts` (que solo tiene datos) el 2026-11-27.
 * Lo que es propio de UNA pantalla va en su Page, no aquí.
 * ==========================================================================*/

/**
 * Click en el <button> real de un wrapper `lib-button` / `p-button`: el
 * ngClick de Angular vive en el <button> interno, así que un
 * `evaluate(el => el.click())` sobre el custom element no dispara el handler
 * en PrimeNG v18. Si el locator ya apunta a un <button>, lo clickea directo.
 *
 * Va por JS y no por mouse porque `DashboardPage.goto()` pone
 * `pointer-events: none` en las máscaras de diálogo (y eso se hereda a los
 * botones de adentro), de modo que un click de mouse no llega. El fallback a
 * `click({ force: true })` cubre el caso en que el evaluate falle y también
 * el de un elemento sin <button> propio ni interno: antes ese caso no hacía
 * nada y no avisaba (`btn?.click()` sin botón no lanza), y el fallback nunca corría.
 */
export async function clickCustom(locator: Locator): Promise<void> {
  const clickeado = await locator
    .evaluate((el: HTMLElement) => {
      const btn = el.tagName === 'BUTTON' ? el : (el.querySelector('button') as HTMLElement | null);
      btn?.click();
      return !!btn;
    })
    .catch(() => false);
  if (!clickeado) await locator.click({ force: true });
}

/**
 * Click por JS sobre el elemento EXACTO del locator (`el.click()`), sin bajar a
 * un <button> interno. Para radios, labels y hosts cuyo handler está en el
 * propio elemento, o cuando una máscara residual intercepta el click de mouse.
 * Para wrappers `lib-button`/`p-button` usar `clickCustom`.
 */
export async function clickJs(locator: Locator): Promise<void> {
  await locator.evaluate((el: HTMLElement) => el.click());
}

/**
 * true si el locator se vuelve visible antes de `timeout` ms; false si no.
 * Reemplaza el idioma `waitFor({ state: 'visible' }).then(() => true).catch(() => false)`.
 * Ojo: como todo `.catch`, un selector mal escrito también da false.
 */
export async function visibleEn(locator: Locator, timeout: number): Promise<boolean> {
  return locator
    .waitFor({ state: 'visible', timeout })
    .then(() => true)
    .catch(() => false);
}

/**
 * Pone `pointer-events: none` en máscaras de diálogo, el wrapper de pagos
 * huérfanos y el loader, para que no intercepten clicks a lo que está debajo.
 */
export async function neutralizarOverlays(page: Page): Promise<void> {
  await page.evaluate(() => {
    document
      .querySelectorAll<HTMLElement>(
        '.p-dialog-mask, .p-overlay-mask, lib-pending-orphan-payments, #loader-custom-overlay',
      )
      .forEach((el) => (el.style.pointerEvents = 'none'));
  });
}

/**
 * Elemento que muestra `texto` en cualquier parte de la pantalla (selector
 * `text=` de Playwright). Sirve en varias pantallas (carrito, cobro, entrega):
 * por eso vive aquí y no en una Page. Lo usan los specs para afirmar que un
 * SKU o una cédula están (o no) en pantalla sin declarar selectores propios.
 */
export function porTexto(page: Page, texto: string): Locator {
  return page.locator(`text=${texto}`);
}

/** Cierra diálogos de hardware ausente (impresora / cajón) y confirmaciones. */
export async function cerrarDialogos(page: Page, veces = 3): Promise<void> {
  for (let i = 0; i < veces; i++) {
    const aceptar = page.locator('p-dialog button:has-text("Aceptar")').first();
    if (await aceptar.isVisible().catch(() => false)) {
      await aceptar.click().catch(() => undefined);
      await page.waitForTimeout(1_500);
    }
  }
}

/** Mock de impresión: evita el error "Impresora no encontrada". Va ANTES de navegar. */
export async function mockImpresion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.print = () => console.log('[MOCK_PRINT] Impresión interceptada con éxito');
  });
}

/**
 * Captura de pantalla completa en la carpeta de la corrida actual:
 * `evidencias/corridas/<fecha_hora>/<nombre>.png` (la fija playwright.config.ts).
 */
export async function evidencia(page: Page, nombre: string): Promise<void> {
  const carpeta = process.env.E2E_CORRIDA_DIR ?? './evidencias';
  await page.screenshot({ path: `${carpeta}/${nombre}.png`, fullPage: true });
}
