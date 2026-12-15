import { chromium, FullConfig } from '@playwright/test';
import { LoginPage } from './tests/pages/LoginPage';
import { DashboardPage } from './tests/pages/DashboardPage';
import { centroEsperado } from './tests/fixtures/dataset';
import { mockImpresion } from './tests/support/dom';
import { ENV_OFERTA_VERIFICADA, SKU_POOL, datosCentro, ofertasCandidatas } from './tests/fixtures/centros';
import { capturarSesion } from './tests/support/sesion-api';
import { verificarOfertas } from './tests/support/oferta';

/**
 * Deja el POS en estado ejecutable antes de la suite: caja abierta y lista.
 *
 * Flujo correcto (verificado 2026-10-13):
 *  1. Login SSO y detección del centro (ver resolverCentro). El centro
 *     detectado se publica en process.env.CAJA_ACTUAL para los workers.
 *  2. Si Facturación responde con "Acceso denegado — realice apertura de caja",
 *     entrar a Apertura de Caja y clickear "Aperturar caja".
 *  3. Reintentar Facturación hasta que /pos-ui/invoice sea navegable.
 *  4. Verificar contra el POS qué oferta especial de .env sirve en esta caja
 *     (tests/support/oferta.ts) y publicarla en E2E_OFERTA_VERIFICADA para el
 *     Caso 2; si ninguna sirve, el Caso 2 se salta antes del login.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use?.baseURL ?? 'http://localhost:4200';
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  try {
    await mockImpresion(page);
    capturarSesion(page);
    const login = new LoginPage(page);
    await login.loginSSO();
    const dashboard = new DashboardPage(page);
    const caja = resolverCentro(await dashboard.leerCentro());
    process.env.CAJA_ACTUAL = caja;
    await dashboard.asegurarCajaAbierta();
    const verificacion = await verificarOfertas(page, ofertasCandidatas());
    process.env[ENV_OFERTA_VERIFICADA] = verificacion.oferta
      ? `${verificacion.oferta.cupon}:${verificacion.oferta.cedula}`
      : '';
    console.log(
      `[globalSetup] Oferta especial: ${verificacion.motivo}` + (verificacion.oferta ? '' : ' → el Caso 2 se salta'),
    );
    console.log(`[globalSetup] CENTRO ${caja} con caja abierta, POS listo para la suite.`);
  } finally {
    await browser.close();
  }
}

/**
 * Modo estricto (E2E_CENTRO_ESPERADO con valor): el POS debe estar en ese centro.
 * Modo automático (vacío): vale cualquier centro que detecte el POS.
 */
function resolverCentro(detectado: string | null): string {
  const esperado = centroEsperado();
  const modo = esperado ? `estricto, espera ${esperado}` : 'automático';
  console.log(`[globalSetup] POS detectado: CENTRO ${detectado ?? '(no detectado)'} · modo ${modo}`);
  if (!detectado) {
    throw new Error('No se pudo leer el centro ("CENTRO xxx-xxx") en el encabezado del POS.');
  }
  if (esperado && detectado !== esperado) {
    throw new Error(
      `El POS está en CENTRO ${detectado} y la suite espera ${esperado}. ` +
        'Revisa la caja asignada a esta IP o deja E2E_CENTRO_ESPERADO vacío (modo automático).',
    );
  }
  // Cualquier centro sirve: los SKUs son un pool general (los que no existan o
  // no tengan stock en esta caja se descartan en ejecución); crédito, oferta y
  // rango de efectivo son generales (.env); la oferta se verifica contra el POS
  // más abajo. Sin crédito u oferta válida, los Casos 2/5 se saltan.
  const datos = datosCentro(detectado);
  // Se lee aquí a propósito: un RANGO_EFECTIVO mal escrito en el .env falla ya,
  // antes del login de cada caso, y no a mitad de un test.
  const rango = datos.rangoEfectivo;
  console.log(
    `[globalSetup] Usando datos de ${detectado}: pool general de ${SKU_POOL.length} SKUs · ` +
      `efectivo $${rango.min}–$${rango.max} · ` +
      `${ofertasCandidatas().length} ofertas a verificar · ` +
      `${datos.credito.length} cédulas en E2E_CREDITO_POOL${datos.credito.length ? '' : ' (Caso 5 se salta)'}`,
  );
  return detectado;
}
