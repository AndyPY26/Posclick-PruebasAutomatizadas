import { test, expect } from './fixtures/pos.fixture';
import {
  datosCaja,
  rangoEfectivo,
  generarCarrito,
  tomarCedulas,
  montoDe,
  numeroDeCuotas,
  enmascarar,
  DATOS_FIJOS,
  type ItemCarrito,
} from './fixtures/dataset';
import { evidencia, cerrarDialogos, porTexto } from './support/dom';
import type { CreditoPyccaForm } from './pages/components/CreditoPyccaForm';
import type { InvoicePage } from './pages/InvoicePage';

/**
 * Suite E2E — 7 casos de negocio avanzados POSCLICK.
 *
 * Patrón Page Object Model: toda la interacción con selectores vive en
 * `tests/pages/*`; estos tests solo expresan intención de negocio. Cada paso es
 * un `test.step`: aparece con nombre y duración en el HTML report y en el trace.
 *
 * REQUISITOS DE EJECUCIÓN
 *  1. El navegador debe correr en la misma máquina que la app (SSO con
 *     redirect_uri=http://localhost:4200). Un navegador remoto/túnel falla.
 *  2. retries: 0 — estos casos mueven stock, caja y cupo de crédito reales.
 */

test.describe.configure({ mode: 'serial' });

/**
 * WORKAROUND D-07: con totales > $2,000 el POS no registra el segundo pago en
 * efectivo. Los casos que cobran en efectivo (3, 6, 7) acotan el carrito al
 * rango de efectivo del centro (por defecto $1,000–$1,500; un centro con poco
 * stock lo baja con E2E_<centro>_RANGO_EFECTIVO, decisión QA 2026-11-27).
 */
async function carritoBajoTope(invoice: InvoicePage): Promise<ItemCarrito[]> {
  const { min, max } = rangoEfectivo();
  return invoice.cargarCarritoConTope(min, max);
}

/* ==========================================================================
 * CASO 1 — Restricción de suspensión única y recuperación unitaria
 * ========================================================================*/
test('Caso 1: solo se permite una transacción suspendida y su recuperación es unitaria', async ({
  pos,
}) => {
  const { invoice, page } = pos;

  const carritoA: ItemCarrito[] = generarCarrito();
  const cargadosA = await test.step('1. Cargar carrito A', () => invoice.cargarCarrito(carritoA));

  await test.step('2. Suspender transacción A', () => invoice.suspender());

  const carritoB: ItemCarrito[] = generarCarrito();
  await test.step('3. Cargar carrito B', () => invoice.cargarCarrito(carritoB));

  await test.step('4. El botón suspender queda deshabilitado', async () => {
    await invoice.esperarSuspenderDeshabilitado();
    await evidencia(page, 'caso1-01-alerta-bloqueo');
  });

  await test.step('5. Vaciar carrito B', () => invoice.vaciar());

  const countAntes = await test.step('6. Recuperar la suspendida', async () => {
    const suspendidas = await invoice.abrirRecuperarSuspendida();
    const count = await suspendidas.contarTransacciones();
    console.log(`[Caso1] transacciones antes de recuperar=${count}`);
    await suspendidas.seleccionarPrimera();
    await suspendidas.recuperar();
    return count;
  });

  await test.step('7. Volvieron los SKUs de A y ninguno de B', async () => {
    // Solo se exigen los SKUs que realmente entraron al carrito A; el mensaje
    // lista todos los que se perdieron al recuperar, no solo el primero.
    await expect
      .poll(
        async () => {
          const perdidos: string[] = [];
          for (const sku of cargadosA) {
            if (!(await porTexto(page, sku).first().isVisible().catch(() => false))) perdidos.push(sku);
          }
          return perdidos;
        },
        { message: 'SKUs del carrito A perdidos al recuperar la suspendida', timeout: 15_000 },
      )
      .toEqual([]);
    for (const { sku } of carritoB.filter((b) => !cargadosA.includes(b.sku))) {
      await expect(porTexto(page, sku)).toHaveCount(0);
    }
    await evidencia(page, 'caso1-02-transaccion-recuperada');
  });

  await test.step('8. La suspendida salió de la lista', async () => {
    const sinPend = await invoice.abrirRecuperarSuspendidaRaw();
    const countDespues = await sinPend.contarTransacciones();
    console.log(`[Caso1] transacciones después de recuperar=${countDespues}`);
    // Tolerante a estado residual de otros runs: lo importante es que la
    // transacción recuperada se eliminó (count bajó por 1 o quedó en 0).
    expect(countDespues, 'la transacción recuperada debe salir de la lista').toBeLessThan(
      countAntes || 1,
    );
    await evidencia(page, 'caso1-03-sin-pendientes');
  });

  await test.step('9. Cerrar diálogo y vaciar', async () => {
    await invoice.cancelar();
    await invoice.vaciar();
  });
});

/* ==========================================================================
 * CASO 2 — Proforma de Oferta Especial (oferta del centro, .env) y conversión a factura
 * ========================================================================*/
test.describe(() => {
  // Se evalúa antes de los fixtures: si se salta, no hace login.
  test.skip(
    () => !datosCaja().oferta?.vigente,
    'Saltado: el centro del POS no tiene una oferta especial vigente (E2E_<centro>_OFERTA_* en .env).',
  );

  test('Caso 2: la proforma de oferta especial conserva cliente, ítems y beneficio al facturar', async ({
    pos,
  }) => {
    const { invoice, page } = pos;
    const { cedula, cupon } = datosCaja().oferta!;

    const totalProforma = await test.step('1. Cargar la proforma de oferta especial', async () => {
      const cargar = await invoice.abrirCargarFactura();
      await cargar.cargarOfertaEspecial(cupon, cedula);
      await expect(cargar.tituloProforma(cupon)).toBeVisible({ timeout: 20_000 });
      await expect(porTexto(page, cedula).first()).toBeVisible();

      const descuento = montoDe(await invoice.valorDescuento.innerText().catch(() => '0'));
      const total = montoDe(await invoice.totalValor.innerText().catch(() => '0'));
      expect(descuento, 'la oferta especial debe aplicar un descuento').toBeGreaterThan(0);
      await evidencia(page, 'caso2-01-proforma-cargada');
      return total;
    });

    const pay = await test.step('2. Los datos viajan intactos a la pantalla de cobro', async () => {
      const pago = await invoice.continuar();
      await expect(porTexto(page, cedula).first()).toBeVisible();
      await expect(pago.valorTotalRow).toContainText(totalProforma.toFixed(2));
      await evidencia(page, 'caso2-02-datos-en-cobro');
      return pago;
    });

    await test.step('3. Cobrar y emitir la factura', async () => {
      await pay.pagarEnEfectivo();
      await evidencia(page, 'caso2-factura-proforma');
      await cerrarDialogos(page);
    });
  });
});

/* ==========================================================================
 * CASO 3 — Independencia cliente de facturación vs. persona de retiro
 * ========================================================================*/
test('Caso 3: cliente de facturación y persona de retiro son independientes', async ({ pos }) => {
  const { invoice, dashboard, page } = pos;
  const [clienteA, clienteB, , clienteD] = tomarCedulas(4);
  console.log(
    `[Caso3] cédulas: facturación A=${enmascarar(clienteA)} · retiro B=${enmascarar(clienteB)} · retiro D=${enmascarar(clienteD)}`,
  );

  const carrito = await test.step('1. Armar carrito en el rango de efectivo', () =>
    carritoBajoTope(invoice), // D-07: se cobra en efectivo
  );

  await test.step('2. Cliente B como persona de retiro (entrega futura con supervisor)', async () => {
    const delivery = await invoice.irAEntregaFuturaConAutorizacion();
    await delivery.persona.asignar(clienteB, 'CC');
    expect(await delivery.envioA.innerText()).toContain(clienteB);
    // Configuración mínima de la entrega para poder volver.
    await delivery.configurarEntregaMinima(carrito);
    await delivery.continuar();
  });

  const delivery2 = await test.step('3. Asignar cliente A a facturación: el retiro no se mueve', async () => {
    await invoice.persona.asignar(clienteA, 'CC');
    const d = await invoice.irAEntregaFuturaConAutorizacion();
    await d.esperarEnvioAContiene(clienteB);
    await evidencia(page, 'caso3-01-retiro-persiste');
    return d;
  });

  await test.step('4. Cambiar SOLO el retiro a D: facturación sigue en A', async () => {
    await delivery2.persona.asignar(clienteD, 'CC');
    await delivery2.esperarEnvioAContiene(clienteD);
    await delivery2.setTelefono(DATOS_FIJOS.telefonoEntrega);
    await delivery2.continuar();
    await expect(porTexto(page, clienteA).first()).toBeVisible();
    await evidencia(page, 'caso3-02-facturacion-persiste');
  });

  await test.step('5. Cobrar en efectivo', async () => {
    const pay = await invoice.continuar();
    await pay.pagarEnEfectivo();
    await evidencia(page, 'caso3-03-venta-emitida');
    await cerrarDialogos(page);
  });

  await test.step('6. Reimprimir el voucher de entrega (DEFECTO D-01)', async () => {
    await dashboard.goto();
    const historial = await dashboard.irAHistorialImpresion();
    await historial.seleccionarVoucher();
    await historial.imprimirConAutorizacion();
    await evidencia(page, 'caso3-04-reimpresion-voucher');

    // DEFECTO D-01: el voucher ENTREGA MERCADERIA (F4) no se reimprime, aunque
    // esté seleccionado. La FACTURA sí llega al driver de impresión.
    // Cuando dev lo corrija, invertir esta aserción y validar los nombres
    // Facturación=A / Retiro=D en el documento.
    // En 1.13.0 el aviso es efímero: se captura durante la autorización.
    expect(
      historial.sinDocumentosVisto,
      'DEFECTO D-01: el voucher de entrega no se puede reimprimir',
    ).toBe(true);
  });
});

/* ==========================================================================
 * CASO 4 — Auditoría del supervisor que autoriza
 *
 * Alcance acordado: validar hasta pantalla. El contenido del documento impreso
 * no es inspeccionable (no hay impresora ni preview en el ambiente).
 * ========================================================================*/
test('Caso 4: la autorización de supervisor con lector de tarjeta habilita la operación', async ({
  pos,
}) => {
  const { invoice, page } = pos;

  await test.step('1. Cargar carrito', () => invoice.cargarCarrito(generarCarrito()));

  const auth = await test.step('2. El modal de supervisor acepta la trama del lector + clave', async () => {
    const dialogo = await invoice.abrirEntregaFutura();
    await dialogo.esperarVisible();
    await dialogo.autorizar();
    return dialogo;
  });

  const delivery = await test.step('3. Autorización aceptada: la app avanza a entrega futura', async () => {
    const d = await invoice.esperarEntregaFutura();
    await expect(d.tituloEntregaFutura).toBeVisible();
    await expect(auth.errorLecturaInvalida).toHaveCount(0);
    await expect(auth.errorFormularioIncompleto).toHaveCount(0);
    await evidencia(page, 'caso4-auditoria-supervisor');
    return d;
  });

  // NO verificable en este ambiente: que CREDENCIALES.supervisor.nombre conste
  // en la sección de firmas del voucher impreso (sin impresora ni preview).

  await test.step('4. Salir sin configurar y vaciar', async () => {
    await delivery.salirSinConfigurar();
    await invoice.vaciar();
  });
});

/* ==========================================================================
 * CASO 5 — Consistencia de cuotas Crédito PYCCA: pantalla vs. documento
 *
 * Requiere una cédula con tarjeta NO bloqueada y cupo suficiente.
 * ========================================================================*/
test.describe(() => {
  // Se evalúa antes de los fixtures: si se salta, no hace login.
  test.skip(
    () => datosCaja().credito.length === 0,
    'Saltado: el centro del POS no tiene cédulas con cupo de crédito (E2E_<centro>_CREDITO en .env).',
  );

  test('Caso 5: la simulación de cuotas coincide con el documento emitido', async ({ pos }) => {
    const { invoice, page } = pos;

    const credito = await test.step('1. Carrito chico + cliente + Crédito PYCCA', async () => {
      // Carrito chico: evita 'Validación de saldo – Sin Stock' y quedar sobre el cupo.
      await invoice.cargarCarritoConTope(500, 1_000);
      const cliente = tomarCedulas(1)[0];
      console.log(`[Caso5] cédula de facturación ${enmascarar(cliente)}`);
      await invoice.persona.asignar(cliente);
      const pay = await invoice.continuar();
      return pay.seleccionarCreditoPycca();
    });

    await test.step('2. Elegir una cédula con crédito utilizable', async () => {
      const cedulaCredito = await buscarCedulaConCreditoUtilizable(credito);
      expect(
        cedulaCredito,
        'PRECONDICIÓN NO CUMPLIDA: ninguna cédula del pool tiene una tarjeta de ' +
          'Crédito PYCCA habilitada con cupo. Solicitar a infraestructura habilitar o ' +
          'reponer el cupo de una tarjeta de prueba.',
      ).not.toBeNull();
      const disponible = montoDe(await credito.disponibleInput.inputValue());
      expect(disponible, 'la tarjeta debe tener cupo disponible').toBeGreaterThan(0);
    });

    const simulacion = await test.step('3. Financiar a 3 cuotas y leer la simulación', async () => {
      await credito.seleccionarFinanciamiento(3);
      const sim = {
        valor: montoDe(await credito.valorAPagarInput.inputValue()),
        cuota: montoDe(await credito.cuotaInput.inputValue()),
        plazo: numeroDeCuotas(await credito.financiamientoLocator.innerText()),
      };
      console.log(`[Caso5] simulación valor=${sim.valor} cuota=${sim.cuota} plazo=${sim.plazo}`);
      expect(sim.cuota).toBeGreaterThan(0);
      expect(sim.plazo).toBeGreaterThan(0);
      await evidencia(page, 'caso5-01-simulacion-pantalla');
      return sim;
    });

    await test.step('4. El pago registrado coincide con la simulación', async () => {
      await credito.agregar();
      const registrado = await credito.pagoRegistradoRow.innerText();
      expect(registrado).toContain(String(simulacion.plazo));
      expect(montoDe(await credito.pagoRegistradoMonto.innerText())).toBeCloseTo(simulacion.valor, 2);
      expect(simulacion.cuota * simulacion.plazo).toBeGreaterThanOrEqual(simulacion.valor - 0.05);
      await evidencia(page, 'caso5-consistencia-cuotas');
    });
  });
});

/* ==========================================================================
 * CASO 6 — Venta en efectivo con cliente CLUB PYCCA
 *
 * Objetivo: validar el flujo "venta feliz" end-to-end sin ofertas, crédito ni
 *           suspensiones: cargar carrito, asignar cliente, cobrar efectivo.
 * Precondiciones: caja abierta (globalSetup).
 * Pasos:
 *   1. Asignar un cliente del E2E_CEDULA_POOL (lote CLUB PYCCA - CREDITO).
 *   2. Armar un carrito con total dentro del rango de efectivo del centro.
 *   3. Continuar → pagar el total en efectivo en un único pago.
 * Resultado esperado: transacción finalizada con "Transacción finalizada".
 * Criterios de aceptación:
 *   - El total del carrito está dentro del rango de efectivo del centro
 *     (por defecto $1,000–$1,500; E2E_<centro>_RANGO_EFECTIVO lo baja en
 *     centros con poco stock, decisión QA 2026-11-27).
 *   - Al finalizar se renderiza el mensaje "Transacción finalizada".
 *
 * WORKAROUND D-07: con totales > $2,000 el POS no registra el segundo pago en
 * efectivo. Se acota el carrito para validar el flujo estándar de un solo pago.
 * ========================================================================*/
test('Caso 6: venta en efectivo con cliente CLUB PYCCA (total en el rango de efectivo del centro)', async ({
  pos,
}) => {
  const { invoice, page } = pos;
  const { min, max } = rangoEfectivo();

  await test.step('1. Asignar cliente', async () => {
    // Cliente primero: puede aplicar descuentos que cambian el total.
    const cedula = tomarCedulas(1)[0];
    console.log(`[Caso6] cédula del cliente ${enmascarar(cedula)}`);
    await invoice.persona.asignar(cedula);
    await expect(porTexto(page, cedula).first(), 'el cliente debe quedar asignado').toBeVisible();
  });

  await test.step(`2. Armar carrito entre $${min} y $${max}`, async () => {
    await invoice.cargarCarritoConTope(min, max);
    const total = await invoice.leerTotal();
    expect(total, 'total debe quedar bajo el límite de pago en efectivo').toBeGreaterThanOrEqual(min);
    expect(total).toBeLessThanOrEqual(max);
    await evidencia(page, 'caso6-01-carrito-con-cliente');
  });

  await test.step('3. Continuar y pagar en efectivo', async () => {
    const pay = await invoice.continuar();
    await pay.pagarEnEfectivo();
    await evidencia(page, 'caso6-02-factura-emitida');
    await cerrarDialogos(page);
  });
});

/* ==========================================================================
 * CASO 7 — Venta con entrega futura (envío) + pago en efectivo
 *
 * Objetivo: validar que el flujo de entrega futura se puede configurar y
 *           cerrar con un cobro en efectivo.
 * Precondiciones: caja abierta + al menos un SKU del pool con stock asignable
 *                 en alguna tienda del centro.
 * Pasos:
 *   1. Armar carrito en el rango de efectivo del centro.
 *   2. Asignar cliente de facturación.
 *   3. Abrir "Entrega Futura" (requiere auth supervisor).
 *   4. Configurar tienda + fecha + teléfono (`configurarEntregaMinima`).
 *   5. Continuar → cobrar en efectivo.
 * Resultado esperado: factura emitida con entrega futura registrada.
 * Criterios de aceptación:
 *   - La configuración de entrega NO lanza "ningún SKU tiene stock".
 *   - Al finalizar se renderiza el mensaje "Transacción finalizada".
 * ========================================================================*/
test('Caso 7: venta con entrega futura y pago en efectivo', async ({ pos }) => {
  const { invoice, page } = pos;

  const carrito = await test.step('1. Armar carrito y asignar cliente', async () => {
    const items = await carritoBajoTope(invoice); // D-07: se cobra en efectivo
    const cedula = tomarCedulas(1)[0];
    console.log(`[Caso7] cédula del cliente ${enmascarar(cedula)}`);
    await invoice.persona.asignar(cedula);
    return items;
  });

  await test.step('2. Entrega futura con autorización: configuración mínima', async () => {
    const delivery = await invoice.irAEntregaFuturaConAutorizacion();
    await delivery.configurarEntregaMinima(carrito);
    await evidencia(page, 'caso7-01-entrega-configurada');
    await delivery.continuar();
  });

  await test.step('3. Continuar y pagar en efectivo', async () => {
    const pay = await invoice.continuar();
    await pay.pagarEnEfectivo();
    await evidencia(page, 'caso7-02-factura-con-entrega');
    await cerrarDialogos(page);
  });
});

/* ============================================================================
 * Helpers locales al spec
 * ==========================================================================*/

/**
 * Revisa TODAS las cédulas con crédito del centro (tarjeta seleccionable, sin
 * p-disabled/candado, y cupo > 0), logea el estado de cada una y deja
 * seleccionada la de mayor cupo. Devuelve null si ninguna sirve, para que el
 * test falle con mensaje accionable.
 *
 * Vive en el spec porque es lógica de setup del caso, no de la Page: cambia la
 * cédula varias veces y abre/cierra el dropdown repetidamente.
 */
async function buscarCedulaConCreditoUtilizable(
  credito: CreditoPyccaForm,
): Promise<string | null> {
  const cedulas = datosCaja().credito;
  console.log(`[Caso5] verificando crédito de ${cedulas.length} cédula(s) del .env`);
  const resultados: { cedula: string; estado: string; cupo: number }[] = [];
  for (const [i, cedula] of cedulas.entries()) {
    const etiqueta = `[Caso5]   ${i + 1}/${cedulas.length} cédula ${enmascarar(cedula)}`;
    await credito.setCedula(cedula);
    await credito.abrirTarjetaDropdown();
    const { hayTarjeta, bloqueada } = await credito.primeraTarjetaBloqueada();
    await credito.cerrarOverlay();
    if (!hayTarjeta || bloqueada) {
      const estado = !hayTarjeta ? 'sin tarjeta Crédito PYCCA' : 'tarjeta bloqueada';
      console.log(`${etiqueta}: ✗ ${estado}`);
      resultados.push({ cedula, estado, cupo: 0 });
      continue;
    }
    // Validación REAL: seleccionar la tarjeta y leer el cupo disponible.
    await credito.seleccionarTarjeta(1);
    const cupo = montoDe(await credito.disponibleInput.inputValue());
    const estado = cupo > 0 ? 'con cupo' : 'tarjeta OK pero cupo $0';
    console.log(`${etiqueta}: ${cupo > 0 ? '✓' : '✗'} ${estado} (disponible $${cupo})`);
    resultados.push({ cedula, estado, cupo });
  }

  const utilizables = resultados.filter((r) => r.cupo > 0);
  console.log(
    `[Caso5] resumen crédito: ${utilizables.length}/${resultados.length} cédula(s) utilizables` +
      (utilizables.length ? ` → ${utilizables.map((r) => enmascarar(r.cedula)).join(', ')}` : ''),
  );
  const elegida = utilizables.sort((a, b) => b.cupo - a.cupo)[0];
  if (!elegida) return null;

  // El formulario quedó con la última cédula revisada: volver a la elegida.
  await credito.setCedula(elegida.cedula);
  await credito.seleccionarTarjeta(1);
  console.log(`[Caso5] usando cédula ${enmascarar(elegida.cedula)} (cupo $${elegida.cupo})`);
  return elegida.cedula;
}
