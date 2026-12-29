# Arquitectura — Suite E2E POSCLICK

> Decisiones de diseño y guía de modificación (Playwright + TypeScript, Page Object Model).
> Las carpetas y el flujo de una corrida están en el [`README.md`](../README.md) §2–§4.
>
> **Simplificado 2026-12-10:** se quitaron el desglose clase por clase, el análisis
> detallado de TypeScript y las observaciones ya resueltas. Están en el historial de git.

# 1. Variables, estado y locators

## 1.1 Variables de entorno

Lista completa en `.env.example`. La regla: **todo acceso pasa por `envRequerida` /
`envOpcional`** de `dataset.ts`, nunca `process.env.X` directo, y las lecturas son
perezosas (una variable que falta solo rompe el caso que la usa). La única variable
que la suite **escribe** es `CAJA_ACTUAL` (en `globalSetup`).

## 1.2 Estado compartido

Hay cinco formas de estado, en orden de alcance:

1. **Cross-proceso:** `process.env.CAJA_ACTUAL` (y `E2E_OFERTA_VERIFICADA`). Escrito
   en `globalSetup` (proceso main), leído en los workers por herencia de entorno.
   Es deliberado: Playwright no ofrece otro canal main→worker sin tocar disco.
2. **Por proceso worker (memoria del módulo):** `tests/support/registro-skus.ts`
   (SKUs descartados, con stock, unidades disponibles, consulta de stock ya hecha).
   Con `workers: 1` lo comparten los casos de la corrida, **pero Playwright
   reinicia el worker tras un test fallido**: después de un rojo el registro arranca
   vacío y la consulta de stock del pool se repite. Solo cuesta tiempo, no cambia
   resultados. Hasta el 2026-12-21 vivía en `dataset.ts`.
3. **Por test:** el fixture `pos`. Cada test obtiene browser, contexto, sesión SSO
   y Page Objects nuevos. **No hay reutilización de `storageState`** — cada caso
   paga el login completo a cambio de aislamiento total.
4. **De instancia (canal de retorno secundario):** `BoxOpeningPage.ultimoRechazo` y
   `PrintHistoryPage.sinDocumentosVisto`. Son campos mutables públicos que llevan
   información al caller porque el método principal devuelve otra cosa. También
   es de instancia el `CarritoConTope` que crea cada `InvoicePage`
   (`tests/support/carrito-con-tope.ts`, desde 2026-12-21): guarda el rango y los
   precios unitarios del último carrito para reponerlo tras "Validación de saldo".
   No declara selectores: todo lo hace a través de métodos de `InvoicePage`, que
   importa como tipo para no formar un ciclo de módulos.
5. **Estado del POS (el más importante y el no gestionado por la suite):** caja
   abierta, transacciones suspendidas, pagos huérfanos, entregas pendientes. La
   suite **no lo resetea, lo reconcilia** — `resolverBloqueos()` y los `*SiAplica`
   existen justamente para absorber estado sucio de corridas abortadas.

## 1.3 Estrategia de locators

Jerarquía observada, de más a menos estable:

1. **ID del FE** — `#mf_sale_button_accept`, `#mf_pay_pycca_direct_credit_form_fee_value_input`.
   Prefijos `mf_sale_*`, `mf_pay_*`, `mf_person_*`, `mf_posop_*`, `admin_authorization_*`.
2. **ID con punto literal escapado** — `[id="button_actions.continue"]`,
   `[id="button_actions.return"]` (el `.` rompería un selector CSS `#`).
3. **ID + fallback por atributo**, con `.first()` —
   `'#mf_product_search_product_input, input[placeholder="Buscar producto por SKU"]'`.
4. **ID parametrizado por SKU** — `#mf_sale_product_list_table_row_${sku}`,
   `#mf_sale_product_list_table_quantity_${sku} input`. Es lo que permite que
   `cargarCarrito` verifique de verdad que la fila entró.
5. **Rol + filtro** — `getByRole('dialog').filter({ has: getByRole('heading', {name: ...}) })`.
   Usado en los modales cuyo host cambió de id entre versiones de FE.
6. **Texto** — `locator('text=Transacción finalizada')`. Frágil ante cambios de copy e i18n.
7. **Contenedor filtrado por título** — `locator('p-panel.custom-panel-dashboard').filter({ has: getByText('Entrega de Caja', { exact: true }) }).locator('button:has-text("IR")')`
   en `DashboardPage`. Se usa solo donde el FE no expone ids (las tarjetas del
   dashboard); depende del copy, pero **no** del orden de los módulos.

Cuatro reglas no obvias ya codificadas, que conviene respetar al escribir código nuevo:

- `fill()` **no sirve** en `p-inputnumber`: usar `pressSequentially` o los botones
  `+`/`-`, y confirmar con `Tab`.
- Los dropdowns `p-select` con `appendTo="body"` se abren con teclado
  (`focus` + Enter), no con click.
- Los wrappers `lib-button`/`p-button` necesitan click sobre el `<button>`
  **interno** (`clickCustom`).
- Un `evaluate(el => el.click())` salta el sistema de pointer events y por eso
  atraviesa máscaras residuales de PrimeNG; es el fallback estándar aquí.

---

# 2. TypeScript: lo que no se toca

| Punto | Por qué importa |
|---|---|
| **`useDefineForClassFields: false`** en `tsconfig.json` | Las Pages declaran locators como campos que usan `this.page`. Con `true`, los campos se inicializan antes que el constructor y **todas las Pages revientan** con `Cannot read properties of undefined`. No "modernizar" este flag |
| **`noUnusedLocals` / `noUnusedParameters`** en `tsconfig.json` (2026-12-21) | `npm run typecheck` falla con imports, campos privados o parámetros sin usar: el código muerto no se acumula. Un parámetro que se ignora a propósito lleva `_` delante (p. ej. `datosCentro(_centro)`). Los miembros **públicos** sin uso no los detecta: revisarlos a mano al quitar un caso |
| **`readonly string[]`** en `SKU_POOL` / `skuPool()` | Impide mutar el pool (`sort()` muta in situ): por eso se copia antes de barajar. Evita que el pool quede reordenado entre casos |
| **Getters en `datosCentro()` y `CREDENCIALES`** | Satisfacen propiedades `readonly` pero leen el `.env` al acceder. Permiten `playwright test --list` sin `.env` cargado |
| **`base.extend<Fixtures>`** en `pos.fixture.ts` | Tipa `async ({ pos })` en el spec. Un fixture nuevo sin declararlo en `Fixtures` no compila |
| **`import type`** entre Pages | `InvoicePage` ↔ `PaymentPage`/`DeliveryPage` se referencian mutuamente; `import type` evita ciclos en tiempo de ejecución |
| **`.catch(() => false)`** en `isVisible()` | Tolera la inestabilidad del POS, pero un selector roto se ve como "la rama no se ejecutó", no como fallo. Si un `*SiAplica` "no hace nada", sospechar primero del selector |

---

# 3. Guía rápida de modificación

## 3.1 Agregar un caso de prueba nuevo

**Dónde:** `tests/pos-flujos-avanzados.spec.ts` (o un `.spec.ts` nuevo en `tests/`,
que `testDir: './tests'` recoge automáticamente).

```ts
test('Caso 8: <intención de negocio en una frase>', async ({ pos }) => {
  const { invoice, page } = pos;        // ya logueado, caja abierta, en /pos-ui/invoice
  // ... solo llamadas a Page Objects + expect
});
```

Checklist:

1. **El nombre debe empezar con `Caso N`** — los scripts `test:casoN` filtran con
   `-g "Caso N"`. Añade también `test:caso8` en `package.json` (o usa `npm run caso -- "Caso 8:"`)
   siguiendo el patrón de las líneas 15 y 24.
2. **Cero selectores en el spec.** Si necesitas tocar el DOM, el método va en la
   Page correspondiente.
3. **Si el caso depende de un dato opcional** (oferta, cupo de crédito), envuélvelo
   en el `test.describe` anónimo con `test.skip(callback, motivo)` — así no paga el
   login cuando se salta:

   ```ts
   test.describe(() => {
     test.skip(() => datosCaja().algo.length === 0, 'Saltado: <motivo + qué configurar>');
     test('Caso 8: ...', async ({ pos }) => { ... });
   });
   ```

4. **Si el caso cobra en efectivo**, acota el carrito con `carritoBajoTope(invoice)`
   por el defecto D-07 ($2.000 por pago).
5. **No toques** `retries`, `workers` ni `mode: 'serial'`.
6. **Evidencias:** `await evidencia(page, 'caso8-01-descripcion')` en los puntos de
   interés; el nombre va sin extensión y aterriza en la carpeta de la corrida
   (`evidencias/corridas/<fecha_hora>/`).
7. **Deja el POS limpio al final** (`invoice.vaciar()` o cerrar la venta).
   `mode: 'serial'` hace que tu basura rompa los casos siguientes.
8. Verifica con `npm run typecheck` y primera corrida con
   `npm run test:headed -- -g "Caso 8"`.

[`CASOS-NUEVOS.md`](./CASOS-NUEVOS.md) tiene el prompt completo para generar casos con LLM +
Playwright MCP, usando `context.md` como RAG.

## 3.2 Modificar un Page Object / añadir locators

**Dónde:** `tests/pages/<Pantalla>.ts`.

Para un locator nuevo:

```ts
private readonly miBoton = this.page.locator('#mf_sale_mi_boton');
```

Reglas del repo:

- **Prioridad:** la jerarquía de §1.3 (el FE no expone `data-testid`) → ID del FE primero.
  **Prohibido XPath posicional.**
- `private readonly` por defecto; `readonly` público **solo** si el spec necesita
  afirmar sobre él (como `invoice.totalValor` o `pay.valorTotalRow`).
- **Documenta el origen y la fecha** del selector en un comentario, como hace el
  resto del archivo (`// DOM scrape 2026-10-15 (FE 1.12.0-rc.5)`). Esa convención
  es lo que hace mantenible este repo frente a un FE que cambia.
- Si el elemento es un wrapper `lib-button`/`p-button`, clickéalo con
  `clickCustom()`, no con `.click()`.
- Si es un `p-inputnumber`, usa `pressSequentially` + `Tab`, o los botones `+`/`-`.
- Si el POS dispara una petición, **sincroniza con `waitForResponse` antes del
  click**, no con `waitForTimeout`.

Para una pantalla nueva:

1. Crea `tests/pages/MiPantalla.ts` con `constructor(private readonly page: Page) {}`
   y `esperarCargada()`.
2. Añade el método de navegación en la Page de origen, devolviendo la nueva Page
   ya cargada:

   ```ts
   async irAMiPantalla(): Promise<MiPantalla> {
     await clickCustom(this.irMiPantalla);
     const p = new MiPantalla(this.page);
     await p.esperarCargada();
     return p;
   }
   ```

3. Si entra por el dashboard, declara el locator con
   `private readonly irMiPantalla = this.tarjetaIr('Título exacto de la tarjeta');`
   — el título se copia del encabezado visible, sin contar posiciones.

Para un componente reutilizable en varias pantallas: `tests/pages/components/`, con
locators filtrados por `:visible` (en el POS conviven instancias ocultas con los
mismos IDs, ver `PersonSearchComponent:12`).

## 3.3 Cambiar o añadir fuentes de datos

**Correr en un centro POS nuevo:** no hace falta tocar código. La suite usa el pool
general de SKUs y descarta en ejecución los que no sirven en esa caja.

1. No hay variables por caja: oferta (Caso 2), crédito (Caso 5) y rango de efectivo
   (Casos 3, 6, 7) salen de `E2E_OFERTA_POOL`, `E2E_CREDITO_POOL` y
   `E2E_RANGO_EFECTIVO`, generales. Sin oferta o crédito, esos casos se saltan.
2. (Opcional) `npm run explorar:skus` con el POS en ese centro, para medir cuántos
   SKUs del pool sirven ahí (`evidencias/skus-004-999.json`).

**Añadir SKUs:** se suman a `SKU_POOL` en `centros.ts` y quedan disponibles para
todas las cajas.

**Activar una oferta:** agregar `autorizacion:cedula` a `E2E_OFERTA_POOL` en el `.env`
(sirve para todas las cajas). `globalSetup` la verifica contra el POS en cada corrida
(`tests/support/oferta.ts`) y publica la primera válida en `E2E_OFERTA_VERIFICADA`;
si ninguna responde 2xx, el Caso 2 se salta con el motivo en la salida.

**Añadir un dato sensible nuevo** (nunca en código):

1. Entrada documentada en `.env.example`.
2. Accessor en `dataset.ts` usando `envRequerida` (obligatorio) o `envOpcional`
   (con default), o como getter dentro de `CREDENCIALES` si es una credencial.
3. Si es un dato de prueba de las cajas (pool, rango), va en `datosCentro()` de `centros.ts`, no en `dataset.ts`.

**Cambiar generación de datos:** `generarCarrito()`, `tomarCedulas()`,
`generarImei()` en `dataset.ts`. Usan `aleatorio()`: para reproducir un fallo,
poner en el `.env` la `E2E_SEED` que imprimió la corrida.

**Cambiar rangos y topes:** el rango de los casos en efectivo sale de `datosCentro(centro).rangoEfectivo` (`centros.ts`): por defecto `RANGO_EFECTIVO_POR_DEFECTO` = $1,000–$1,500, o el valor general `E2E_RANGO_EFECTIVO` del `.env` (decisión QA 2026-12-14; antes por centro desde 2026-11-27). El Caso 5 usa $500–$1,000 en el spec. El tope por pago está en `PaymentPage` (`LIMITE_EFECTIVO = 2000`).

---

# 4. Observaciones de mantenimiento

- **Utilidades de click consolidadas** (2026-10-29): hay una sola `clickCustom(locator)` en
  `tests/support/dom.ts`. Antes había 4 copias con matices distintos: no volver a duplicarla.
- **Tarjetas del dashboard por título** (2026-10-29): los 15 botones "IR" comparten
  `id="button_button.go"`, así que se ubican con `DashboardPage.tarjetaIr(titulo)`, nunca por posición.
- **Cada test rehace el login SSO completo** (fixture `pos`). Correcto para el aislamiento;
  si el tiempo de corrida molesta, `storageState` reutilizable es la palanca, a costa de
  perder parte de ese aislamiento.
