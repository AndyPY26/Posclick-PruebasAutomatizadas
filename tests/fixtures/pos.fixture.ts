import { test as base, Page } from '@playwright/test';
import { LoginPage } from '../pages/LoginPage';
import { DashboardPage } from '../pages/DashboardPage';
import { InvoicePage } from '../pages/InvoicePage';
import { mockImpresion } from '../support/dom';

/**
 * Fixtures de Playwright para la suite POSCLICK.
 *
 * - `pos` → fixture compuesto para los flujos de negocio: hace
 *   mock de impresión + login SSO + liberar entregas de caja pendientes +
 *   abrir Facturación, y entrega las Pages ya listas.
 *
 * Uso típico:
 *
 *   import { test, expect } from '../fixtures/pos.fixture';
 *
 *   test('Caso X', async ({ pos }) => {
 *     const { invoice, page } = pos;
 *     await invoice.cargarCarrito(...);
 *   });
 */
export type PosContext = {
  page: Page;
  dashboard: DashboardPage;
  invoice: InvoicePage;
};

type Fixtures = {
  pos: PosContext;
};

export const test = base.extend<Fixtures>({
  pos: async ({ page }, use) => {
    await mockImpresion(page);
    const login = new LoginPage(page);
    await login.loginSSO();
    const dashboard = new DashboardPage(page);
    // Sin apertura de caja, Facturación responde "Acceso denegado". La
    // comprobación ya entra a Facturación: se queda ahí, sin volver al dashboard.
    const invoice = await dashboard.abrirFacturacionConCajaAbierta();
    await use({ page, dashboard, invoice });
  },
});

export { expect } from '@playwright/test';
