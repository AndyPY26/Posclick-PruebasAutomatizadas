import { Page, Locator, Response } from '@playwright/test';
import { clickCustom, evidencia, neutralizarOverlays } from '../support/dom';

import { InvoicePage } from './InvoicePage';
import { BoxDeliveryPage } from './BoxDeliveryPage';
import { BoxOpeningPage } from './BoxOpeningPage';
import { PrintHistoryPage } from './PrintHistoryPage';
import { PaymentPage } from './PaymentPage';

/**
 * Dashboard / landing (/).
 *
 * Las tarjetas se ubican por su TÍTULO visible, no por su posición.
 *
 * Criterio (verificado contra el DOM real del POS el 2026-10-29, FE con 15
 * módulos): ninguna tarjeta tiene un id propio — los 15 botones "IR" comparten
 * `id="button_button.go"` y el `pn_id_NN` del panel lo autogenera PrimeNG en
 * cada render. El único anclaje estable es el encabezado de la tarjeta, así
 * que se filtra el `<p-panel class="custom-panel-dashboard">` por su título
 * exacto y se toma el "IR" de adentro. Esto reemplaza al antiguo
 * `.nth(0/3/4/8)`, que se rompía si el POS reordenaba o habilitaba módulos.
 */
export class DashboardPage {
  constructor(private readonly page: Page) {}

  /** Botón "IR" de la tarjeta cuyo título visible es exactamente `titulo`. */
  private tarjetaIr(titulo: string): Locator {
    return this.page
      .locator('p-panel.custom-panel-dashboard')
      .filter({ has: this.page.getByText(titulo, { exact: true }) })
      .locator('button:has-text("IR")');
  }

  private readonly irFacturacion = this.tarjetaIr('Facturación');
  private readonly irEntregaCaja = this.tarjetaIr('Entrega de Caja');
  private readonly irHistorialImpresion = this.tarjetaIr('Historial de impresión');
  private readonly irAperturaCaja = this.tarjetaIr('Apertura de Caja');

  /** Entrega pendiente ya procesada en esta corrida: evita un bucle de entregas. */
  private entregaProcesada = false;

  async goto(): Promise<void> {
    // Sin espera fija tras networkidle (antes 3 s): en 4 goto medidos (trace
    // 2026-12-14_11-55-52, 004-126) todas las llamadas del dashboard terminan
    // antes de que networkidle resuelva (~2.5 s) y en esos 3 s no hubo ninguna
    // llamada a la API. La tarjeta se espera por su condición real.
    await this.page.goto('/', { waitUntil: 'networkidle' });
    await this.irFacturacion.waitFor({ state: 'visible', timeout: 30_000 });
    // Modales accesorios (p.ej. lib-pending-orphan-payments) pueden quedar
    // sobre el dashboard y interceptar los clicks a las tarjetas IR.
    await neutralizarOverlays(this.page);
  }

  async irAFacturacion(): Promise<InvoicePage> {
    await clickCustom(this.irFacturacion);
    const invoice = new InvoicePage(this.page);
    await invoice.esperarCargada();
    return invoice;
  }

  async irAEntregaCaja(): Promise<BoxDeliveryPage> {
    await clickCustom(this.irEntregaCaja);
    const box = new BoxDeliveryPage(this.page);
    await box.esperarCargada();
    return box;
  }

  async irAHistorialImpresion(): Promise<PrintHistoryPage> {
    await clickCustom(this.irHistorialImpresion);
    const hist = new PrintHistoryPage(this.page);
    await hist.esperarCargada();
    return hist;
  }

  /**
   * Click DOM en el primer <button> visible cuyo texto matchee. Necesario porque
   * `goto()` pone pointer-events:none en las máscaras de dialog (y eso se hereda
   * a los botones del modal), así que un click de mouse no llega.
   */
  private async clickPorTexto(patron: RegExp): Promise<boolean> {
    return this.page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      const btn = Array.from(document.querySelectorAll('button')).find(
        (b) => re.test((b.textContent || '').trim()) && b.getBoundingClientRect().width > 0,
      );
      btn?.click();
      return !!btn;
    }, patron.source);
  }

  /**
   * Resuelve los modales que bloquean Facturación/Apertura y que deja una
   * corrida abortada:
   *  - "Entregas de caja pendientes" → procesar la entrega con auth supervisor.
   *  - "Factura en curso" → ir al carrito y vaciarlo.
   */
  private async resolverBloqueos(): Promise<void> {
    await this.page.waitForTimeout(1_500);

    if (await this.clickPorTexto(/Ir a entrega de caja/)) {
      console.log('[Dashboard] modal "Entregas de caja pendientes" → procesando entrega');
      const box = new BoxDeliveryPage(this.page);
      await box.esperarCargada();
      if (!(await box.procesarYAutorizar())) {
        console.log('[Dashboard] la entrega del modal no confirmó éxito; se reintentará por el rechazo de /open');
      } else {
        this.entregaProcesada = true;
      }
      await this.goto();
    }

    if (await this.clickPorTexto(/Ir a Facturaci[oó]n/)) {
      console.log('[Dashboard] modal "Factura en curso" → vaciando carrito abandonado');
      await this.page.waitForURL(/pos-ui\/(invoice|pay)/, { timeout: 30_000 });
      await this.page.waitForTimeout(3_000);
      if (this.page.url().includes('/pos-ui/pay')) {
        // Volver de /pay al carrito con "Regresar" del summary panel.
        await new PaymentPage(this.page).regresarAlCarrito(30_000);
        await this.page.waitForTimeout(2_000);
      }
      await new InvoicePage(this.page).vaciar();
      await this.goto();
    }
  }

  /**
   * PRECONDICIÓN: deja la caja abierta y lista para facturar.
   *
   * Flujo:
   *  1. Si Facturación ya navega a `/pos-ui/invoice`, no hace nada.
   *  2. Si no, va a Apertura de Caja y clickea "Aperturar caja"
   *     (POST /pos/v1/open → 204).
   *  3. Reintenta hasta 5 veces porque la caja puede quedar en
   *     estados intermedios (Angular guard tarda en refrescar).
   *
   * Deja el POS en el dashboard (lo usa globalSetup). Para entrar a facturar,
   * `abrirFacturacionConCajaAbierta()` evita la vuelta al dashboard.
   */
  async asegurarCajaAbierta(): Promise<void> {
    await this.entrarAFacturacionAbriendoCaja();
    await this.goto();
  }

  /**
   * Igual que `asegurarCajaAbierta()`, pero se queda en /pos-ui/invoice: la
   * comprobación de caja abierta YA entra a Facturación, así que volver al
   * dashboard y entrar de nuevo con `irAFacturacion()` solo costaba tiempo
   * (goto con networkidle + 3 s + otro click). Lo usa el fixture `pos`.
   */
  async abrirFacturacionConCajaAbierta(): Promise<InvoicePage> {
    await this.entrarAFacturacionAbriendoCaja();
    const invoice = new InvoicePage(this.page);
    await invoice.esperarCargada();
    return invoice;
  }

  /** Bucle de apertura: termina con el POS en /pos-ui/invoice o lanza. */
  private async entrarAFacturacionAbriendoCaja(): Promise<void> {
    for (let intento = 0; intento < 5; intento++) {
      await this.goto();
      await this.resolverBloqueos();
      await clickCustom(this.irFacturacion);
      // Antes 5 s fijos. Con la caja abierta, Facturación carga a ~0.3 s del
      // click (trace 2026-12-14_11-55-52: GET sales/v1/suspended-transaction a
      // +0.33 s). Con la caja cerrada no navega: se agotan los mismos 5 s de antes.
      // El guard de Angular corre antes de cambiar la URL, así que /invoice ya es
      // la ruta activada (y abrirFacturacionConCajaAbierta espera la carga).
      await this.page.waitForURL(/\/pos-ui\/invoice/, { timeout: 5_000 }).catch(() => undefined);
      if (this.page.url().includes('/pos-ui/invoice')) return;
      console.log(
        `[Dashboard] intento ${intento + 1}: Facturación no abrió (url=${this.page.url()}) → Apertura de Caja`,
      );

      await this.goto();
      await clickCustom(this.irAperturaCaja);
      // El modal "Factura en curso" aparece al intentar entrar a otro módulo.
      await this.resolverBloqueos();
      if (!this.page.url().includes('box-opening')) {
        await clickCustom(this.irAperturaCaja);
      }
      const apertura = new BoxOpeningPage(this.page);
      await apertura.esperarCargada();
      await apertura.aperturarCaja();
      if (apertura.ultimoRechazo && /no ha sido entregada/i.test(apertura.ultimoRechazo)) {
        if (this.entregaProcesada) {
          throw new Error(
            `El POS siguió rechazando la apertura tras procesar la entrega: "${apertura.ultimoRechazo}". ` +
              'Revisa el módulo Entrega de Caja manualmente antes de volver a correr.',
          );
        }
        this.entregaProcesada = true;
        await this.procesarEntregaPendiente();
        continue;
      }
    }
    throw new Error(
      'Caja no quedó abierta tras 5 intentos de Apertura. ' +
        'Verifica manualmente el estado del POS.',
    );
  }

  /**
   * Procesa la entrega de caja pendiente que bloquea la apertura.
   *
   * El rechazo de `POST /pos/v1/open` es la ÚNICA señal disponible: verificado con
   * MCP el 2026-11-12 (FE 1.12.0-rc.11, CENTRO 004-112), /box-opening NO muestra el
   * modal "Entregas de caja pendientes" — un MutationObserver lo esperó 33,6 s y
   * nunca apareció. El modal sí se sigue atendiendo en resolverBloqueos() por si un
   * FE anterior lo renderiza.
   *
   * Se mantiene la guarda original: sin fecha en el formulario no se procesa a ciegas.
   * Desde el 2026-11-12 `GET /pos/v1/daily-deposit-status` responde 200 y la llena.
   */
  private async procesarEntregaPendiente(): Promise<void> {
    console.log('[Dashboard] apertura rechazada por entrega pendiente → Entrega de Caja');
    await this.goto();
    // La Fecha la llena GET daily-deposit-status: esperar esa respuesta, no leer el campo al vuelo.
    const estado = this.page
      .waitForResponse((r) => r.url().includes('/pos/v1/daily-deposit-status'), { timeout: 30_000 })
      .catch(() => null);
    const box = await this.irAEntregaCaja();
    const resp = await estado;
    const fecha = resp?.ok() ? await box.esperarFechaEntrega() : null;
    if (!fecha) {
      throw new Error(
        `Entrega de Caja quedó sin fecha (GET /pos/v1/daily-deposit-status → ${resp?.status() ?? 'sin respuesta en 30 s'}). ` +
          'No se procesa a ciegas: revisa el módulo manualmente.',
      );
    }
    console.log(`[Dashboard] procesando entrega de caja del ${fecha}`);
    // Diagnóstico (2026-12-16, 082-101): la entrega del 15-dic se procesó en backend
    // pero no se vio el modal de éxito. Se registra la respuesta de POST daily-deposit
    // para saber qué contestó el backend si el modal no aparece.
    const deposito = this.page
      .waitForResponse(
        (r) => r.url().includes('/pos/v1/daily-deposit') && r.request().method() === 'POST',
        { timeout: 60_000 },
      )
      .catch(() => null);
    if (!(await box.procesarYAutorizar())) {
      await this.diagnosticarEntregaSinExito(await deposito);
      throw new Error(
        `La entrega de caja del ${fecha} no confirmó éxito (sin modal de éxito). ` +
          'Revisa el módulo Entrega de Caja manualmente antes de volver a correr.',
      );
    }
    console.log('[Dashboard] entrega de caja procesada');
    await this.goto();
  }

  /**
   * Evidencia cuando la entrega de caja no mostró el modal de éxito: captura de
   * pantalla, respuesta de POST daily-deposit y diálogos visibles (id + texto).
   * Solo registra; no cambia el resultado (el llamador sigue lanzando el error).
   */
  private async diagnosticarEntregaSinExito(deposito: Response | null): Promise<void> {
    await evidencia(this.page, 'setup-entrega-caja-sin-exito').catch(() => undefined);
    if (deposito) {
      const cuerpo = (await deposito.text().catch(() => '')).slice(0, 500);
      console.log(`[Dashboard] POST daily-deposit → ${deposito.status()} ${cuerpo}`);
    } else {
      console.log('[Dashboard] POST daily-deposit → sin respuesta en 60 s');
    }
    const dialogos = await this.page
      .locator('[role="dialog"], [role="alertdialog"], .p-toast-message, [id*="success_modal"]')
      .evaluateAll((els) =>
        els
          .filter((el) => el.getBoundingClientRect().width > 0)
          .map((el) => `#${el.id || '(sin id)'} "${(el as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 200)}"`),
      )
      .catch(() => [] as string[]);
    console.log(`[Dashboard] diálogos visibles: ${dialogos.length ? dialogos.join(' | ') : 'ninguno'}`);
    console.log(`[Dashboard] url tras procesar: ${this.page.url()}`);
  }

  /** Centro que muestra el encabezado del POS ("CENTRO 004-150" → "004-150"). */
  async leerCentro(): Promise<string | null> {
    const texto = await this.page
      .getByText(/CENTRO\s+\d{3}-\d{3}/)
      .first()
      .innerText({ timeout: 15_000 })
      .catch(() => '');
    return texto.match(/\d{3}-\d{3}/)?.[0] ?? null;
  }
}
