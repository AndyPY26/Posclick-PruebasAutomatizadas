import fs from 'node:fs';
import { test } from '../fixtures/pos.fixture';
import { barajar, cajaActual, tomarCedulas } from '../fixtures/dataset';
import { skuPool } from '../support/registro-skus';

/**
 * Utilidad (no es un caso de negocio): reporta qué SKUs del pool GENERAL
 * (tests/fixtures/centros.ts) existen **y tienen stock** en la caja actual.
 *
 *   npm run explorar:skus
 *
 * La suite ya no necesita este reporte para correr en una caja nueva: descarta
 * en ejecución los SKUs que no existen o no tienen stock y los reemplaza. Sirve
 * para medir la cobertura del pool en una caja antes de correr la suite.
 *
 * Desde FE 1.12.0-rc.11 (verificado 2026-11-12) agregar al carrito YA NO prueba
 * que haya stock: el POS acepta cualquier SKU y valida recién al pulsar
 * Continuar, con el modal "Validación de saldo". La versión anterior sólo
 * miraba que el SKU entrara al carrito, y por eso cosechaba SKUs sin stock —
 * con ellos el Caso 6 falló el 2026-11-12.
 *
 * Por eso ahora se trabaja por lotes: se carga el lote, se pide la validación
 * con `invoice.skusSinStock()` —que cierra el modal con "Cancelar", **sin
 * emitir venta ni solicitar ajustes**— y se quedan sólo los que el POS no
 * reportó. El carrito se vacía entre lotes y al terminar.
 *
 * Vive en el proyecto "utilidades" de playwright.config.ts, que solo existe con
 * --project=utilidades: `npm test` y `npx playwright test` no la incluyen. El resultado queda en
 * evidencias/skus-<centro>.json: es un reporte, la suite NO lo lee.
 */
const OBJETIVO = 15;
const LOTE = 8;

test('Explorar SKUs disponibles en el centro actual', async ({ pos }) => {
  test.setTimeout(45 * 60 * 1000);
  const { invoice } = pos;

  const candidatos = barajar(skuPool());
  console.log(`[explorar] centro=${cajaActual()} pool=${candidatos.length} lote=${LOTE}`);

  const encontrados: { sku: string; precio: number }[] = [];
  const descartados: string[] = [];

  for (let i = 0; i < candidatos.length && encontrados.length < OBJETIVO; i += LOTE) {
    const lote = candidatos.slice(i, i + LOTE);
    await invoice.vaciar();

    const precios = new Map<string, number>();
    for (const sku of lote) {
      const antes = await invoice.leerTotal();
      const ok = await invoice
        .cargarCarrito([{ sku, cantidad: 1 }], { reponer: false })
        .then((c) => c.length > 0)
        .catch(() => false);
      if (!ok) continue;
      precios.set(sku, Math.round(((await invoice.leerTotal()) - antes) * 100) / 100);
    }
    if (precios.size === 0) continue;

    const cargados = [...precios.keys()];
    // FE 1.14.0 (2026-11-27): Continuar exige cliente con totales altos, vaciar()
    // lo quita y el buscador de cliente no responde hasta recargar → recargar (el
    // carrito se conserva) y asignar en cada lote. Solo valida stock: no se vende.
    await invoice.recargar();
    await invoice.persona.asignar(tomarCedulas(1)[0]);
    const sinStock = await invoice.skusSinStock(cargados);
    descartados.push(...sinStock);
    console.log(
      `[explorar] lote: ${cargados.length} cargados · ${sinStock.length} sin stock` +
        ` (${sinStock.join(', ') || '—'})`,
    );

    for (const sku of cargados) {
      if (sinStock.includes(sku) || encontrados.length >= OBJETIVO) continue;
      const precio = precios.get(sku) as number;
      encontrados.push({ sku, precio });
      console.log(`[explorar] ✔ ${sku} $${precio} CON stock (${encontrados.length}/${OBJETIVO})`);
    }
  }

  // Nunca dejar carrito abierto: bloquea la Apertura de caja de la próxima
  // corrida con el modal "Factura en curso".
  await invoice.vaciar();

  const archivo = `./evidencias/skus-${cajaActual()}.json`;
  fs.writeFileSync(archivo, JSON.stringify(encontrados, null, 2));
  const suma = encontrados.reduce((acc, e) => acc + e.precio, 0);
  console.log(
    `[explorar] ${encontrados.length} SKUs CON STOCK → ${archivo} (suman $${suma.toFixed(2)})\n` +
      `[explorar] descartados sin stock: ${descartados.join(', ') || '—'}\n` +
      `[explorar] con stock en ${cajaActual()}: ${encontrados.map((e) => e.sku).join(', ')}`,
  );
});
