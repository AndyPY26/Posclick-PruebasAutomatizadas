# Operación de la suite — detalle

> Detalle operativo que salió del `README.md` (2026-12-10) para mantenerlo corto: cómo se
> adapta la suite a cada caja, qué tolera del entorno y las utilidades de datos. Las reglas
> y el flujo general están en el [`README.md`](../README.md); selectores, trucos y estado de
> cada caso, en [`context.md`](../context.md).

1. [Gestión de entornos (centros)](#1-gestión-de-entornos-centros)
2. [Consideraciones al correr en local](#2-consideraciones-al-correr-en-local)
3. [Fallas del entorno que la suite tolera](#3-fallas-del-entorno-que-la-suite-tolera)
4. [Herramientas de mantenimiento (`tests/utils`)](#4-herramientas-de-mantenimiento-testsutils)

## 1. Gestión de entornos (centros)

La suite corre en **cualquier caja (centro)** que le asigne el POS, sin registrarla en el código:

1. `globalSetup` hace login, lee el encabezado del POS (`CENTRO 082-104`) y lo muestra en consola:
   ```
   [globalSetup] POS detectado: CENTRO 082-104 · modo automático
   [globalSetup] Usando datos de 082-104: pool general de 367 SKUs · efectivo $1000–$1500 · 1 ofertas a verificar · 0 cédulas con crédito (Caso 5 se salta)
   [oferta] ****12/******1234 (E2E_OFERTA_POOL #1) → HTTP 404: no existe o vencida
   [globalSetup] Oferta especial: ninguna oferta válida en esta caja (****12 HTTP 404) → el Caso 2 se salta
   ```
2. Publica el centro en `process.env.CAJA_ACTUAL`. `dataset.ts` entrega a los tests el **pool general de SKUs** (`skuPool()`) y los datos del centro que salen del `.env` (`datosCaja()`: oferta, crédito y rango de efectivo).
3. Los casos que dependen de datos del centro se **saltan** con motivo en vez de fallar: el Caso 2 si ninguna oferta especial de `.env` es válida en la caja (`globalSetup` la consulta al POS)  y el Caso 5 si no tiene cédulas con crédito. El salto se evalúa **antes del login** (`test.describe` + `test.skip(() => …)`), así que un caso saltado no abre el navegador. El motivo se ve en el HTML report.

### 1.1 SKUs: un pool general para todas las cajas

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

**Agregar SKUs:** se suman a `tests/fixtures/skus.json` (en cualquier grupo) y quedan disponibles para todas las cajas. Para ver qué SKUs del pool sirven en una caja concreta, usa `npm run explorar:skus` (ver [§4](#4-herramientas-de-mantenimiento-testsutils)).

`E2E_CENTRO_ESPERADO` define el modo:

| Valor | Modo | Comportamiento |
|---|---|---|
| vacío | **Automático** (recomendado) | Corre en cualquier centro que detecte el POS |
| `004-150` | **Estricto** | Exige ese centro. Si el POS muestra otro: *"El POS está en CENTRO 004-112 y la suite espera 004-150…"* |

**Crédito del Caso 5, para todas las cajas:** `E2E_CREDITO_POOL=cedula,cedula` (el cupo es del cliente; el caso revisa cada cédula en pantalla y usa la de mayor cupo). Las antiguas `E2E_<centro>_CREDITO` ya no se leen. **Ofertas del Caso 2, para todas las cajas:** `E2E_OFERTA_POOL=autorizacion:cedula,autorizacion:cedula`. `globalSetup` las consulta al POS en la caja detectada (`GET /api/offers/v1/special-offer?accessToken=<autorización>&customerId=<cédula>`, solo lectura: no carga la proforma) y usa la primera que responda 2xx; con 404 la descarta. Las antiguas `E2E_<centro>_OFERTA_CUPON/_CEDULA/_VIGENTE` ya no se leen. Las cédulas y cupones van en el `.env`, nunca en el código (son datos de clientes reales).

### 1.2 Carrito con tope (Casos 3, 5, 6 y 7)

**Rango de efectivo.** Los Casos 3, 6 y 7 cobran en efectivo y acotan el carrito al rango general `E2E_RANGO_EFECTIVO=min-max` (enteros, sin separador de miles; vacío → $1,000–$1,500, bajo el tope de $2,000 de D-07). Vale para todas las cajas (decisión QA 2026-12-14; antes `E2E_<centro>_RANGO_EFECTIVO`, que ya no se lee). En una caja con poco stock de artículos caros (082-104: unos $150 en total) ese rango es inalcanzable y esos casos fallan con "No se pudo armar un carrito entre $X y $Y". El Caso 5 (crédito) usa su propio rango, $500–$1,000.

`InvoicePage.cargarCarritoConTope(min, max)` (algoritmo en `tests/support/carrito-con-tope.ts` desde 2026-12-21) arma un carrito dentro de un rango sin conocer precios: agrega SKUs aleatorios del centro de a 1 unidad, lee el total real y quita el que se pasa del tope. **Si el pool se agota sin llegar al mínimo** (centro con pocos SKUs), sube la cantidad de los artículos ya cargados con precio conocido, del más caro al más barato, sin pedir más unidades de las que informó `validate-stock` y sin pasarse del tope; si uno llega a su máximo sin alcanzar el mínimo, sigue con el próximo (desde 2026-12-18, `416647a`). Devuelve los items con su cantidad final:

```
[cargarCarritoConTope] pool agotado bajo $1000 → subir cantidades
[cargarCarritoConTope] Y10974 x23 (POS: x23) → total=$1002.69
```

## 2. Consideraciones al correr en local

- **No necesitas `sync.ps1` para correr en local**: el código que se ejecuta es tu código local, interactuando con el POS y la base de datos del servidor.
- **Si los túneles se caen** (suspensión de la PC, cambio de red), el test falla en el login. Verifica con los `curl` del paso 2. Si al reabrir dice *"Address already in use"*, mata los procesos en PowerShell con `Get-Process ssh | Stop-Process` y vuelve a abrirlos.
- **NUNCA corras al mismo tiempo en local y en el servidor** si ambos caen en la misma caja: se pisan los carritos y los pagos.
- **`npm test` y `npm run test:headed` usan modo serial** (se detienen en el primer fallo). Si el Caso 2 falla, los siguientes no se ejecutan. Para ver los 7, córrelos uno por uno con `npm run test:casoN` (o `for c in 1 2 3 4 5 6 7; do npx playwright test --project=chromium-pos -g "Caso $c:"; done`).
- **Son transacciones reales:** cada corrida mueve stock y el Caso 5 consume cupo de crédito.
- **El centro lo asigna el POS según la IP de la máquina** (hoy tu PC puede caer en `004-112` y el servidor en `004-150`). En modo automático la suite se adapta sola; ver [§1](#1-gestión-de-entornos-centros).
- Necesitas tu propio `.env` en la máquina local (ver [README §5](../README.md#5-instalación-y-configuración)).

## 3. Fallas del entorno que la suite tolera

El POS de desarrollo pierde conexión a ratos (`configuration/v1/connection-status → 500`, encabezado *"Fuera de línea"*). La suite reintenta en esos puntos y, si no se recupera, falla con un mensaje que dice qué revisar:

| Dónde | Síntoma | Qué hace la suite |
|---|---|---|
| Login (`LoginPage`) | Microsoft vacía la contraseña: *"Please enter your password"* | La reescribe y reintenta (3 veces) |
| Login (`LoginPage`) | El POS solo ofrece *"Iniciar Sesión Local"* (sin conexión a la nube) | Recarga `/login` (3 veces); luego falla pidiendo revisar red y túneles |
| Continuar a pago (`InvoicePage.continuar`) | *"No se pudo generar la transacción"* + *"Fuera de línea"* | Espera hasta 90 s a que vuelva en línea y reintenta (3 intentos en total). Con el POS **en línea** (p. ej. 500 `DB_CONN_ERROR`) **no reintenta**: falla al primer intento con el mensaje del backend, porque reenviar la venta podría duplicarla (`transactionId` vacío, no idempotente). Pendiente de confirmar con backend si un POST fallido deja algo registrado |
| Entrega futura (`DeliveryPage`) | El calendario de *"Fecha de entrega"* no se abre | Reintenta abrirlo; si el mes no tiene días habilitados, pasa al siguiente |

Si estos mensajes se repiten, el problema es del servidor, no de la suite. *"Target page, context or browser has been closed"* al arrancar significa que se cerró la ventana de Chromium (p. ej. en `--headed`); basta con volver a correr.

## 4. Herramientas de mantenimiento (`tests/utils`)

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

La suite **no la necesita** para correr en una caja nueva (descarta y reemplaza sola los SKUs que no sirven). Úsala para medir la cobertura del pool en una caja antes de una corrida, por ejemplo para saber si alcanza el `E2E_RANGO_EFECTIVO`.
