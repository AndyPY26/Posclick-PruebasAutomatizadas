# Suite E2E POSCLICK

Suite de pruebas end-to-end para **POSCLICK** basada en [Playwright](https://playwright.dev/). Cubre 7 flujos del POS (suspensión de ventas, ofertas especiales, independencia de clientes, autorización de supervisor, cuotas de crédito, venta en efectivo y entrega futura).

- **App bajo prueba:** `http://localhost:4200`
- **FE/BE:** `1.14.0` / `1.14.0` (recorrido con MCP 2026-11-27 en `082-104`); antes `1.13.0` y `pbd-9-sync-develop`
- **Caja:** cualquiera; se detecta sola y los SKUs son un pool general (ver [Gestión de entornos](#gestión-de-entornos-centros))

> El detalle de selectores, trucos de interacción, estado de cada caso y defectos vive en [`context.md`](./context.md), que es la fuente de verdad. Este README es la guía de uso.

## Requisitos

- Node.js 20+
- Acceso al POS en `http://localhost:4200` (en el servidor, o desde tu máquina con túneles SSH: ver [Flujo Diario](#ejecución-local-conectada-al-servidor-flujo-diario))
- Archivo `.env` con credenciales SSO, autorización de supervisor y datos de prueba (ver [Configuración de credenciales](#configuración-de-credenciales-env))

## Reglas críticas de ejecución

1. **El POS debe verse como `http://localhost:4200` desde el navegador.** El SSO de Azure AD usa `redirect_uri=http://localhost:4200`; por eso se corre en el mismo servidor o con túneles SSH que mapean los puertos 4200 y 3000 a tu máquina (verificado, ver Flujo Diario). Apuntar a la IP del servidor rompe el retorno del login.
2. **`retries: 0`.** Cada caso mueve stock, caja y cupo de crédito reales. Un reintento duplicaría transacciones.
3. **Ejecución secuencial** (`fullyParallel: false`, `workers: 1`). La app mantiene estado global de caja.
4. **Precondición obligatoria:** con entregas de caja pendientes, Facturación responde *"Acceso denegado"*. `global-setup.ts` las libera antes de la suite.
5. **Las pruebas de crédito consumen cupo real** y no son repetibles sin reponerlo.
6. **La impresión se mockea** con `addInitScript` antes de navegar; sin impresora la app lanza *"Impresora no encontrada"*.

## Instalación

```bash
npm install
npx playwright install chromium
```

### Configuración de credenciales (`.env`)

Las credenciales y datos de prueba **no están en el código**: `tests/fixtures/dataset.ts` los lee de variables de entorno, y `playwright.config.ts` las carga desde un archivo `.env` (paquete `dotenv`). El `.env` **no se versiona** (está en `.gitignore`); la plantilla `.env.example` sí.

```bash
cp .env.example .env              # Linux / Git Bash
Copy-Item .env.example .env       # PowerShell
```

Completa el `.env` con los valores reales (pídelos al equipo QA):

| Variable | Para qué se usa | Obligatoria |
|---|---|---|
| `E2E_CENTRO_ESPERADO` | Modo de entorno: vacío = automático, con valor = estricto (ver [Gestión de entornos](#gestión-de-entornos-centros)) | No |
| `E2E_SSO_EMAIL`, `E2E_SSO_PASSWORD` | Login SSO de Azure AD | Sí |
| `E2E_SUPERVISOR_TRAMA` | Trama del lector de tarjeta del supervisor (con `%` inicial) | Sí |
| `E2E_SUPERVISOR_CLAVE` | Clave del supervisor (entrega de caja, entrega futura, reimpresión) | Sí |
| `E2E_SUPERVISOR_NOMBRE` | Nombre del supervisor | No (se toma de la trama) |
| `E2E_CODIGO_VENDEDOR` | Código de vendedor/asesor | Sí |
| `E2E_CEDULA_POOL` | Cédulas de clientes de prueba CLUB PYCCA, separadas por coma | Sí |
| `E2E_<centro>_OFERTA_CUPON`, `E2E_<centro>_OFERTA_CEDULA` | Oferta especial del centro (Caso 2), p.ej. `E2E_004_150_OFERTA_CUPON` | No (sin oferta, el Caso 2 se salta) |
| `E2E_<centro>_OFERTA_VIGENTE` | `true` habilita el Caso 2 en ese centro | No (vacío, el Caso 2 se salta) |
| `E2E_<centro>_CREDITO` | Cédulas con cupo de Crédito PYCCA en el centro (Caso 5), separadas por coma | No (vacío, el Caso 5 se salta) |
| `E2E_<centro>_RANGO_EFECTIVO` | Total del carrito de los Casos 3, 6 y 7 (`min-max`, < 2000) | No (vacío → `1000-1500`) |
| `E2E_TELEFONO_ENTREGA` | Teléfono de contacto de la entrega futura | No (hay uno de prueba por defecto) |
| `E2E_SEED` | Semilla de la aleatoriedad (SKUs, cédulas): repetir un rojo con el mismo carrito | No (vacío = al azar; cada corrida imprime la suya) |

Si falta una variable, el caso que la necesita falla con un mensaje explícito, por ejemplo: `Falta la variable E2E_SUPERVISOR_CLAVE en el .env. Copia .env.example a .env y complétala.`

### Gestión de entornos (centros)

La suite corre en **cualquier caja (centro)** que le asigne el POS, sin registrarla en el código:

1. `globalSetup` hace login, lee el encabezado del POS (`CENTRO 082-104`) y lo muestra en consola:
   ```
   [globalSetup] POS detectado: CENTRO 082-104 · modo automático
   [globalSetup] Usando datos de 082-104: pool general de 367 SKUs · oferta no vigente (Caso 2 se salta) · 0 cédulas con crédito (Caso 5 se salta)
   ```
2. Publica el centro en `process.env.CAJA_ACTUAL`. `dataset.ts` entrega a los tests el **pool general de SKUs** (`skuPool()`) y los datos del centro que salen del `.env` (`datosCaja()`: oferta, crédito y rango de efectivo).
3. Los casos que dependen de datos del centro se **saltan** con motivo en vez de fallar: el Caso 2 si el centro no tiene oferta vigente y el Caso 5 si no tiene cédulas con crédito. El salto se evalúa **antes del login** (`test.describe` + `test.skip(() => …)`), así que un caso saltado no abre el navegador. El motivo se ve en el HTML report.

#### SKUs: un pool general para todas las cajas

Los SKUs de `tests/fixtures/skus.json` (`SKU_POOL`) **no pertenecen a una caja**: son un pool general. Cada caja tiene su propio catálogo y stock, así que la suite resuelve en ejecución los SKUs que no le sirven:

| Situación | Dónde se detecta | Qué hace la suite |
|---|---|---|
| El SKU **no existe** en la caja | `InvoicePage.cargarCarrito`: la fila no aparece (modal *"Producto no encontrado"*) | Cierra el modal, **descarta** el SKU y lo **reemplaza** por otro del pool |
| El SKU **no tiene stock** | `InvoicePage.continuar`: modal *"Validación de saldo"* | Cierra el modal con *Cancelar* (**no solicita ajuste de inventario**), quita esos SKUs, los descarta, **repone** el carrito con el mismo rango de total y reintenta (hasta 3 rondas) |

Un SKU descartado no se vuelve a probar en toda la corrida. El log lo muestra:
```
[dataset] SKU Y05035 descartado en esta caja (no existe en la caja); quedan 366 en el pool
[InvoicePage.continuar] ronda 1: "Validación de saldo" → sin stock: M03781
```
El reemplazo por falta de stock solo aplica a carritos armados con `cargarCarritoConTope` (Casos 3, 5, 6 y 7). Un carrito que no se puede alterar (p.ej. la proforma del Caso 2) falla con un mensaje de dato en vez de cambiar sus ítems.

**Agregar SKUs:** se suman a `tests/fixtures/skus.json` (en cualquier grupo) y quedan disponibles para todas las cajas. Para ver qué SKUs del pool sirven en una caja concreta, usa `npm run explorar:skus` (ver [Herramientas de mantenimiento](#herramientas-de-mantenimiento-testsutils)).

`E2E_CENTRO_ESPERADO` define el modo:

| Valor | Modo | Comportamiento |
|---|---|---|
| vacío | **Automático** (recomendado) | Corre en cualquier centro que detecte el POS |
| `004-150` | **Estricto** | Exige ese centro. Si el POS muestra otro: *"El POS está en CENTRO 004-112 y la suite espera 004-150…"* |

**Oferta y crédito de un centro:** variables `E2E_<centro>_*` en `.env` (con su nombre en `.env.example`): `OFERTA_CUPON`, `OFERTA_CEDULA`, `OFERTA_VIGENTE=true` para habilitar el Caso 2 y `CREDITO` para el Caso 5. Las cédulas y cupones van en el `.env`, nunca en el código (son datos de clientes reales). Las cédulas con crédito suelen servir en cualquier centro, porque el cupo es del cliente: en 004-112 se usan las mismas de 004-150.

#### Carrito con tope (Casos 3, 5, 6 y 7)

**Rango de efectivo por centro.** Los Casos 3, 6 y 7 cobran en efectivo y acotan el carrito a $1,000–$1,500 (bajo el tope de $2,000 de D-07). En un centro con poco stock de artículos caros ese rango es inalcanzable (en 082-104 solo la familia Y tiene stock, unos $150 en total), así que se baja con `E2E_<centro>_RANGO_EFECTIVO=min-max` en el `.env` (decisión QA 2026-11-27). Sin la variable, el rango por defecto no cambia. El Caso 5 (crédito) usa su propio rango, $500–$1,000.

`InvoicePage.cargarCarritoConTope(min, max)` arma un carrito dentro de un rango sin conocer precios: agrega SKUs aleatorios del centro de a 1 unidad, lee el total real y quita el que se pasa del tope. **Si el pool se agota sin llegar al mínimo** (centro con pocos SKUs), sube la cantidad de un artículo ya cargado, empezando por el último, sin pasarse del tope; si el POS recorta la cantidad por stock, prueba con el anterior. Devuelve los items con su cantidad final:

```
[cargarCarritoConTope] pool agotado bajo $1000 → subir cantidades
[cargarCarritoConTope] Y10974 x23 (POS: x23) → total=$1002.69
```

> El `.env` también tiene que existir en el servidor `pos4-dev` si se corre allá. `sync.ps1` lo copia por SSH junto con el resto del proyecto.

Verificar que el POS responde:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:4200/login   # → 200
```

Chequeo de tipos (sin salida = OK):

```bash
npm run typecheck
```

## Ejecución

```bash
npm test                 # corre los 7 casos (modo serial: se detiene en el primer fallo)
npm run test:caso1       # un caso puntual (caso1 … caso7)
npm run caso -- "Caso 2:"  # lo mismo, pasando el filtro de título
npm run test:headed      # modo con UI
npm run report           # abre el HTML report: cada caso muestra sus pasos (test.step)
npm run explorar:skus    # utilidad: qué SKUs del pool sirven en la caja actual (no es un caso)
```

Todos los scripts de casos ejecutan antes `clean` (`tools/clean.mjs`), que **borra `evidencias/`**. Cada corrida imprime su semilla (`[dataset] semilla aleatoria N`); con `E2E_SEED=N` en el `.env` se repite el mismo carrito.

Ver una traza específica:

```bash
npx playwright show-trace evidencias/test-results/**/trace.zip
```

## Ejecución local conectada al servidor (Flujo Diario)

Un desarrollador o QA puede correr la suite **en su propia máquina** contra el POS de `pos4-dev`. El navegador corre en local y llega al POS a través de túneles SSH, que exponen el frontend (puerto 4200) y el backend (puerto 3000) como si estuvieran en `localhost`. El SSH solo se usa para los túneles: los comandos `npm` se ejecutan en la máquina local.

### 0. Acceso SSH por llave pública (una vez por máquina)

Los túneles usan el alias `pos4-dev` de tu `~/.ssh/config`. Cómo generar la llave, copiarla al servidor y crear el alias: **[`docs/acceso-ssh.md`](./docs/acceso-ssh.md)**.

### 1. Abrir los túneles (una vez por sesión)

```bash
ssh -fN -L 4200:localhost:4200 pos4-dev
ssh -fN -L 3000:localhost:3000 pos4-dev
```

### 2. Verificar que responden (ambos deben dar código HTTP 200)

```powershell
curl.exe -s -o NUL -w "%{http_code}\n" http://localhost:4200/login
curl.exe -s -o NUL -w "%{http_code}\n" http://localhost:3000/api/configuration/v1/pos
```

### 3. Ejecutar desde la raíz del proyecto local (ej. `C:\Users\achafla\Desktop\e2e`)

```bash
npm run test:caso6                # un caso, sin ventana (headless)
npm run test:caso6 -- --headed    # un caso, viendo el navegador
npm run test:headed               # los 7 casos, viendo el navegador
npm run report                    # ver reporte HTML con videos y traces
```

### ⚠️ Consideraciones importantes

- **No necesitas `sync.ps1` para correr en local**: el código que se ejecuta es tu código local, interactuando con el POS y la base de datos del servidor.
- **Si los túneles se caen** (suspensión de la PC, cambio de red), el test falla en el login. Verifica con los `curl` del paso 2. Si al reabrir dice *"Address already in use"*, mata los procesos en PowerShell con `Get-Process ssh | Stop-Process` y vuelve a abrirlos.
- **NUNCA corras al mismo tiempo en local y en el servidor** si ambos caen en la misma caja: se pisan los carritos y los pagos.
- **`npm test` y `npm run test:headed` usan modo serial** (se detienen en el primer fallo). Si el Caso 2 falla, los siguientes no se ejecutan. Para ver los 7, córrelos uno por uno con `npm run test:casoN` (o `for c in 1 2 3 4 5 6 7; do npx playwright test --project=chromium-pos -g "Caso $c:"; done`).
- **Son transacciones reales:** cada corrida mueve stock y el Caso 5 consume cupo de crédito.
- **El centro lo asigna el POS según la IP de la máquina** (hoy tu PC puede caer en `004-112` y el servidor en `004-150`). En modo automático la suite se adapta sola; ver [Gestión de entornos](#gestión-de-entornos-centros).
- Necesitas tu propio `.env` en la máquina local (ver [Configuración de credenciales](#configuración-de-credenciales-env)).

### Fallas del entorno que la suite tolera

El POS de desarrollo pierde conexión a ratos (`configuration/v1/connection-status → 500`, encabezado *"Fuera de línea"*). La suite reintenta en esos puntos y, si no se recupera, falla con un mensaje que dice qué revisar:

| Dónde | Síntoma | Qué hace la suite |
|---|---|---|
| Login (`LoginPage`) | Microsoft vacía la contraseña: *"Please enter your password"* | La reescribe y reintenta (3 veces) |
| Login (`LoginPage`) | El POS solo ofrece *"Iniciar Sesión Local"* (sin conexión a la nube) | Recarga `/login` (3 veces); luego falla pidiendo revisar red y túneles |
| Continuar a pago (`InvoicePage.continuar`) | *"No se pudo generar la transacción"* + *"Fuera de línea"* | Espera hasta 90 s a que vuelva en línea y reintenta (3 veces); la transacción fallida no queda registrada |
| Entrega futura (`DeliveryPage`) | El calendario de *"Fecha de entrega"* no se abre | Reintenta abrirlo; si el mes no tiene días habilitados, pasa al siguiente |

Si estos mensajes se repiten, el problema es del servidor, no de la suite. *"Target page, context or browser has been closed"* al arrancar significa que se cerró la ventana de Chromium (p. ej. en `--headed`); basta con volver a correr.

## Estructura (Page Object Model)

```
e2e/
├── playwright.config.ts        # workers:1, retries:0, video 'on', trace 'retain-on-failure', globalSetup
├── global-setup.ts             # login, detecta el centro (CAJA_ACTUAL) y abre la caja
├── tsconfig.json
├── package.json
├── context.md                  # RAG: fuente de verdad (selectores, trucos, estado, defectos)
├── CLAUDE.md                   # reglas no negociables para el asistente
├── docs/                       # ARQUITECTURA.md, PLANTILLA-CASO-NUEVO.md, generar-casos.md, acceso-ssh.md
├── tools/clean.mjs             # borra evidencias/ antes de cada corrida de casos
├── .env.example                # plantilla de credenciales (copiar a .env, que no se versiona)
├── sync.ps1                    # copia el proyecto al servidor pos4-dev por SSH
├── tests/
│   ├── pos-flujos-avanzados.spec.ts  # 7 casos (solo intención de negocio, pasos con test.step)
│   ├── fixtures/
│   │   ├── skus.json                 # pool GENERAL de SKUs (todas las cajas)
│   │   ├── centros.ts                # SKU_POOL + datos por centro desde .env (oferta, crédito, rango de efectivo)
│   │   ├── dataset.ts                # SOLO datos: datosCaja()/skuPool(), credenciales, DATOS_FIJOS, aleatoriedad sembrada
│   │   └── pos.fixture.ts            # test.extend con `pos`, loginPage, dashboardPage
│   ├── support/
│   │   └── dom.ts                    # utilidades DOM genéricas: clickCustom, clickJs, visibleEn, neutralizarOverlays, porTexto…
│   ├── utils/
│   │   └── explorar-skus.spec.ts     # proyecto "utilidades" (npm run explorar:skus)
│   └── pages/                        # Page Object Model — una clase por pantalla
│       ├── LoginPage.ts
│       ├── DashboardPage.ts
│       ├── InvoicePage.ts            # carrito + oferta especial + suspensión
│       ├── CargarFacturaDialog.ts
│       ├── DeliveryPage.ts           # entrega futura / Envío a
│       ├── PaymentPage.ts            # pago en efectivo
│       ├── SupervisorAuthDialog.ts
│       ├── SuspendedTxDialog.ts
│       ├── BoxOpeningPage.ts
│       ├── BoxDeliveryPage.ts
│       ├── PrintHistoryPage.ts
│       └── components/
│           ├── PersonSearchComponent.ts  # usado por Invoice y Delivery
│           └── CreditoPyccaForm.ts       # sub-formulario de PaymentPage
└── evidencias/                 # video, trace, screenshots, HTML report (generado)
```

### Patrón POM: cómo se usa

Los tests NO tocan selectores. Expresan intención de negocio contra Pages:

```ts
test('Caso 2: proforma oferta especial', async ({ pos }) => {
  const { invoice, page } = pos;
  const cargar = await invoice.abrirCargarFactura();
  const { cupon, cedula } = datosCaja().oferta!; // del centro actual (.env)
  await cargar.cargarOfertaEspecial(cupon, cedula);
  const pay = await invoice.continuar();
  await pay.pagarEnEfectivo();
});
```

El fixture `pos` (de `tests/fixtures/pos.fixture.ts`) hace automáticamente: mock de impresión → login SSO → liberar entregas de caja pendientes → abrir Facturación, y entrega las Pages ya listas (`{ page, dashboard, invoice }`).

Los modales se ubican por rol y título (`getByRole('dialog').filter(...)`), no por `.p-dialog`: en FE `pbd-9-sync-develop` varios modales ya no usan esa clase y su contenedor tiene id dinámico (`modal_dialog_id_*`).

Para añadir una pantalla nueva: crear una clase en `tests/pages/`, exponer sus selectores como campos privados y sus acciones como métodos públicos que devuelven la siguiente Page cuando corresponda.

## Casos cubiertos y defectos conocidos

Los 7 casos están en `tests/pos-flujos-avanzados.spec.ts`. Su **estado por entorno** (✅ / ❌ / ⏭) y la **lista de defectos D-01…D-08** viven en [`context.md` → Estado conocido](./context.md#estado-conocido), que es la fuente de verdad: no se duplican aquí.

| # | Caso | Cobra | Se salta si… |
|---|---|---|---|
| 1 | Suspensión única y recuperación unitaria | No | — |
| 2 | Proforma de Oferta Especial → factura | Efectivo | el centro no tiene `E2E_<centro>_OFERTA_VIGENTE=true` |
| 3 | Independencia cliente de facturación / persona de retiro | Efectivo | — |
| 4 | Autorización de supervisor con lector de tarjeta | No | — |
| 5 | Cuotas Crédito PYCCA: pantalla vs. documento | Crédito (consume cupo) | el centro no tiene `E2E_<centro>_CREDITO` |
| 6 | Venta en efectivo con cliente CLUB PYCCA | Efectivo | — |
| 7 | Venta con entrega futura + efectivo | Efectivo | — |

## Herramientas de mantenimiento (`tests/utils`)

Utilidades para preparar datos de prueba. **No son casos de negocio**: viven en el proyecto `utilidades` de `playwright.config.ts`, que solo existe con `--project=utilidades`, así que `npm test` y `npx playwright test` no las ejecutan. Se pueden borrar sin afectar la suite.

**`explorar-skus.spec.ts`**: reporta qué SKUs del pool general existen **y tienen stock** en la caja actual.

```bash
npm run explorar:skus
```

1. Hace login y entra a Facturación.
2. Prueba el pool en orden aleatorio, por lotes de 8. Por cada lote:
   1. vacía el carrito y agrega los 8 SKUs, anotando el precio de cada uno (cuánto sube el total);
   2. recarga la página y asigna un cliente: en FE 1.14.0 Continuar exige cliente con totales altos, y tras vaciar el buscador de cliente no responde hasta recargar (candidato D-08);
   3. pulsa Continuar: el POS responde con *"Validación de saldo"*, que lista los SKUs **sin** stock (si no aparece, todos tienen stock), y lo cierra con *Cancelar*. **No emite venta ni solicita ajuste.**
3. Se detiene al encontrar 15 con stock, vacía el carrito y los guarda en `evidencias/skus-<centro>.json`.

La suite **no la necesita** para correr en una caja nueva (descarta y reemplaza sola los SKUs que no sirven). Úsala para medir la cobertura del pool en una caja antes de una corrida, por ejemplo para decidir el `E2E_<centro>_RANGO_EFECTIVO`.

## Trucos no obvios

Las reglas de interacción con PrimeNG (swipe de supervisor, `p-select`, `p-inputnumber`, `lib-button`, modales sin `.p-dialog`, secuencia de pago, modales de 1.13.0/1.14.0) viven en [`context.md` → Trucos no obvios](./context.md#trucos-no-obvios) y en `CLAUDE.md` §5.

## Generar casos nuevos

Cómo usar `context.md` como base de conocimiento (RAG) y el MCP de Playwright para escribir casos nuevos: **[`docs/generar-casos.md`](./docs/generar-casos.md)**. Prompt listo para copiar: [`docs/PLANTILLA-CASO-NUEVO.md`](./docs/PLANTILLA-CASO-NUEVO.md). Arquitectura y guía de modificación: [`docs/ARQUITECTURA.md`](./docs/ARQUITECTURA.md).

## Evidencias

Cada corrida genera en `./evidencias/`:

- `test-results/<caso>/video.webm` — **video de cada prueba, pase o falle** (`video: 'on'`).
- `test-results/<caso>/trace.zip` y `test-failed-1.png` — trace y screenshot automático, **solo cuando la prueba falla** (`trace: 'retain-on-failure'`, `screenshot: 'only-on-failure'`).
- `evidencias/casoN-*.png` — capturas de pasos que toma el propio spec con `evidencia()` (`tests/support/dom.ts`); se generan siempre.
- `html-report/` — reporte HTML navegable con los videos adjuntos (`npm run report`).
- `resultados.json` — reporte JSON consolidado.

> Cada `npm test` / `npm run test:casoN` ejecuta primero `clean` (también disponible como `npm run clean`), que **borra todas las evidencias de la corrida anterior**: `test-results/` (videos, traces), `html-report/` y las capturas `evidencias/*.png`. Así `evidencias/` siempre refleja solo la última corrida. Si necesitas conservar algo, cópialo fuera de `evidencias/` antes de volver a correr.

Este directorio está en `.gitignore` y no se versiona.
