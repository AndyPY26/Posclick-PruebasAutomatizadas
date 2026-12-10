# Análisis técnico — Suite E2E POSCLICK

> Documento de arquitectura y mantenimiento de la suite de automatización
> (Playwright + TypeScript, patrón Page Object Model + Data-Driven Testing).
>
> **Alcance del análisis:** 22 archivos, ~2.960 líneas de TypeScript.
> **Fecha:** 2026-10-28 · **Commit base:** `9bbd8a7` (Pruebas ajustadas)
>
> **Actualizado 2026-10-29** (rama `refactor/dashboard-y-clicks`): se resolvieron
> las dos primeras observaciones de la sección 6 — `DashboardPage` ya no depende
> del orden de las tarjetas y el adapter de clicks quedó unificado en
> `dataset.ts`. Las secciones 3.3, 5.2 y 6 reflejan ese estado.
>
> **Simplificado 2026-12-09:** §1 y §2 (capas, patrones, desglose clase por clase)
> se reemplazaron por un resumen de carpetas y del flujo de una corrida. El detalle
> anterior está en el historial de git.

## Índice

1. [Carpetas del proyecto](#1-carpetas-del-proyecto)
2. [Cómo se complementan y cómo funciona una corrida](#2-cómo-se-complementan-y-cómo-funciona-una-corrida)
3. [Variables, locators y estado](#3-variables-locators-y-estado)
4. [Tipado y características de TypeScript](#4-tipado-y-características-de-typescript)
5. [Guía rápida de modificación](#5-guía-rápida-de-modificación)
6. [Observaciones de mantenimiento](#6-observaciones-de-mantenimiento)

---

# 1. Carpetas del proyecto

## 1.1 Raíz: configuración y arranque

| Archivo | Rol |
|---|---|
| `playwright.config.ts` | Reglas de ejecución: `workers: 1`, `retries: 0`, video siempre, trace y screenshot solo en fallo. Carga el `.env` (dotenv) y apunta al `globalSetup` |
| `global-setup.ts` | Corre una vez antes de todo: login SSO → detecta el centro (`CAJA_ACTUAL`) → libera entregas de caja pendientes → abre caja |
| `.env` / `.env.example` | Credenciales y datos sensibles (cédulas, trama del supervisor, cupones). El `.env` no se versiona; el `.example` documenta qué variables existen |
| `context.md` | Fuente de verdad viva: selectores, trucos, estado de cada caso, defectos |
| `CLAUDE.md` | Reglas no negociables para cualquier sesión de Claude |
| `sync.ps1` | Copia el repo (incluido el `.env`) al servidor `pos4-dev` para correr allá |
| `.mcp.json` | Configura el MCP de Playwright con el que se explora el POS en vivo |

## 1.2 `tests/`: la suite

| Carpeta | Rol |
|---|---|
| `pos-flujos-avanzados.spec.ts` | Los 7 casos. Solo intención de negocio en `test.step`, cero selectores |
| `fixtures/` | **Datos y preparación.** `skus.json` = pool general de SKUs · `centros.ts` = datos por centro (oferta, crédito, rango de efectivo) · `dataset.ts` = credenciales perezosas y aleatoriedad sembrada (`E2E_SEED`) · `pos.fixture.ts` = deja cada test en Facturación (mock de impresión + login + caja) |
| `pages/` | **Page Objects**: una clase por pantalla o modal (Login, Dashboard, Invoice, Payment, Delivery, SupervisorAuth…) y `components/` para piezas reutilizables (buscador de persona, formulario de Crédito PYCCA). Todos los selectores viven aquí |
| `support/` | **Utilidades transversales.** `dom.ts` resuelve las mañas de PrimeNG (`clickCustom`, `clickJs`, `mockImpresion`…) · `stock.ts` consulta el stock de la caja con el mismo endpoint que usa el POS (solo lectura, no reserva) para elegir SKUs con stock |
| `utils/` | `explorar-skus.spec.ts`: herramienta para cosechar SKUs (proyecto "utilidades"), no un caso |

## 1.3 Soporte y salida

| Carpeta | Rol |
|---|---|
| `docs/` | Guías: este archivo, `OPERACION.md` (centros, SKUs, fallas toleradas), `PLANTILLA-CASO-NUEVO.md`, `generar-casos.md`, `acceso-ssh.md` (túneles) |
| `tools/clean.mjs` | Borra `evidencias/` antes de cada corrida |
| `evidencias/` | Salida de cada corrida: videos, traces, capturas, reporte HTML. No se edita |
| `.claude/` | Skills (mapear pantalla, generar caso, diagnosticar fallo, actualizar context) y el comando `/caso-agent` que las encadena |
| `.playwright-mcp/` | Logs de consola de las exploraciones con el MCP |

---

# 2. Cómo se complementan y cómo funciona una corrida

## 2.1 Diagrama

```
.env ──► dataset.ts / centros.ts ──┐
                                   ▼
global-setup ──► pos.fixture ──► spec (intención de negocio)
 (login+caja)   (mock+Facturación)   │
                                     ▼
                          pages/ (selectores) ──► support/dom.ts, stock.ts
                                     │
                                     ▼
                              POS real :4200
                                     │
                                     ▼
                     evidencias/ ──► skills (diagnóstico) ──► context.md (firma QA)
```

La dependencia es unidireccional: **spec → fixture → pages → support → dataset**.
`dataset.ts` no recibe ningún `Page`: solo datos.

## 2.2 Paso a paso de una corrida

1. **`npm test`** ejecuta primero `tools/clean.mjs` → se pierde la evidencia anterior.
2. **Datos:** el `.env` alimenta `fixtures/`, que entrega SKUs, cédulas y datos del centro.
   Las variables se leen al usarlas, no al importar.
3. **Preparación global:** `global-setup.ts` (navegador propio, descartable) hace login,
   publica `CAJA_ACTUAL` y deja la caja abierta. El único worker hereda esa variable.
4. **Por cada test** (en `mode: 'serial'`):
   - el `test.skip` de datos del centro (Casos 2 y 5) se evalúa **antes** del fixture;
   - el fixture `pos` hace mock de impresión → login completo → caja → Facturación;
   - el spec dice *qué* hacer, `pages/` sabe *dónde* y `support/` sabe *cómo* (PrimeNG).
5. **Resultado:** reporters `list` + `html` + `json`; video siempre, trace solo en fallo.
   Si un caso falla, los siguientes del `describe` serial se marcan como skipped.
6. **Cierre del ciclo:** rojo → `diagnosticar-fallo-pos`; verde → `actualizar-context`
   propone el parche y la QA lo firma en `context.md`.

## 2.3 Por qué está separado así

- Cambia un selector → solo `pages/`.
- Cambia un dato → solo `.env` / `fixtures/`.
- Cambia una maña de PrimeNG → solo `support/dom.ts`.
- El spec queda estable mientras no cambie la regla de negocio.

Las decisiones no negociables (`workers: 1`, `retries: 0`, mock de impresión antes de
navegar) están en `playwright.config.ts` y en `CLAUDE.md` §2.

---

# 3. Variables, locators y estado

## 3.1 Variables de entorno

| Variable | Lectura | Falla si falta |
|---|---|---|
| `E2E_CENTRO_ESPERADO` | `centroEsperado()` → `envOpcional` | No. Vacío = modo automático. |
| `E2E_SSO_EMAIL` / `_PASSWORD` | `CREDENCIALES.sso.*` (getter) | Sí, al hacer login. |
| `E2E_SUPERVISOR_TRAMA` / `_CLAVE` | `CREDENCIALES.supervisor.*` | Sí, al autorizar. |
| `E2E_SUPERVISOR_NOMBRE` | opcional; default = 3.º campo de la trama | No. |
| `E2E_CODIGO_VENDEDOR` | `CREDENCIALES.codigoVendedor` | Sí, al usarse. |
| `E2E_CEDULA_POOL` | `cedulaPool()` | Sí, al usarse. |
| `E2E_<centro>_OFERTA_CUPON/_CEDULA/_VIGENTE/_CREDITO` | `datosCentro()` getters (`centros.ts`) | No: ausencia → el caso se salta. |
| `CAJA_ACTUAL` | **escrita** por `globalSetup`, leída por `cajaActual()` | Sí: "la suite debe arrancar con globalSetup". |
| `E2E_SEED` / `E2E_TELEFONO_ENTREGA` | `aleatorio()` / `DATOS_FIJOS` (`dataset.ts`) | No: opcionales. |

El patrón transversal: **todo acceso a env pasa por `envRequerida`/`envOpcional`**,
nunca por `process.env.X` directo en lógica de negocio, y las lecturas son perezosas.

## 3.2 Estado compartido

Hay cuatro formas de estado, en orden de alcance:

1. **Cross-proceso:** `process.env.CAJA_ACTUAL`. Escrito en `globalSetup` (proceso
   main), leído en los workers por herencia de entorno. Es el único acoplamiento
   global real, y es deliberado: Playwright no ofrece otro canal main→worker sin
   tocar disco.
2. **Por test:** el fixture `pos`. Cada test obtiene browser, contexto, sesión SSO
   y Page Objects nuevos. **No hay reutilización de `storageState`** — cada caso
   paga el login completo a cambio de aislamiento total.
3. **De instancia (canal de retorno secundario):** `BoxOpeningPage.ultimoRechazo` y
   `PrintHistoryPage.sinDocumentosVisto`. Son campos mutables públicos que llevan
   información al caller porque el método principal devuelve otra cosa.
4. **Estado del POS (el más importante y el no gestionado por la suite):** caja
   abierta, transacciones suspendidas, pagos huérfanos, entregas pendientes. La
   suite **no lo resetea, lo reconcilia** — `resolverBloqueos()` y los `*SiAplica`
   existen justamente para absorber estado sucio de corridas abortadas.

## 3.3 Estrategia de locators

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

# 4. Tipado y características de TypeScript

## 4.1 `useDefineForClassFields: false` — la línea más importante del `tsconfig.json`

Todo el POM depende de ella. El patrón es:

```ts
export class LoginPage {
  constructor(private readonly page: Page) {}
  private readonly botonSSO = this.page.getByRole('button', {...});  // usa this.page
}
```

Con `useDefineForClassFields: false`, TypeScript emite las *parameter properties*
(`this.page = page`) **antes** de los inicializadores de campo, así que `this.page`
ya existe. Con `true` (semántica nativa ES2022 `[[Define]]`), los campos se
inicializan antes del cuerpo del constructor y **todas las Pages reventarían con
`Cannot read properties of undefined`**. Si alguien "moderniza" ese flag, la suite
entera deja de arrancar.

## 4.2 Interfaces y modificadores `readonly`

```ts
export interface DatosCentro {
  readonly oferta: OfertaCentro | null;
  readonly credito: readonly string[];
}
export const SKU_POOL: readonly string[] = [ ... ];
```

El `readonly string[]` es inmutabilidad real, no decorativa: por eso
`generarCarrito()` hace `[...skuPool()].sort(...)`. `sort()` muta in situ, y el
tipo lo impide — la copia es obligatoria, no cosmética (`skuPool()` ya devuelve
una copia filtrada con `.filter`, pero el tipo sigue siendo `readonly`). Esto evita el bug clásico de "el pool de SKUs quedó
reordenado entre casos".

`oferta: OfertaCentro | null` fuerza narrowing explícito en los consumidores:
el Caso 2 usa `datosCaja().oferta!` solo **después** del `test.skip` que garantiza
su existencia.

## 4.3 Getters que satisfacen propiedades `readonly`

```ts
export function datosCentro(centro: string): DatosCentro {
  return {
    get oferta() { return ofertaEnv(centro); },
    get credito() { return listaEnv(centro, 'CREDITO'); },
  };
}
```

Un getter satisface estructuralmente una propiedad `readonly` de la interfaz.
Resultado: el consumidor ve una **forma de datos plana** (`datos.credito.length`),
pero la lectura del `.env` ocurre al acceder. Es lo que permite importar
`centros.ts` desde `globalSetup` y desde `playwright test --list` sin `.env` cargado.

## 4.4 Tipos de función e intersecciones

```ts
export type ItemCarrito = { sku: string; cantidad: number };
const cargados: (ItemCarrito & { precio: number })[] = [];   // InvoicePage:280
```

La intersección añade el precio *descubierto en runtime* sin contaminar el tipo
público. Y al retornar se vuelve a estrechar con destructuring:

```ts
return cargados.map(({ sku, cantidad }) => ({ sku, cantidad }));   // InvoicePage:314
```

El contrato externo sigue siendo `ItemCarrito[]`; el precio es un detalle de implementación.

## 4.5 Genéricos de Playwright

```ts
type Fixtures = { loginPage: LoginPage; dashboardPage: DashboardPage; pos: PosContext };
export const test = base.extend<Fixtures>({ ... });
```

`base.extend<Fixtures>` es el único genérico explícito del repo, y hace todo el
trabajo pesado: en el spec, `async ({ pos })` está completamente tipado y
`pos.invoice.cargarCarrito(...)` tiene autocompletado y chequeo. Si añades un
fixture sin declararlo en `Fixtures`, el compilador lo rechaza.

`PosContext` se exporta por separado para que un helper externo pueda recibirlo
como parámetro.

## 4.6 Tipos en callbacks de `evaluate`

```ts
await locator.evaluate((el: HTMLElement) => { ... });
```

`Locator.evaluate` tipa su argumento como `SVGElement | HTMLElement`; anotarlo a
`HTMLElement` permite usar `.click()` y `.style`. En `leerResumen()`
(`PaymentPage:78`) el tipo de retorno se declara en la firma del método y TS lo
infiere hacia el callback — el objeto que construye el `evaluate` del navegador
queda validado contra `{ total; registrado; descuento; pendiente }`.

## 4.7 Uniones literales, `import type` y destructuring

- `asignar(doc: string, tipo: 'CC' | 'RUC' = 'CC')` — unión literal con default;
  cierra el dominio del parámetro.
- `import type { ItemCarrito }`, `import type { InvoicePage }` — imports borrados
  en compilación; evitan ciclos de módulo en tiempo de ejecución (relevante porque
  `InvoicePage` ↔ `PaymentPage`/`DeliveryPage` se referencian mutuamente).
- `const [clienteA, clienteB, , clienteD] = tomarCedulas(4);` — hueco posicional
  para descartar el tercer elemento.

## 4.8 Dos puntos de atención en el tipado

1. ~~**`Record<string, DatosCentro>` sin `noUncheckedIndexedAccess`.**~~ Resuelto
   el 2026-11-27: `CENTROS_DATA` se reemplazó por `datosCentro(centro)`, que siempre
   devuelve un objeto, así que ya no hay un índice que pueda dar `undefined`.
2. **El idioma `.catch(() => false)`.** `await loc.isVisible().catch(() => false)`
   colapsa cualquier error (incluido un selector mal escrito) en `false`. Es
   intencional para tolerar la inestabilidad del POS, pero significa que un locator
   roto se manifiesta como "la rama no se ejecutó" y no como un fallo. Al depurar un
   `*SiAplica` que "no hace nada", sospechar primero del selector.

---

# 5. Guía rápida de modificación

## 5.1 Agregar un caso de prueba nuevo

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
   interés; el nombre va sin extensión y aterriza en `evidencias/`.
7. **Deja el POS limpio al final** (`invoice.vaciar()` o cerrar la venta).
   `mode: 'serial'` hace que tu basura rompa los casos siguientes.
8. Verifica con `npm run typecheck` y primera corrida con
   `npm run test:headed -- -g "Caso 8"`.

`PLANTILLA-CASO-NUEVO.md` tiene el prompt completo para generar casos con LLM +
Playwright MCP, usando `context.md` como RAG.

## 5.2 Modificar un Page Object / añadir locators

**Dónde:** `tests/pages/<Pantalla>.ts`.

Para un locator nuevo:

```ts
private readonly miBoton = this.page.locator('#mf_sale_mi_boton');
```

Reglas del repo:

- **Prioridad:** `#id` → `[data-testid]` → `getByRole(name)` → CSS por atributo
  estable. **Prohibido XPath posicional.**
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

## 5.3 Cambiar o añadir fuentes de datos

**Correr en un centro POS nuevo:** no hace falta tocar código. La suite usa el pool
general de SKUs y descarta en ejecución los que no sirven en esa caja.

1. (Opcional) Variables en `.env.example` **y** en tu `.env`:
   `E2E_004_999_OFERTA_CUPON`, `_OFERTA_CEDULA`, `_OFERTA_VIGENTE`, `_CREDITO`. El
   prefijo lo genera `prefijo()` reemplazando `-` por `_`. Sin ellas, los Casos 2 y
   5 se saltan.
2. (Opcional) `npm run explorar:skus` con el POS en ese centro, para medir cuántos
   SKUs del pool sirven ahí (`evidencias/skus-004-999.json`).

**Añadir SKUs:** se suman a `SKU_POOL` en `centros.ts` y quedan disponibles para
todas las cajas.

**Activar una oferta:** `E2E_<centro>_OFERTA_VIGENTE=true` + cupón y cédula en el
`.env`. Hoy no hay ninguna vigente (B**** responde 404 desde 2026-10-16) y por eso
el Caso 2 se salta.

**Añadir un dato sensible nuevo** (nunca en código):

1. Entrada documentada en `.env.example`.
2. Accessor en `dataset.ts` usando `envRequerida` (obligatorio) o `envOpcional`
   (con default), o como getter dentro de `CREDENCIALES` si es una credencial.
3. Si es por centro, va en `datosCentro()` de `centros.ts` con el prefijo, no en `dataset.ts`.

**Cambiar generación de datos:** `generarCarrito()`, `tomarCedulas()`,
`generarImei()` en `dataset.ts`. Usan `aleatorio()`: para reproducir un fallo,
poner en el `.env` la `E2E_SEED` que imprimió la corrida.

**Cambiar rangos y topes:** el rango de los casos en efectivo sale de `datosCentro(centro).rangoEfectivo` (`centros.ts`): por defecto `RANGO_EFECTIVO_POR_DEFECTO` = $1,000–$1,500, y por centro con `E2E_<centro>_RANGO_EFECTIVO` en el `.env` (decisión QA 2026-11-27). El Caso 5 usa $500–$1,000 en el spec. El tope por pago está en `PaymentPage` (`LIMITE_EFECTIVO = 2000`).

---

# 6. Observaciones de mantenimiento

De las tres observaciones del análisis original, las dos primeras ya están
resueltas (2026-10-29, rama `refactor/dashboard-y-clicks`):

- ~~**`DashboardPage` depende de posiciones (`.nth(0/3/4/8)`).**~~ **Resuelto.**
  Las tarjetas se ubican por su título visible con `tarjetaIr(titulo)` (ver `DashboardPage.ts`).
  Se inspeccionó el DOM real del POS el 2026-10-29 para descartar ids propios:
  los 15 botones "IR" comparten `id="button_button.go"` y los `pn_id_NN` del
  panel son autogenerados por PrimeNG. Smoke test en el POS: los 4 locators
  resuelven a exactamente 1 botón y Apertura/Entrega de Caja navegan correctamente.
- ~~**`clickCustom`/`jsClick`/`clickInterno` están duplicados.**~~ **Resuelto.**
  Hay una única `clickCustom(locator)` exportada desde `tests/support/dom.ts` (antes `tests/fixtures/dataset.ts`),
  usada por `InvoicePage`, `PaymentPage`, `DashboardPage` y `PersonSearchComponent`.
  Cubre los dos matices que diferían entre las copias: `querySelector('button') ?? el`
  y el fallback a `click({ force: true })`.
- **Cada test rehace el login SSO completo** (fixture `pos`). Es correcto para el
  aislamiento, pero con 6-7 casos son 6-7 logins contra Azure AD. Si en algún momento
  el tiempo de corrida molesta, `storageState` reutilizable es la palanca — a costa
  de perder parte de ese aislamiento.
