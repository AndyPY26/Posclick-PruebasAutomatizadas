# Context — Suite E2E POSCLICK

> Base de conocimiento (RAG) de la suite. Las reglas que no se negocian están en `CLAUDE.md`; acá vive el detalle.
> **Reorganizado el 2026-12-18** por secciones y con tablas, sin borrar historial: lo obsoleto sigue tachado con su fecha.

**Índice:** 1. Entornos y acceso · 2. Reglas críticas · 3. Estructura (POM) · 4. Comandos · 5. Datos de prueba · 6. Selectores clave · 7. Trucos no obvios · 8. Notas por versión de FE y entorno · 9. Estado conocido (resumen por caja · **Defectos** · corridas por fecha)

App: `http://localhost:4200` · la caja se **detecta en cada corrida** (`CAJA_ACTUAL`, ver Datos de prueba).

## Entornos y acceso

| Período | Máquina (túnel) | Centro / caja | FE / BE | Nota |
|---|---|---|---|---|
| hasta 2026-10-15 | `pos4-dev` | 004-112 | `1.12.0-rc.5` / `1.12.0-rc.3` | Los selectores mapeados en rc.5 siguen vigentes en 1.13.0 salvo lo indicado en "Resumen de pago" |
| 2026-10-16 | `pos4-dev` | 004-150 | `1.13.0` / `1.13.0` | — |
| 2026-10-19 → 27 | `pos4-dev` | 004-150 / 004-112 | `pbd-9-sync-develop` / `unknown` (verificado 2026-10-27) | El centro lo asigna el POS según la IP y cambia entre 004-150 y 004-112: por eso la suite es agnóstica al centro (ver "Datos de prueba") |
| 2026-11-27 | no registrado | 082-104 (Polipapel) | `1.14.0` / `1.14.0` | Recorrido MCP de los 7 casos (ver §FE 1.14.0) |
| 2026-12-01 y 2026-12-11 | no registrado | 004-126 | `1.14.0` / `1.14.0` | Asignada por IP |
| 2026-12-16 → 17 | `pos4-touch` | 082-101 (Polipapel) | `p-a-data` / `p-a-data` (sin versión) | Ver §Entorno `pos4-touch` |

> Al cambiar de caja, un carrito abierto con la caja anterior falla con *"El id de la transacción no corresponde al posId/transaccionType"*: vaciarlo y empezar de nuevo.

**Acceso desde Windows:** túnel SSH a `pos4-dev` con los dos puertos (frontend + backend):
`ssh -fN -L 4200:localhost:4200 pos4-dev` y `ssh -fN -L 3000:localhost:3000 pos4-dev`. Sin el 3000 la app queda en blanco (`/api/configuration/v1/pos` falla). Si `curl` cuelga, matar los `ssh` zombis y relanzar.
Para `pos4-touch`, el mismo esquema: `ssh -fN -L 4200:localhost:4200 pos4-touch` y `ssh -fN -L 3000:localhost:3000 pos4-touch` (2026-12-16).

## Reglas críticas

1. **El navegador debe correr en la misma máquina que la app.** El SSO usa `redirect_uri=http://localhost:4200`; con navegador remoto o túnel el retorno de sesión falla (~85%).
2. **`retries: 0`.** Cada caso mueve stock, caja y cupo de crédito reales. Un reintento duplica transacciones.
3. **Ejecución secuencial** (`fullyParallel: false`, `workers: 1`). La app tiene estado global de caja.
4. **Precondición obligatoria:** con entregas de caja pendientes, Facturación responde *"Acceso denegado"*. `global-setup.ts` las libera.
5. **Las pruebas de crédito consumen cupo real** y no son repetibles sin reponerlo.
6. **Mockear impresión** con `addInitScript` antes de navegar; sin impresora la app lanza *"Impresora no encontrada"* (ignorable).
7. **Cédulas, cupones y credenciales solo en `.env`** (no versionado). En logs, las cédulas van enmascaradas (`******1234`).
8. **Casos que dependen de datos del centro se saltan antes de los fixtures:** `test.describe(() => { test.skip(() => condición, motivo); test(...) })`. Un `test.skip` dentro del cuerpo corre después del fixture `pos` (login, caja) y puede fallar ahí aunque el caso debiera saltarse.

## Estructura (POM)

```
e2e/
├── playwright.config.ts   # workers:1, retries:0, video 'on', trace 'retain-on-failure', globalSetup
├── global-setup.ts        # login, detecta el centro (CAJA_ACTUAL), abre la caja, verifica E2E_OFERTA_POOL (desde 2026-12-14)
├── tsconfig.json
├── package.json
├── tools/clean.mjs        # borra la evidencia de todas las corridas (solo con npm run clean)
├── docs/                  # ARQUITECTURA.md, OPERACION.md, CASOS-NUEVOS.md, acceso-ssh.md
├── tests/
│   ├── pos-flujos-avanzados.spec.ts   # 7 casos (solo intención de negocio, pasos con test.step)
│   ├── fixtures/
│   │   ├── centros.ts                 # SKU_POOL (de skus.json); pools generales de oferta y crédito y rango de efectivo general, desde .env
│   │   ├── skus.json                  # pool GENERAL de SKUs (todas las cajas)
│   │   ├── dataset.ts                 # SOLO datos: datosCaja()/skuPool(), credenciales, DATOS_FIJOS, aleatorio() sembrado
│   │   └── pos.fixture.ts             # test.extend con `pos`
│   ├── support/
│   │   ├── dom.ts                     # utilidades DOM genéricas: clickCustom, clickJs, visibleEn, neutralizarOverlays, porTexto…
│   │   ├── sesion-api.ts              # copia la sesión (Authorization, posId…) de las llamadas del front (desde 2026-12-14)
│   │   ├── stock.ts                   # consulta validate-stock por adelantado y registra SKUs sin stock
│   │   └── oferta.ts                  # verifica E2E_OFERTA_POOL con GET special-offer en globalSetup (desde 2026-12-14)
│   ├── utils/
│   │   └── explorar-skus.spec.ts      # proyecto "utilidades": qué SKUs del pool sirven en la caja actual (no es un caso)
│   └── pages/                         # Page Object Model
│       ├── LoginPage.ts
│       ├── DashboardPage.ts
│       ├── InvoicePage.ts
│       ├── CargarFacturaDialog.ts
│       ├── DeliveryPage.ts
│       ├── PaymentPage.ts
│       ├── SupervisorAuthDialog.ts
│       ├── SuspendedTxDialog.ts
│       ├── BoxDeliveryPage.ts
│       ├── BoxOpeningPage.ts
│       ├── PrintHistoryPage.ts
│       └── components/
│           ├── PersonSearchComponent.ts
│           └── CreditoPyccaForm.ts    # sub-formulario de PaymentPage (desde 2026-11-27)
└── evidencias/corridas/   # una carpeta por corrida: video, trace, capturas, reporte (generado)
```

**Patrón:** los tests consumen Pages (`invoice.cargarCarrito(...)`), no selectores. Los selectores viven DENTRO de la clase correspondiente. Al agregar un caso nuevo: si cae en una pantalla existente, nuevo método en la Page; si cae en una pantalla nueva, nueva clase bajo `tests/pages/`.

## Comandos

```bash
cd /home/sistemas/POS4/pycca-dockerized-solution/e2e

npm install
npx playwright install chromium
npx tsc --noEmit                    # sin salida = OK
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:4200/login   # → 200

npm test                            # los 7 casos (modo serial: se detiene en el primer fallo)
npm run test:caso2                  # uno (caso1…caso7); equivale a npm run caso -- "Caso 2:"
# Suite completa sin cortar en el primer fallo (uno por uno):
for c in 1 2 3 4 5 6 7; do npx playwright test --project=chromium-pos -g "Caso $c:"; done
npm run test:headed
npm run report                      # HTML de la última corrida (npm run report -- <fecha_hora> para otra)
npm run clean                       # borra la evidencia de todas las corridas (ya no corre sola)
npm run explorar:skus               # proyecto "utilidades": qué SKUs del pool sirven en la caja actual → evidencias/skus-<centro>.json
# Repetir un rojo con el mismo carrito: E2E_SEED=<semilla que imprimió la corrida> en el .env
npx playwright show-trace evidencias/corridas/<fecha_hora>/test-results/**/trace.zip
```

## Datos de prueba

Los valores reales viven en `.env` (no versionado; plantilla en `.env.example`) y se leen desde `tests/fixtures/dataset.ts` (`CREDENCIALES`, `cedulaPool()`). **No escribir valores reales en este archivo.**

| Dato | Variable de entorno | Nota |
|---|---|---|
| Centro | `E2E_CENTRO_ESPERADO` (vacío = automático, valor = estricto) | `globalSetup` lee el encabezado `CENTRO xxx-xxx` y lo publica en `process.env.CAJA_ACTUAL`. 2026-10-19: una corrida local cayó en `004-112` y el Caso 1 falló con el pool de 004-150 (Y05035 inexistente; M03781 y Y10974 se perdieron al recuperar la suspendida). 2026-10-26: el pool de 004-112 sumaba $749 (< $1,000 de los casos en efectivo); `npm run explorar:skus` cosechó 15 SKUs más desde el pool de 004-150 → 25 SKUs. **2026-11-27:** vale cualquier centro, sin registrarlo en código; los SKUs son un pool general (`SKU_POOL`, leído de `tests/fixtures/skus.json`, 367 = 004-150 + 004-112) y los inservibles en la caja se descartan y reemplazan en ejecución (`skuPool()` / `descartarSku()` en `dataset.ts`). Visto 082-104 (Polipapel, FE 1.14.0): O22652 existe |
| SSO | `E2E_SSO_EMAIL` / `E2E_SSO_PASSWORD` | Usuario de Azure AD de QA |
| Supervisor (trama lector) | `E2E_SUPERVISOR_TRAMA` | Formato `%<tarjeta>;<id>;<NOMBRE>` + Enter |
| Clave supervisor | `E2E_SUPERVISOR_CLAVE` | Entrega de caja, entrega futura, reimpresión |
| Nombre supervisor | `E2E_SUPERVISOR_NOMBRE` | Opcional, por defecto el 3.er campo de la trama |
| Código vendedor | `E2E_CODIGO_VENDEDOR` | — |
| Rango de efectivo | `E2E_RANGO_EFECTIVO` (`min-max`, enteros sin separador de miles, < 2000; general para todas las cajas, decisión QA 2026-12-14). ~~`E2E_<centro>_RANGO_EFECTIVO`~~ (2026-11-27 → 2026-12-14; ya no se lee) | Casos 3, 6, 7. Vacío → $1,000–$1,500. `1.000-1.500` se rechaza al arrancar (antes se leía como $1.00–$1.50). Ojo: en 082-104 (~$150 de stock) un rango alto no se alcanza y esos casos fallan al armar el carrito. **No es por caja:** al cambiar de centro hay que ajustarla a mano en el `.env`. **Antes de elegir el rango**, mirar el conteo `[cargarCarritoConTope] stock en esta caja: N de 367` de la última corrida en ese centro y dejar el mínimo por debajo de lo que suma ese stock a 1 u. por SKU (ver §Entorno `pos4-touch`, viñeta de stock en 082-101: 2026-12-17 → $80–$90). **El Caso 5 no la usa:** su carrito va fijo a $500–$1,000 en `tests/pos-flujos-avanzados.spec.ts:281`, así que bajar esta variable no lo destraba en centros con poco stock (2026-12-17, 082-101: ❌ DATO). Historial: decisión QA 2026-11-27 (opción c) lo bajaba solo en 082-104 |
| Teléfono entrega / semilla | `E2E_TELEFONO_ENTREGA`, `E2E_SEED` (opcionales) | `DATOS_FIJOS.telefonoEntrega` y `aleatorio()` en `dataset.ts`; la semilla se imprime en cada corrida |
| Oferta Especial | `E2E_OFERTA_POOL` = `autorizacion:cedula,autorizacion:cedula` (pool general, todas las cajas; desde 2026-12-14). ~~`E2E_<centro>_OFERTA_CUPON` + `_OFERTA_CEDULA` + `_OFERTA_VIGENTE`~~ (2026-11-27 → 2026-12-14; ya no se leen) | `globalSetup` consulta cada par con `GET /api/offers/v1/special-offer` en la caja detectada (solo lectura) y publica la primera 2xx en `E2E_OFERTA_VERIFICADA`; si ninguna sirve, el Caso 2 se salta antes del login con el motivo en `[globalSetup] Oferta especial: …`. La vigencia ya no se declara. Un par mal escrito falla al arrancar. Historial: B**** **vencida en 004-150** (404 desde 2026-10-16); H**** en 004-112 sin validar. **Sin verificar aún:** la respuesta con una oferta válida (se asume 2xx) y si la oferta se consume al facturar |
| Clientes de prueba | `E2E_CEDULA_POOL` | Cédulas CLUB PYCCA separadas por coma (Casos 3, 5, 6, 7) |
| Crédito PYCCA | `E2E_CREDITO_POOL` = `cedula,cedula` (pool general, todas las cajas; desde 2026-12-14). ~~`E2E_<centro>_CREDITO`~~ (hasta 2026-12-14; ya no se lee) | Vacío → el Caso 5 se salta antes del login; con cédulas, el caso revisa el cupo de cada una en pantalla y usa la de mayor cupo. Consume cupo real. El cupo es del cliente, no del centro: las 3 cédulas de 004-150 (confirmadas 2026-10-16) también tienen cupo en 004-112 (2026-10-26: $3,400 / $2,521.58 / $2,433.23) |

**Dataset ampliado (2026-10):** ~~el pool de SKUs de 004-150 crece de 32 → ~290 (familias O, D, M, L, A, Y; hoy en `centros.ts`). 004-112 tiene 25 (10 de la corrida del 2026-10-19 + 15 cosechados el 2026-10-26).~~ (2026-11-27: pools por centro reemplazados por un pool general de 367 SKUs, ver Datos de prueba). `E2E_CEDULA_POOL` crece de 24 → 33 incluyendo lote CLUB PYCCA - CREDITO con cédulas reales de clientes con tarjeta de crédito activa.

## Selectores clave (ubicación en POM)

Los selectores viven como campos privados de la Page correspondiente. Mapa rápido para saber dónde editar al cambiar el DOM:

| Selector | Vive en |
|---|---|
| `#mf_sale_product_list_table_suspended_sales_transaction` (suspender) | `InvoicePage.ts` |
| `#mf_prod_search_product_list_table_recover_suspended_sales_transactions` | `InvoicePage.ts` |
| `#mf_prod_search_product_list_table_find_invoice` (lupa → *Cargar factura*) | `InvoicePage.ts` |
| `#mf_sale_product_list_table_future_delivery` (entrega a futuro) | `InvoicePage.ts` |
| `#mf_person_customer_search_*` (persona) | `components/PersonSearchComponent.ts` |
| `#admin_authorization_card_scan_input` / `_pass_input` | `SupervisorAuthDialog.ts` |
| `#mf_pay_pycca_direct_credit_form_*` (crédito PYCCA) | `components/CreditoPyccaForm.ts` (antes dentro de `PaymentPage.ts`) |
| `p-panel.custom-panel-dashboard` filtrado por título + `button:has-text("IR")` (dashboard) | `DashboardPage.ts` |
| `input[placeholder="Ej: 123456"]`, `Ej: 1234567890` (oferta especial) | `CargarFacturaDialog.ts` |
| `#mf_sale_delivery_product_list_table_quantity_delivery_input_${sku}` | `DeliveryPage.ts` |
| `#mf_product_search_product_input` (buscador SKU) | `InvoicePage.ts` |
| `#mf_sale_button_accept` ("Continuar") / `#mf_sale_button_cancel` ("Regresar") | `InvoicePage.ts` |
| `#valueToPay input` (el id es del wrapper `p-inputnumber`) | `PaymentPage.ts` |
| `#button_agregar`, `[id="button_actions.continue"]` | `PaymentPage.ts` |
| `button.p-button-success:has-text("Procesar")` (modal "Procesando Pago") | `PaymentPage.ts` |
| `#mf_payment_methods_list_item_N` / `label[for=checkN]` (1=EFECTIVO, 5=CREDITO PYCCA) | `PaymentPage.ts` |
| `input#receivedAmount`, `input#paymentAmount`, `[id="button_actions.accept"]` (registro de efectivo) | `PaymentPage.ts` |
| `#mf_pay_recorded_payments_table_row_0_amount` (monto del pago registrado) | `PaymentPage.ts` (`CreditoPyccaForm`) |
| `table:has-text("Tienda Destino")` (tiendas con inventario) + `.p-inputnumber-increment-button` | `DeliveryPage.ts` |
| `#mf_sale_invoice_finder_invoice_document_type_select` (toggle Post Venta / Oferta Especial), `[id="button_invoice-finder.find-button"]` | `CargarFacturaDialog.ts` |
| `#mf_sale_product_list_table_quantity_${sku} input` (cantidad en el carrito; **es `p-inputnumber`** pero `fill` + Tab sí recalcula el total: verificado 2026-11-27, FE 1.14.0, CENTRO 082-104. El id se repite en `td`, `p-inputnumber` e `input`: no usar `#id` solo) | `InvoicePage.ts` |
| `getByRole('dialog').filter({ hasText: título })` (modales "Actualización de datos…", "Captaciones de seguros") | `PaymentPage.ts` (`cerrarModalSiAplica`) |
| `getByRole('dialog')` + heading "No se pudo generar la transacción", `getByText('Fuera de línea')` | `InvoicePage.ts` (`continuar`) |
| `button[aria-label="Elige fecha"]`, `span.p-datepicker-day:not(.p-disabled)`, `.p-datepicker-next-button` | `DeliveryPage.ts` (`elegirFechaEntrega`) |
| `#referencePhone` (teléfono de la entrega futura; antes `input[placeholder="09xxxxxxxx"]`; verificado con MCP 2026-12-16, 082-101) | `DeliveryPage.ts` |
| `#loader-custom-description` ("Por favor, espere..."), botón "Iniciar Sesión Local" | `LoginPage.ts` (`clickBotonSSO`) |
| `button:has-text("Aperturar caja")` + respuesta de `POST /api/pos/v1/open` (motivo del rechazo) | `BoxOpeningPage.ts` |
| `#mf_posop_box_delivery_*` (entrega de caja) | `BoxDeliveryPage.ts` |
| Mapeados en exploración, **aún no en el POM**: `#mf_posop_box_opening_button button` (id estable para "Aperturar caja"), `#mf_posop_cash_reserves_modal_button_cancel` / `_cash_reserves` (modal "Fondos de efectivo"), `#mf_ap_update` ("Actualizar configuraciones"), `#mf_shared_online` | — |

## Trucos no obvios

Agrupados por tema. Cada viñeta conserva su versión de FE y su fecha.

### Interacción con PrimeNG y el DOM

- **Dropdowns PrimeNG:** click en trigger → `ArrowDown` → `Enter`, **sin interrupciones** (un screenshot intermedio cierra el overlay). En `/pay` (1.13.0) el layout del panel derecho **intercepta el click** de los `p-select` de Crédito PYCCA: abrir con foco en `[role=combobox]` + Enter y elegir la opción con click DOM.
- **Contadores `p-inputnumber` (1.13.0):** en estos campos `fill()` cambia el texto pero NO el model de Angular: entrega futura (Entrega y Cantidad por tienda), Recibido del registro de efectivo y Valor a pagar de crédito. Usar el botón `.p-inputnumber-increment-button` + Tab, o `pressSequentially`. **No es regla de todo `p-inputnumber`:** la cantidad del carrito también lo es y ahí `fill('3')` + Tab sí actualiza el model (2026-11-27, FE 1.14.0, CENTRO 082-104: $8.99 → $26.97, `ng-pristine` → false, `POST /api/offers/v1/validate`).
- **Wrappers `lib-button` / `p-button` (rc.5):** `el.click()` sobre el custom element NO dispara el ngClick. Hay que clickear el `<button>` interno (helper único `clickCustom`, en `tests/support/dom.ts` desde el 2026-11-27 — antes en `tests/fixtures/dataset.ts` desde el 2026-10-29; antes estaba duplicado como `clickCustom`/`jsClick`/`clickInterno` en 4 clases). Afecta: suspender, entrega futura, recuperar suspendida, lupa cargar factura, buscar cliente, Agregar, Continuar de `/pay`.
- **Botones duplicados:** en `/invoice` y `/pay` hay un "Continuar" disabled en el header; `button:has-text("Continuar").first()` lo toma. Usar siempre los ids.

### Navegación, dashboard y carrito

- **Ofertas Especiales** no es módulo del dashboard: lupa → "Cargar factura" → pestaña "Oferta Especial".
- **Suspender / Entrega futura** solo se renderizan con ≥1 producto en el carrito.
- **Dashboard rc.5:** 16 módulos (nuevos: Abonos y Crédito Pycca, Cambio y devolución, Reverso de Abono). Ya no se usan `nth`: desde el 2026-10-29 `DashboardPage` ubica cada tarjeta por su título visible, así que un alta o reordenamiento de módulos ya no mueve la navegación.
- **"Factura en curso":** si un run aborta con carrito abierto, el dashboard bloquea Apertura con ese modal. Ir a Facturación → Regresar → "Sí, eliminar".

### Cliente

- **Cambiar cliente:** primero `clear_button`; si hay uno asignado el campo de búsqueda no existe.
- **"Envío a"** (`/pos-ui/delivery`) = persona de retiro; usa el mismo componente que el cliente de facturación.
- **Buscador de persona en `/delivery`:** coexisten dos instancias con los mismos ids (facturación oculta + "Envío a"). Filtrar con `:visible`. `#mf_person_customer_search_add_button` = **agregar cliente nuevo**, no limpiar.
- **"Descuentos disponibles para el cliente" (1.13.0):** al asignar un cliente con descuento permanente/colaborador sale un modal informativo (tabla forma de pago / % / descripción) con solo "Aceptar". Si no se acepta, la asignación no se completa y "Continuar" del carrito queda deshabilitado. Lo cierra `PersonSearchComponent.cerrarDescuentosClienteSiAplica()` (también se llama en `InvoicePage.continuar()`).

### Supervisor e impresión

- **Swipe de supervisor:** escribir en el input *oculto* (el visible es `readonly`), con prefijo `%` y `\n` final, luego Enter. Sin el `%` → *"Formulario incompleto: cardNumber, frameData"*.
- **Reimpresión (D-01, 1.13.0):** "No hay documentos para imprimir" es un aviso **efímero** (pocos segundos tras la autorización); `PrintHistoryPage` lo escucha mientras autoriza (`sinDocumentosVisto`).
- **No verificable aquí:** contenido de documentos impresos (sin impresora ni preview).

### Entrega futura

- **Entrega futura (1.13.0):** (1) en el panel izquierdo subir "Entrega" del SKU con **+** y Tab → `POST /api/product/v1/check-inventory`; (2) la tabla "Productos disponibles" (Tienda · Ciudad · Inventario · Cantidad · Tienda Destino) lista tiendas con stock: subir "Cantidad" de una con **+** y Tab; (3) "Movimiento de unidades → Total Unidades" sube (la etiqueta y el número son nodos hermanos). Sin stock, la tabla dice "No se encontraron tiendas.".

### Oferta especial

- **Cargar factura → Oferta Especial:** es un toggle (`p-togglebutton`); "Post Venta" viene activo por defecto y un segundo click desactiva la opción elegida. Campos: "Número de autorización" (`Ej: 123456`) y "Número de documento" (`Ej: 1234567890`). Consulta `GET /api/offers/v1/special-offer?accessToken=…&customerId=…`; si no existe: aviso "Advertencia – No se encontraron datos.". **Parámetros (verificado con MCP 2026-12-14):** `accessToken` = Número de autorización (alfanumérico) y `customerId` = Número de documento. Con datos inexistentes responde **404** `{code: "NOT_FOUND", message: "No se encontraron datos.", cause: {code: "DB_NO_DATA"}}` y no carga nada al carrito. Es la consulta que `tests/support/oferta.ts` repite en `globalSetup` con la sesión capturada (`sesion-api.ts`). Caja y versión de FE no leídas en esa sesión (última conocida: FE 1.14.0).

### Crédito PYCCA

- **Crédito PYCCA (1.13.0):** cédula + Tab → elegir tarjeta → foco en "Valor a pagar" + Tab (→ `POST /api/payment/v1/installments-plan` habilita Financiamiento) → elegir plan ("DIF. CON INTERESES - (N CUOTAS) $X" o "N CUOTAS-PAGA EN ENERO $X") → Agregar. Tras Agregar pueden salir "Actualización de datos clientes club Pycca" (`#areaCasa`, `#telefonoCasa`, `#celular`, `#mail1`; se **cancela** para no tocar datos reales, el pago se registra igual) y "Captaciones de seguros" (Seguro de Desgravamen $2.99, Cerrar).

### Pago en efectivo y cierre de venta

- **Pago en efectivo:** "Agregar" registra el pago como *Pendiente* sin modal. El modal **"Procesando Pago"** (botón verde "Procesar") aparece recién al pulsar "Continuar" del summary, uno por pago. Límite $2,000 por pago: con carritos mayores, el segundo "Agregar" no registra (sin resolver, ver D-07).
- Tras pagar puede aparecer **modal de regalo** → elegir uno → recalcular saldo. Desde rc.5 cada regalo es un `input[type=radio]` dentro del dialog (no `tbody tr`); "Aceptar" queda disabled hasta marcar uno.
- **Regalo que cambia el total (1.13.0):** al pulsar "Continuar" en `/pay` puede aparecer "Seleccionar regalo" (promo *DECO – Compra x Compra Tiraderas*, tiraderas G03705/G03706 a $2.99). Elegir un regalo **suma su precio al total** y **deselecciona EFECTIVO**. Ejemplo reproducido: total $1,111.62 → $1,114.61, descuento $111.60 → $109.60, pendiente $0 → **$2.99**. Hay que volver a seleccionar EFECTIVO, pagar el pendiente y pulsar Continuar otra vez (`PaymentPage.pagarEnEfectivo` lo hace en rondas).
- **"Registro de pago en efectivo" (1.13.0):** después de cada "Procesar" aparece este modal. Campos: `input#paymentAmount` (Pagar, deshabilitado), `input#receivedAmount` (Recibido *, `p-inputnumber`: hay que **teclear**, `fill` no sincroniza), `input#changeAmount` (Cambio), `#newBanknoteValue` + `#newBanknoteSerial` + Agregar (`#mf_pay_register_cash`) para registrar billetes de $50/$100. "Aceptar" = `[id="button_actions.accept"]`. **Registrar billetes no es obligatorio**: con Recibido ≥ Pagar se habilita Aceptar (probado con $14.99 y $1,500).
- **Final de venta:** modal "Transacción finalizada – Retire la factura y entregue al cliente" (Total / Recibido / Su cambio + Aceptar), y luego "Cierre de Cajón Monedero" (Aceptar). `cerrarDialogos()` los cierra.
- **Secuencia completa de pago en efectivo (1.13.0):** EFECTIVO → Agregar (hasta pendiente $0) → Continuar → [Seleccionar regalo → volver a EFECTIVO y pagar la diferencia → Continuar] → Procesando Pago (Procesar) → Registro de pago en efectivo (Recibido + Aceptar) → Transacción finalizada. Varios pagos en efectivo se consolidan en uno.

#### Resumen de pago (`/pos-ui/pay`, FE 1.13.0)

Los valores del summary panel **no tienen id**. Se leen por estructura dentro de `[id^="summary_panel_body"]` (`PaymentPage.leerResumen()`):

| Campo | Estructura | Nota |
|---|---|---|
| Valor total | `<h2>Valor total</h2>` + `<h2>$X</h2>` | Incluye IVA y regalos agregados |
| Valor registrado | `<h2>Valor registrado</h2>` + `<h2>$X</h2>` | Suma de pagos en la tabla |
| Descuento | `<h2>Descuento</h2>` + `<h2>$X</h2>` | Puede venir negativo (`-$2.00`) |
| **Pendiente** | `<span>Pendiente</span>` + **único `<h1>`** del panel | **Monto exacto a pagar**; Continuar exige que sea $0 |

En `/pos-ui/invoice` el resumen sí tiene ids: `#mf_sale_discount_value`, `#mf_sale_subtotal_value`, `#mf_sale_taxable_base_value` (aparece **dos veces**: base IVA y base 0%), `#mf_sale_total_tax_value` (IVA 15%), `#mf_sale_total_value`. Total = base imponible + impuesto. No hay rubros de envío ni recargo en una venta en tienda.

### Carrito y stock

- **Stock parcial descartado como "sin stock" (SUITE, detectado 2026-12-16, 082-101):** si se piden más unidades de las disponibles, `validate-stock` responde `isValid:false` con `quantityAvailable > 0`, y `tests/support/stock.ts` (`registrar`) **saca el SKU del pool** para el resto de la corrida (`Y09222` con x142, `Y12577` con x7). Junto con `subirCantidadHastaMinimo` (sube un solo SKU sin mirar `quantityAvailable`), en centros con poco stock el carrito no llega al mínimo. Corrección propuesta, **no aplicada**. Mientras tanto, en esos centros usar un rango cuyo mínimo quede por debajo del total a 1 u. por SKU.

### Ejecución

- **No correr dos suites a la vez en el servidor:** comparten caja. Desde 2026-12-10 cada corrida tiene su carpeta de evidencia, así que ya no se borran los traces entre sí; pero `npm run clean` con una corrida activa sí se los rompe (`ENOENT … .trace`).

## Notas por versión de FE y entorno

Lo que cambió o se observó en cada versión o máquina. Los fallos de backend de estas secciones están resumidos en §Estado conocido → Defectos → *Fallos de backend y entorno*.

### FE `pbd-9-sync-develop` (2026-10-19 → 27)

- **Modales sin `.p-dialog`:** varios modales (p.ej. "Actualización de datos clientes club Pycca", "Fondos de efectivo") tienen contenedor `modal_dialog_id_*` (id dinámico) y no se detectan con `.p-dialog`. Ubicarlos por `getByRole('dialog')` + título. Con `.p-dialog`, el Caso 5 dejaba el modal abierto y el pago registrado nunca aparecía.
- **No hay `data-testid`** en ninguna pantalla. Botones del encabezado (☰, historial de errores, campana, tema) comparten `id="button_null"` y no tienen `aria-label`: solo se ubican por la clase del ícono (`button:has(.pi-bars)`, `button:has(.pi-exclamation-circle)`).
- **Apertura de caja:** "Aperturar caja" dispara `POST /pos/v1/start-of-day/execute` y ~8 s después `POST /pos/v1/open`. Un rechazo (400) **no muestra modal ni toast**, solo suma al contador del historial de errores: leer el motivo de la respuesta de `/open` (`BoxOpeningPage.ultimoRechazo`). Ej.: *"Caja tiene transacciones en la fecha 2026-10-23 y no ha sido entregada."*
- **Entrega de caja:** al entrar sale el modal "Fondos de efectivo" (Cancelar / Aplicar). La Fecha (`#mf_posop_box_delivery_date`) está deshabilitada y la llena `GET /pos/v1/daily-deposit-status`; si ese endpoint da 500 (2026-10-23: `sp_pos_bitacoracaja_SELECT_FECHA_ENTREGA` esperaba 3 argumentos), no hay forma de procesar la entrega desde la UI (`daily-deposit` → 400 *"The Date field is required."*).
- **Conexión intermitente del POS:** `configuration/v1/connection-status → 500` pone el encabezado en "Fuera de línea". Efectos vistos el 2026-10-26: (a) en `/login` el POS reemplaza "Iniciar Sesión con Microsoft" por **"Iniciar Sesión Local"**; (b) al pulsar Continuar, `POST sales/v1/transaction → 500` y modal **"No se pudo generar la transacción"** (la transacción no queda registrada: se puede reintentar). La suite recarga / espera hasta 90 s y reintenta; si persiste, falla con el motivo.
- **Login Microsoft:** a veces el campo de contraseña se vacía mientras carga "Enter password" y Microsoft responde *"Please enter your password"*. `LoginPage.ingresarPassword()` espera 1 s, verifica el valor y reintenta (3 veces). Nunca loguear el valor.
- **Calendario de entrega futura:** el click en "Elige fecha" a veces no despliega el panel (no llega al DOM). `DeliveryPage.elegirFechaEntrega()` reintenta y, si el mes no tiene días habilitados, avanza un mes.
- **Carrito con tope:** `cargarCarritoConTope(min, max)` agrega SKUs de a 1 y, si el pool se agota bajo el mínimo, sube la cantidad de un artículo ya cargado (del último hacia atrás) calculando las unidades con su precio unitario, sin pasar el tope. Verificado: 10 SKUs de 004-112 ($749.69) → `Y10974 x23` → $1,002.69. Devuelve `ItemCarrito[]` con cantidades (lo usa la entrega futura).
- **SKUs inservibles en la caja (desde 2026-11-27):** el pool de SKUs es general (`SKU_POOL`), no por centro. SKU inexistente → `cargarCarrito` lo descarta y lo reemplaza. Sin stock → al pulsar Continuar sale **"Validación de saldo"** (lista los SKUs); `continuar()` ya **no** pulsa "Solicitar ajuste" (pedía ajuste de inventario con supervisor): cancela, quita esos SKUs, los descarta y repone con `cargarCarritoConTope` en el mismo rango (hasta 3 rondas). Un carrito sin tope (proforma) falla con mensaje de dato. **Ejercitado en corrida** 2026-12-01 (Caso 6, 004-126): 6 de 23 SKUs sin stock → 1 ronda de reemplazo → pago OK. En 082-104 las 3 rondas no alcanzaron (familias L/W/M/A/D sin stock; ~13 min) → se agregó la consulta anticipada de stock del pool (`consultarStock`, mismo endpoint `validate-stock`). ~~Esa consulta aún no funcionó en corrida~~ → 2026-12-01: fallaba con `401` porque no mandaba `Authorization` (ver `validate-stock` en §FE 1.14.0). **Corregida y verificada** en el Caso 7 (004-126): 295 de 367 SKUs con stock, carrito armado sin ninguna "Validación de saldo".
- **"Target page, context or browser has been closed"** a los ~2 s de arrancar = se cerró la ventana de Chromium (típico en `--headed`), no es un fallo de la suite.
- **Tarjetas del dashboard (DOM real, 2026-10-29, FE 1.12.0-rc.7 / 15 módulos):** cada tarjeta es un `<p-panel class="__custom_panel ... custom-panel-dashboard no-header">` con `<h2>` de título, descripción y un `<lib-button><p-button id="button_button.go">`. **Los 15 botones "IR" comparten el mismo `id="button_button.go"`** y el `pn_id_NN` del `<div>` panel lo autogenera PrimeNG en cada render: no hay ningún id utilizable para distinguir módulos. Por eso `DashboardPage.tarjetaIr(titulo)` filtra el `p-panel` por su título exacto.

### FE 1.14.0 (visto 2026-11-27, CENTRO 082-104)

- **Polipapel:** encabezado `F 1.14.0 · B 1.14.0 · N 1.0.0 · POLIPAPEL CENTRO 082-104`, título de pestaña "POSCLICK - Polipapel", 15 módulos (incluye Retenciones, Arqueo de Caja, Venta de servicios post venta, Creación de Novedad, Activación de Tarjetas Pycca). Caja ya abierta al entrar; Facturación navegó directo. Ids de `/pos-ui/invoice` sin cambios (`#mf_product_search_product_input`, `#mf_sale_button_cancel`, `#mf_sale_total_value`, fila `#mf_sale_product_list_table_row_${sku}`).
- **Recorrido MCP de los 7 casos (2026-11-27):** todos los selectores del POM existen y son únicos en 1.14.0 (dashboard, carrito, suspensión/recuperación, lupa "Cargar factura", modal de supervisor, `/pay` con EFECTIVO y CRÉDITO PYCCA, "Registro de pago en efectivo", Historial de impresión). **Venta real en efectivo de $8.48 completada** con la misma secuencia que `pagarEnEfectivo` + `cerrarDialogos` (Procesando Pago → Registro de pago en efectivo → Transacción finalizada → Cierre de Cajón Monedero). No verificado: ~~autorización con trama real (requiere `.env`), entrega futura completa~~ (ambas verificadas en corrida el 2026-12-01 en 004-126, FE 1.14.0: Casos 4, 3 y 7), crédito.
- **Modal de supervisor:** nuevas pestañas **"Tarjeta Magnética"** (activa por defecto) / **"Código QR"** (`button.mode-btn`, sin id). La **clave** ahora también es un input oculto: `#admin_authorization_pass_input` (1×1, opacity 0) + copia visual readonly `#admin_authorization_pass_input_visual`; igual que la tarjeta (`_card_scan_input` / `_card_scan_input_visual`). `SupervisorAuthDialog` ya escribe en los ocultos: compatible. **Verificado con trama real** el 2026-12-01 (Caso 4, 004-126, pestaña "Tarjeta Magnética" por defecto).
- **Continuar del carrito exige cliente con totales altos:** con 1 SKU de $3.99 y sin cliente queda habilitado; al pasar a ~$480 se deshabilita hasta asignar cliente. Umbral exacto **SIN FUENTE**. Los casos que pagan ya asignan cliente antes de `continuar()`; `skusSinStock()` espera hasta 10 s a que se habilite y falla con mensaje si no.
- **Buscador de cliente roto tras vaciar (candidato D-08, ver Defectos):** después de `vaciar()` ("Sí, eliminar") el campo conserva el último documento y "Buscar" (click o Enter) **no dispara `GET /api/person/v1`**: el cliente no se asigna. Recargar `/pos-ui/invoice` lo recupera (el carrito se conserva en el servidor). `InvoicePage.recargar()` + `asignar()` que borra el campo antes de escribir; lo usa `explorar-skus` en cada lote. Reproducido 3 veces.
- **Quitar el último producto = "Eliminar factura" y borra el cliente:** con un solo producto en el carrito, el tacho (`#mf_sale_product_list_table_trash_${sku}`) pide confirmación "Eliminar factura" y, al aceptar, el POS **quita el cliente asignado**; "Continuar" queda deshabilitado (total $112.54 en el trace). Mismo síntoma que D-08: el buscador no responde hasta recargar. `quitarProducto()` lo detecta (era el último) → `recargar()` + reasigna el último cliente (`PersonSearchComponent.ultimaAsignacion`). Visto 2026-11-27, FE 1.14.0, 082-104 (trace: cliente asignado a 72.7 s, borrado a 83.5 s). **La reasignación aún no se ejercitó en corrida.**
- **Tacho del carrito sin confirmación:** `#mf_sale_product_list_table_trash_${sku}` (host `lib-button`; el `p-button` interno es `..._trash_${sku}_element`) quita la fila directo, sin "Sí, eliminar". `quitarProducto()` lo tolera.
- **"Validación de saldo":** columnas Productos · Cantidad · Stock · Ajuste · Entrega, botones **Cancelar** / **Solicitar ajuste**. Cancelar deja el carrito intacto (verificado). Lista **todos** los productos del carrito, no solo los que no tienen stock; los que no alcanzan llevan el chip `.stock-chip-danger` ("Sin Stock") y fondo `bg-red-50`. **Reusa la tabla `#mf_sale_product_list_table` con filas de id SIN sufijo** (`mf_sale_product_list_table_row_`, `..._quantity_`, `..._actions_`): mientras el modal está abierto, un `[id^="mf_sale_product_list_table_row_"]` devuelve también esas filas vacías. `skusEnCarrito()` las filtra y `skusEnValidacion()` lee el chip, no el texto (trace 2026-11-27, 082-104).
- **`POST /api/product/v1/validate-stock`** (el front lo llama en cada Continuar del carrito): body `[{ product, quantityRequested, quantityCartBilling, quantityService }]` → resp `[{ product, quantityRequested, quantityAvailable, totalBalance, isValid }]`. Con algún `isValid:false` sale "Validación de saldo". También lo llama al agregar el regalo en `/pay` (SKUs propios del POS, familia G). Cabeceras de sesión: **`Authorization`** (JWT; es la que autentica: sin ella → `401 Unauthorized`), `X-Offline-Mode`, `bearerToken` (valor corto, no es el token), `posId`, `posIp`, `userId`. En Playwright, `request.headers()` **oculta `Authorization`**: capturarla con `request.allHeaders()` (2026-12-01). `tests/support/stock.ts` registra pasivamente cada respuesta y descarta los SKUs del pool sin stock (verificado en corrida, 004-126, 2026-12-01).
- **Stock en 082-104:** de 79 SKUs del pool probados, **todos existen** pero solo **22 tienen stock**, casi todos de la familia **Y** ($1.30–$16.99, ~$150 en total; `Y03047`, `Y05316`, `Y10974`, `Y12578`, `Y11126`, `Y07484`, `Y09126`, `Y09472`, `Y01417`, `Y02982`, `Y03228`, `Y04813`, `Y05064`, `Y09222`, `Y09285`, `Y10977`, `Y12553`, `Y12566`, `Y12567`, `Y12570`, `Y12577` + `500467` + `300946` (204 u., visto en `validate-stock` 2026-11-27)). Familias M, L, A, W, D, K, O: sin stock. Por eso **decisión QA 2026-11-27 (opción c):** ~~`E2E_082_104_RANGO_EFECTIVO` baja el rango de los Casos 3, 6, 7 en este centro~~ (2026-12-14: reemplazado por el rango general `E2E_RANGO_EFECTIVO`, decisión QA; con $1,000–$1,500 los Casos 3, 6, 7 **no alcanzan el mínimo en 082-104**: para correr ahí hay que bajar el valor general mientras dure la corrida).
- **`POST /api/sales/v1/transaction → 500 "Column 'co_secuencia' cannot be null"` (2026-12-11, CENTRO 004-126):** al pulsar Continuar para cobrar, el POS muestra "No se pudo generar la transacción" con el detalle *"Ocurrió un error inesperado… - Ingresa datos en temporal para validaciones - Column 'co_secuencia' cannot be null"* (`cause.code: DB_CONN_ERROR`). **No es la conexión intermitente:** el POS estaba en línea (`connection-status → 200` antes de cada intento, sin "Fuera de línea"). Determinístico: 4/4 intentos en 80 s. En la misma corrida, `GET /api/pos/v1/ap-update-status → 500` *"column ApUpdateStatusOrmEntity.last_login_check_date does not exist"*: sugiere despliegue o migración incompleta del backend (**SIN FUENTE**: inferencia, no confirmada). La suite lo reporta bien (`InvoicePage.continuar` reintenta y falla con mensaje claro); **no se toca la suite**, se escala al equipo de backend. Afecta a todo caso que cobre (3, 5, 6, 7); no a 1 ni 4. Causa raíz pendiente de backend.

### Entorno `pos4-touch` · CENTRO 082-101 (visto 2026-12-16 → 17, FE/BE `p-a-data`)

- **Acceso y versión:** túneles `ssh -fN -L 4200:localhost:4200 pos4-touch` y `ssh -fN -L 3000:localhost:3000 pos4-touch` (mismo esquema que `pos4-dev`). Encabezado `F p-a-data · B p-a-data · N p-n-data · POLIPAPEL CENTRO 082-101`; `GET /api/version` → `{"version":"p-a-data"}`: el build no tiene versión asignada. `curl` sin sesión a `/api/configuration/v1/pos` → 401 (el README espera 200); con sesión, 200. Login online OK ("Iniciar Sesión con Microsoft").
- **Stock en 082-101 (2026-12-16):** consulta anticipada → **25 de 367** SKUs del pool con stock (~$158 en total a 1 u. por SKU; familias Y + `500467`, `500469`, `300946`, `201603`). Mismo patrón que 082-104 (Polipapel): con $1,000–$1,500 los Casos 3, 5, 6 y 7 no alcanzan el mínimo. `explorar:skus` no lo resuelve (solo mide el pool existente). Decisión QA 2026-12-17: `E2E_RANGO_EFECTIVO` = ~~$120–$150~~ (válido con 25 SKUs; dejó de alcanzar a las 10:16) → **$80–$90** mientras se corra en este centro. **El stock se consume con cada venta real:** a las 10:09 del 2026-12-17 quedaban **16 de 367** (techo ~$93–99 a 1 u. por SKU). Antes de correr los Casos 3, 5, 6 o 7 aquí, mirar el conteo `[cargarCarritoConTope] stock en esta caja: N de 367` de la última corrida y bajar el rango por debajo de ese techo. Subir la cantidad de un SKU para alcanzar el mínimo **no rescata** el carrito: `validate-stock` rechaza la cantidad y la suite descarta el SKU entero (`tests/support/stock.ts`), así que el total queda más bajo que antes.
- **Backend de `pos4-touch` (2026-12-16):** `GET /api/v1/authorization-reasons → 500` *"relation \"system_config.authorization_reasons_catalog\" does not exist"* al abrir el modal de supervisor (el modal igual funciona: Caso 4 ✅). `GET /api/pos/v1/ap-update-status → 500`. Ofertas de `E2E_OFERTA_POOL` → 404.
- **Entrega de caja (2026-12-16):** `globalSetup` procesó en backend la entrega del 15-dic (después `daily-deposit-status` devolvió `2026-12-16`) pero no vio `#mf_posop_box_delivery_success_modal`: el `P-DIALOG` existe (1), vacío y oculto; **nunca se lo vio visible**. Con la caja abierta, `daily-deposit-status` informa como pendiente **el día en curso** y eso no bloquea la apertura.
- **Fondos de efectivo (verificado con MCP 2026-12-16):** al entrar a `/pos-ui/box-delivery` el modal **no existe en el DOM** (no está oculto: no se crea), a diferencia de lo que dice §FE `pbd-9-sync-develop`. `GET /api/pos/v1/pos-cash-reserves → 404` *"No se encontraron registros."* (`DB_NO_DATA`). Los ids mapeados del modal llevan `cash_reserves` (§Selectores clave), lo que sugiere que solo aparece con fondos registrados: **SIN FUENTE** que lo confirme.
- **`daily-deposit-status → 204` al cambiar de día (2026-12-17):** en la primera corrida del día, `/pos/v1/open` rechazó la apertura por entrega pendiente y `daily-deposit-status` respondió **204** (sin fecha): imposible procesar la entrega desde la UI; la suite cortó sin procesar nada (guarda correcta). Minutos después respondió 200 con la fecha del día y la caja figuraba abierta. Parecido al corte `10-21-32` del 2026-12-11 (ahí era 500). Causa **SIN FUENTE** (hipótesis: estado transitorio justo después de `start-of-day`). Si pasa, esperar y volver a correr.
- **Teléfono de referencia de la entrega futura (verificado con MCP 2026-12-16):** `#referencePhone` (`formcontrolname="referencePhone"`, `pInputText`, `type="tel"`, `maxlength="10"`), único. **No es `p-inputnumber`: `fill()` funciona** (`ng-dirty ng-valid`, persiste tras blur, entrega del SKU, tienda, fecha, asignar "Envío a" y Continuar). Continuar de la entrega dispara `POST /api/sales/v1/transaction → 201` ("Registro creado exitosamente"). El rojo del Caso 3 (`11-37-36`, campo vacío con "Campo obligatorio") no se reprodujo con 1 SKU; `DeliveryPage` loguea longitud y clases `ng-*` del campo tras el fill y antes de Continuar.

## Estado conocido

Leyenda: ✅ pasó · ❌ falló (con su causa: **POS**, **ENTORNO**, **DATO** o **SUITE**) · ⏭ se saltó · — no se corrió. Cada ✅ lo firma la QA.

### Resumen por caja

Último estado registrado de cada caso en cada corrida de §Corridas por fecha.

| Caso | 004-150 · 2026-10-16 · FE 1.13.0 | 004-112 · 2026-10-27 · `pbd-9-sync-develop` | 004-126 · 2026-12-01 · FE 1.14.0 | 004-126 · 2026-12-11 · FE 1.14.0 | 082-101 · 2026-12-16 · `p-a-data` | 082-101 · 2026-12-17 · `p-a-data` |
|---|---|---|---|---|---|---|
| 1 Suspensión única | ✅ | ✅ | ❌ POS (D-09) | ❌ POS (D-09) | ❌ POS (D-09; 1 ✅ de 3) | ❌ POS (D-09; 1 ✅ de 2) |
| 2 Oferta Especial | ❌ DATO | ⏭ | ⏭ | ⏭ | ⏭ | — |
| 3 Independencia clientes | ✅ | ✅ | ✅ | ❌ ENTORNO (`co_secuencia`) | ❌ sin clasificar | ✅ |
| 4 Autorización supervisor | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 5 Cuotas crédito | ✅ | ✅ | ⏭ | ⏭ | ❌ DATO | ❌ DATO |
| 6 Venta efectivo + cliente | ✅ | ✅ | ✅ | ❌ ENTORNO (`co_secuencia`) | ❌ DATO | ✅ (❌ DATO en `10-16-40`) |
| 7 Venta entrega futura efectivo | ✅ | ✅ | ✅ | ❌ ENTORNO (`co_secuencia`) | — | ✅ |

### Defectos

Antes de abrir un defecto nuevo, contrastarlo con esta tabla (D-06 ya fue un falso positivo). Un candidato pasa a defecto con la firma de la QA.

| ID | Estado | Área | Síntoma | Visto | Lo detecta |
|---|---|---|---|---|---|
| D-01 | Registrado | Impresión | El voucher *ENTREGA MERCADERIA (F4)* no reimprime: *"No hay documentos para imprimir"* (aviso efímero en 1.13.0); el backend responde 200 a `/receipt/v1/reprint` y `/generatereceipts` | FE 1.13.0 · 004-150 (capturado en el Caso 3, 2026-10-16) | `PrintHistoryPage` (`sinDocumentosVisto`); ver §Trucos → Supervisor e impresión |
| D-02 | Registrado | Suspensión | Suspensión sin feedback | **SIN FUENTE** | — |
| D-03 | Registrado | Crédito | Créditos de prueba bloqueados/sobregirados | **SIN FUENTE** | Caso 5 |
| D-04 | Registrado | Supervisor | Autorización repetitiva | **SIN FUENTE** | — |
| D-05 | Registrado | Cobro | Código de oferta no visible en cobro | **SIN FUENTE** | Caso 2 |
| ~~D-06~~ | **Falso positivo** (2026-10-16) | Entrega futura | El POM llenaba los contadores con `fill()` y nunca consultaba inventario; en 004-150 sí hay stock de entrega (p.ej. M03493 en 21 tiendas, O22652 en 16) | FE 1.13.0 · 004-150 | — |
| D-07 | Registrado · pendiente confirmar con FE la regla de pago dividido | Pago en efectivo | Con carrito > $2,000 en efectivo, el primer pago de $2,000 se registra pero los siguientes "Agregar" no (el botón se ve habilitado) | FE 1.13.0 · 004-150 | Casos 3 y 6 acotan el carrito por esto; ver §Trucos → Pago en efectivo |
| D-08 | **Candidato**, pendiente de firma QA | Cliente | Tras vaciar el carrito con "Sí, eliminar", el buscador de cliente deja de responder ("Buscar" no dispara `GET /api/person/v1`) hasta recargar la página. Nota 2026-11-27: también ocurre al quitar el último producto del carrito ("Eliminar factura"), no solo con "Sí, eliminar" | 2026-11-27 · FE 1.14.0 · 082-104 (reproducido 3 veces) | `explorar-skus`, `quitarProducto()`; ver §FE 1.14.0 |
| D-09 | **Candidato**, pendiente de firma QA | Suspensión | Al recuperar una transacción suspendida, el carrito vuelve **incompleto** aunque el backend tiene todos los SKUs | 2026-12-01 · FE 1.14.0 · 004-126; reproducido en 004-126 y en 082-101 (`p-a-data`) | Caso 1, paso 7; ver *D-09 en detalle* |

**Contrastes:** D-08, contrastado con D-01…D-07: no coincide con ninguno. D-09, contrastado con D-01…D-08: no coincide (D-02 es falta de feedback al suspender).

#### D-09 en detalle

Con scroll en la tabla no se nota a simple vista: mirar el contador "N Productos". La aserción del Caso 1 es correcta; no se ablanda.

| Fecha · corrida | Entorno | Resultado | SKUs perdidos | Lo que mostró la red |
|---|---|---|---|---|
| 2026-12-01 (Caso 1) | 004-126 · FE 1.14.0 | ❌ 8 de 10 ("8 Productos", total $1,966.33) | `A01419`, `Y03459` | El backend guarda y devuelve los 10 SKUs (`POST` y `GET /api/sales/v1/suspended-transaction`); el front pide los 10 `GET /api/product/v1/<sku>` en paralelo y los 2 que responden últimos no quedan en la tabla, aunque el 2.º `POST /api/offers/v1/validate` ya los incluía (`amount` 1995.66) |
| 2026-12-11 · `2026-12-11_10-29-18` | 004-126 · FE 1.14.0 / BE 1.14.0 | ❌ 6 de 12 ("7 Productos" = 6 + línea de regalo `W07461` a $0.00) | `M03837`, `W10373`, `A01575`, `W00933`, `M03791`, `W06070` | Backend con 12/12. El front arma el carrito con los 6 que respondieron antes de las 15:32:50.3 y dispara `POST /api/offers/v1/validate` (15:32:50.9) **con solo esos 6** (`amount` 15047.88); los 6 que llegan después (15:32:51.0–51.6) se descartan. A diferencia del 2026-12-01, el `validate` tampoco los incluye. `PUT /api/sales/v1/suspended-transaction/<id>` marca la suspendida como recuperada (15:32:49.8) **antes** de que llegue el resto: los SKUs perdidos no se pueden volver a recuperar |
| 2026-12-16 · `11-26-41` | 082-101 · `p-a-data` | ✅ 12 de 12 | — | — |
| 2026-12-16 · `11-30-19` | 082-101 · `p-a-data` | ❌ faltaron 2 | `Y09560`, `O22652` | — |
| 2026-12-16 · `11-33-58` | 082-101 · `p-a-data` | ❌ faltaron 5 | `W11099`, `M03187`, `L00950`, `W06775`, `L01036` | — |
| 2026-12-16 · MCP (10 SKUs) | 082-101 · `p-a-data` | ✅ 10 de 10 | — | Mismo orden: el `PUT .../suspended-transaction/<id>` (3.99 s) llegó antes que 4 de los 10 `GET product/v1/<sku>` (4.05–4.33 s); esta vez todos respondieron antes del `POST offers/v1/validate` (4.73 s, 10 ítems) |
| 2026-12-17 · `08-49-48` | 082-101 · `p-a-data` | ❌ 5 de 12 | `O22979`, `D02411`, `L00953`, `L01422`, `M03618`, `W06775`, `L00442` | Backend con 12/12 (`POST` y `GET suspended-transaction`). Tras el `PUT` (0 s), el 1.er `POST offers/v1/validate` (+0.28 s) lleva **2** SKUs y el 2.º (+1.17 s) **5**. Los 7 perdidos respondieron **antes** del primer `validate` (−0.53 a +0.23 s) y se conservaron 3 que llegaron después |
| 2026-12-17 · `10-49-14` | 082-101 · `p-a-data` | ✅ 9/9 pasos, 123 s | — | — |

**Mecanismo:** probable carrera en el front al reconstruir el carrito; la cantidad perdida varía con la latencia (2/10, 6/12, 7/12). ~~Sin reproducir aún (¿intermitente?, ¿depende de la cantidad de SKUs?).~~ (2026-12-11: reproducido; no depende de la cantidad sino de qué respuestas llegan antes del validate). ~~2026-12-11: las respuestas tardías se descartan.~~ **2026-12-17 corrige el mecanismo:** no es solo "las respuestas tardías se descartan", sino una carrera al reconstruir el carrito en la que unas altas pisan a otras (inferencia; mecanismo exacto **SIN FUENTE**, pendiente de FE).

**Conteo:** 004-126: 2 rojos de 2 corridas del Caso 1. 082-101: **2 verdes de 5** (`12-16 11-26-41`, `12-17 10-49-14`); no es exclusivo de 004-126. Intermitente: un verde no cierra el defecto.

#### Fallos de backend y entorno (sin número D)

No son defectos del producto registrados: se escalan al equipo de backend o se resuelven en el entorno. El detalle está en la sección de la versión.

| Fecha · centro | Síntoma | Efecto en la suite | Clasificación | Detalle en |
|---|---|---|---|---|
| 2026-10-23 | `GET /pos/v1/daily-deposit-status → 500` (`sp_pos_bitacoracaja_SELECT_FECHA_ENTREGA` esperaba 3 argumentos) | No se puede procesar la entrega de caja desde la UI (`daily-deposit` → 400 *"The Date field is required."*) | ENTORNO / backend | §FE `pbd-9-sync-develop` |
| 2026-10-26 | `configuration/v1/connection-status → 500`: "Fuera de línea" | `/login` ofrece "Iniciar Sesión Local"; `POST sales/v1/transaction → 500` ("No se pudo generar la transacción") | ENTORNO | §FE `pbd-9-sync-develop` |
| 2026-12-11 · 004-126 | `POST /api/sales/v1/transaction → 500 "Column 'co_secuencia' cannot be null"` (`DB_CONN_ERROR`), con el POS en línea, 4/4 intentos | Falla todo caso que cobre (3, 5, 6, 7); no el 1 ni el 4 | ENTORNO (clasificado QA) · escalado a backend; causa raíz pendiente | §FE 1.14.0 |
| 2026-12-11 · 004-126 | `GET /api/pos/v1/ap-update-status → 500` *"column ApUpdateStatusOrmEntity.last_login_check_date does not exist"* | Ninguno visto | Backend: sugiere migración incompleta (**SIN FUENTE**) | §FE 1.14.0 |
| 2026-12-11 · 004-126 | Corte `10-21-32`: "Entrega de Caja quedó sin fecha" (`daily-deposit-status` → 500) | Corta `globalSetup` | Sin determinar entre ENTORNO y SUITE | §Corridas 2026-12-11 |
| 2026-12-16 · 082-101 | `GET /api/v1/authorization-reasons → 500` (`system_config.authorization_reasons_catalog` no existe); `ap-update-status → 500`; ofertas de `E2E_OFERTA_POOL` → 404 | El modal de supervisor funciona igual (Caso 4 ✅); el Caso 2 se salta | Backend de `pos4-touch` | §Entorno `pos4-touch` |
| 2026-12-17 · 082-101 | `daily-deposit-status → 204` (sin fecha) en la primera corrida del día | Corta `globalSetup`; minutos después responde 200 | ENTORNO; causa **SIN FUENTE** (hipótesis: estado transitorio tras `start-of-day`) | §Entorno `pos4-touch` |

#### Defectos de la suite pendientes

| Dónde | Problema | Estado |
|---|---|---|
| `tests/support/stock.ts` (`registrar`) | Con stock parcial (`isValid:false` y `quantityAvailable > 0`) saca el SKU entero del pool | Corrección propuesta, **no aplicada** (§Trucos → Carrito y stock) |
| `subirCantidadHastaMinimo` | Sube un solo SKU sin mirar `quantityAvailable` | Corrección propuesta, **no aplicada** (misma viñeta) |
| `BoxDeliveryPage.ts` | `#mf_posop_box_delivery_success_modal` nunca se vio visible (TODO) | Sin verificar (§Entorno `pos4-touch` → Entrega de caja) |

### Corridas por fecha

La más reciente primero. Cada tabla es el estado de ese día en esa caja.

#### 2026-12-17 · `pos4-touch` · 082-101

Estado 2026-12-17 · `pos4-touch` · FE/BE sin versión (`p-a-data`) · caja **082-101** · `E2E_RANGO_EFECTIVO` bajado a **$120–$150** y, desde las 10:20, a **$80–$90** solo para este centro (decisión QA 2026-12-17; restaurar al volver a 004-xxx) · corridas: `08-27-12`, `08-29-04` (cortes en `globalSetup`), `08-33-31` (Caso 6), `08-49-48` (Caso 1), `10-01-02` (Caso 3), `10-06-01` (Caso 4), `10-09-04` (Caso 5), `10-16-40` y `10-20-58` (Caso 6), `10-49-14` (Caso 1), `12-08-45` (corte en `globalSetup`), `12-13-53` (Caso 7):

| Caso | Estado | Notas |
|---|---|---|
| 1 Suspensión única | ❌ **POS**  | Corrida `08-49-48`. Paso 7: volvieron 5 de 12. **D-09** (ver Defectos; corrige el mecanismo). La aserción es correcta; no se ablanda. Corrida `10-49-14` ✅ (123 s, 9/9 pasos): intermitente, 2 verdes de 5 en 082-101; el estado sigue ❌ POS hasta que FE corrija D-09 |
| 3 Independencia clientes | ✅ | Corrida `10-01-02`, 214 s. Primera corrida con `#referencePhone`; el rojo `11-37-36` del 2026-12-16 queda sin reproducir |
| 4 Autorización supervisor | ✅  | Corrida `10-06-01`, 81 s |
| 5 Cuotas crédito | ❌ **DATO**  | Corrida `10-09-04`. Stock **16/367** (bajó de 25 el 2026-12-16) → techo $98.94 a 1 u.; `Y12577` x59 → "Validación de saldo" → quedó en $91.95. Rango $500–$1,000 fijo en el spec (no usa `E2E_RANGO_EFECTIVO`) |
| 6 Venta efectivo + cliente | ✅  | Corrida `08-33-31`, 2.8 min. Stock 25/367 → carrito **$120.97** (20 SKUs × 1 u.), sin subir cantidades ni "Validación de saldo" → "Procesando Pago" → "Registro de pago en efectivo" (Recibido $120.97) → factura emitida. Modal "Descuentos disponibles para el cliente" aceptado. **Venta real** en 082-101. **`10-16-40` ❌ DATO** con el mismo rango $120–$150: stock ya en 16/367, a 1 u. llegó a $98.94 (los 16 SKUs) → subió `Y09126` x5 → $121.94 → al Continuar, "Validación de saldo" → sin stock: `Y09126` → se descartó el SKU y el carrito quedó en **$93.19** < $120. **No llegó al pago**: cortó al armar el carrito. **`10-20-58` ✅** con `E2E_RANGO_EFECTIVO` = **$80–$90** (decisión QA): carrito $87.16 (12 SKUs × 1 u., sin subir cantidades) → en `/pay` el total bajó a **$82.76** (descuento) → sobrepago de $4.40 → borra pagos y repaga → "Registro de pago en efectivo" (Recibido $82.76) → factura emitida, 139 s. **Venta real** en 082-101 |
| 7 Venta entrega futura efectivo | ✅  | Corrida `12-13-53`, 174 s. Primera corrida en 082-101. Stock 16/367, rango $80–$90 → carrito **$83.46** (13 SKUs × 1 u., sin "Validación de saldo") → entrega futura de `500467` desde OMG SAN FRANCISCO con supervisor; `#referencePhone` con 10 dígitos y `ng-valid` tras el fill y antes de Continuar → en `/pay` el total bajó a **$79.06** (descuento) → sobrepago de $4.40 → borra pagos y repaga → Recibido $79.06 → factura con la entrega. Lo cobrado quedó **bajo el mínimo** del rango: la suite valida el total del carrito antes del descuento. **Venta real** en 082-101 |

La corrida `08-27-12` cortó en el login: `net::ERR_CONNECTION_REFUSED` en `/login` (túneles SSH caídos de la noche anterior; sin procesos `ssh`): **ENTORNO**. La corrida `08-29-04` cortó en `globalSetup`: `daily-deposit-status → 204` (ver §Entorno `pos4-touch`). La corrida `12-08-45` cortó en `globalSetup` a los 7.7 s: `net::ERR_CONNECTION_REFUSED` en `/login`, con los puertos 4200 y 3000 sin responder y sin procesos `ssh` (los túneles se cayeron a media jornada; causa **SIN FUENTE**): **ENTORNO**. Tras reabrir los túneles, `12-13-53` pasó.

#### 2026-12-16 · `pos4-touch` · 082-101

Estado 2026-12-16 · `pos4-touch` · FE/BE sin versión (`GET /api/version` → `{"version":"p-a-data"}`; encabezado `F p-a-data · B p-a-data`) · caja **082-101** (POLIPAPEL; modo automático) · corridas del día: `10-59-49` (corte en `globalSetup`), `11-26-41` y `11-30-19`, `11-33-58` (Caso 1), `11-37-36` (Caso 3), `11-40-56` (Caso 4), `11-44-09` (Caso 5), `11-49-15`, `12-51-34`, `14-05-35` y `14-11-47` (Caso 6):

| Caso | Estado | Notas |
|---|---|---|
| 1 Suspensión única | ❌ **POS**  | Verde en `11-26-41`; rojo en `11-30-19` (faltaron `Y09560`, `O22652`) y `11-33-58` (faltaron `W11099`, `M03187`, `L00950`, `W06775`, `L01036`). **D-09 reproducido** en otro centro, intermitente (1 de 3 en verde). La aserción es correcta; no se ablanda |
| 2 Oferta Especial | ⏭ | Las 2 ofertas de `E2E_OFERTA_POOL` → HTTP 404 en esta caja |
| 3 Independencia clientes | ❌ **sin clasificar** (SUITE o DATO) | Corrida `11-37-36`. Paso 2: el trace muestra `fill` del teléfono OK, pero el campo "Teléfono de referencia" queda vacío con "Campo obligatorio" y `DeliveryPage.continuar` no vuelve a `/invoice` (timeout 30 s). Fecha y tienda sí quedaron. Con MCP (1 SKU) no se reprodujo (ver §Entorno `pos4-touch`) |
| 4 Autorización supervisor | ✅  | Corrida `11-40-56`, 76 s |
| 5 Cuotas crédito | ❌ **DATO**  | Corrida `11-44-09`. Stock 25/367 → no arma carrito de $500–$1,000 (quedó en $155.99); al subir cantidades, "Validación de saldo" → sin stock |
| 6 Venta efectivo + cliente | ❌ **DATO**  | Corridas `11-49-15`, `12-51-34` y `14-05-35` con $1,000–$1,500 (quedó en $154.50 / $146.99 / $152.50) y `14-11-47` con $200–$300 (quedó en $151.50). El stock del pool a 1 u. por SKU tope en ~$158; subir la cantidad de un solo SKU (x142, x7) choca con "Validación de saldo". Verde el 2026-12-17 con $120–$150 (ver arriba) |

La corrida `10-59-49` cortó en `globalSetup`: "La entrega de caja del 15 diciembre 2026 no confirmó éxito (sin modal de éxito)". El backend **sí** la procesó: después `daily-deposit-status` devolvió `2026-12-16`. El selector `#mf_posop_box_delivery_success_modal` sigue sin verse visible (TODO en `BoxDeliveryPage.ts`). Desde `11-26-41`, `globalSetup` pasa.

#### 2026-12-11 · 004-126 · FE 1.14.0

Estado 2026-12-11 · FE 1.14.0 / BE 1.14.0 · caja **004-126** · corridas del día: `10-21-32` (corte en `globalSetup`), `10-29-18` (`npm test`), `10-45-58` (Caso 3), `11-26-37` (Caso 4), `11-32-39` (Caso 5), `11-33-57` (Caso 6), `11-44-43` (Caso 7):

| Caso | Estado | Notas |
|---|---|---|
| 1 Suspensión única | ❌ **POS**  | Corrida `2026-12-11_10-29-18`. Paso 7: volvieron 6 de 12 SKUs. **D-09 reproducido** (ver Defectos). La aserción es correcta; no se ablanda |
| 2, 5 | ⏭ | Sin `E2E_004_126_OFERTA_*` ni `E2E_004_126_CREDITO` en el `.env` (el Caso 5 se saltó en la corrida `11-32-39`). En `10-29-18` los saltó además el modo serial tras el rojo del Caso 1 |
| 3 Independencia clientes | ❌ **ENTORNO**  | Corrida `2026-12-11_10-45-58` (`npm run test:caso3`). Pasos 1–4 OK (carrito $1,033.61, 14 SKUs; entrega futura de M03712 desde ROTONDA). Paso 5: `POST sales/v1/transaction → 500` *"Column 'co_secuencia' cannot be null"* ×4 con el POS en línea (ver FE 1.14.0). Estaba ✅ el 2026-12-01 en esta caja: cambió el backend, no la suite |
| 4 Autorización supervisor | ✅  | Corrida `2026-12-11_11-26-37`. Pasa con el backend afectado por `co_secuencia`: el caso no crea venta |
| 6 Venta efectivo + cliente | ❌ **ENTORNO**  | Corrida `2026-12-11_11-33-57`. Pasos 1–2 OK (carrito $1,069.07, 6 SKUs). Paso 3: `POST sales/v1/transaction → 500` *"Column 'co_secuencia' cannot be null"* ×3 con el POS en línea (mismo fallo que el Caso 3; ver FE 1.14.0) |
| 7 Venta entrega futura efectivo | ❌ **ENTORNO**  | Corrida `2026-12-11_11-44-43`. Pasos 1–2 OK (carrito $1,001.74, 22 SKUs; entrega futura de M03810 desde SUR). Paso 3: `POST sales/v1/transaction → 500` *"Column 'co_secuencia' cannot be null"* ×4 con el POS en línea (ver FE 1.14.0) |

La corrida `10-21-32` cortó en `globalSetup` antes de cualquier caso: "Entrega de Caja quedó sin fecha" (causa sin determinar entre ENTORNO y SUITE; la suite ahora espera `daily-deposit-status` y reporta el código HTTP). Desde `10-29-18` `globalSetup` pasa.

#### 2026-12-01 · 004-126 · FE 1.14.0

Estado 2026-12-01 · FE 1.14.0 / BE 1.14.0 (encabezado en la captura del Caso 1) · caja **004-126** (asignada por IP; modo automático, rango por defecto $1,000–$1,500):

| Caso | Estado | Notas |
|---|---|---|
| 1 Suspensión única | ❌ **POS**  | Paso 7: al recuperar la suspendida volvieron 8 de 10 SKUs (faltaron `Y03459`, `A01419`). Candidato **D-09**. La aserción es correcta; no se ablanda |
| 3 Independencia clientes | ✅ | 4.5 min. Stock 292/367 → carrito $1,003.94 (18 SKUs) sin "Validación de saldo" → entrega futura de D06702 desde CALIFORNIA. **Sobrepago ejercitado por primera vez en corrida:** al pasar a `/pay` el total bajó a $1,003.34 (descuento en EFECTIVO) → pendiente $-0.60 → borra pagos y repaga → regalo +$9.99 → efectivo $1,013.33 |
| 6 Venta efectivo + cliente | ✅  | 6.8 min. Carrito al azar $1,005.61 → "Validación de saldo" con 6/23 sin stock → 1 ronda de reemplazo → $1,000.60 + regalo $9.99 → efectivo $1,010.59. Consulta anticipada de stock no disponible |
| 7 Venta entrega futura efectivo | ✅  | 4.5 min. Consulta anticipada de stock OK (295/367) → carrito $1,359.52 (17 SKUs) sin "Validación de saldo" → entrega futura de M03691 desde MALL DEL NORTE → regalo +$9.99 → efectivo $1,369.51. El intento anterior falló por la consulta con 401 (SUITE, corregido) |
| 2, 5 | ⏭ | Se saltan: sin `E2E_004_126_OFERTA_*` ni `E2E_004_126_CREDITO` en el `.env` |
| 4 Autorización supervisor | ✅  | 2.6 min. Primera corrida con trama real en FE 1.14.0: inputs ocultos `_card_scan_input` / `_pass_input` OK. Carrito de 12 SKUs sin consulta de stock (no pasa por Continuar) |

#### 2026-10-27 · 004-112 · FE `pbd-9-sync-develop`

Estado 2026-10-27 · FE `pbd-9-sync-develop` · caja **004-112** (PC local, cada caso por separado y suite completa sin el Caso 2):

| Caso | Estado | Notas |
|---|---|---|
| 1 Suspensión única | ✅ | — |
| 2 Oferta Especial | ⏭ | Se salta: `E2E_004_112_OFERTA_*` no vigente (H**** sin validar) |
| 3 Independencia clientes | ✅ | Carrito $1,185–$1,382 con el pool de 25 SKUs |
| 4 Autorización supervisor | ✅ | — |
| 5 Cuotas crédito | ✅ | Revisa todas las cédulas y usa la de mayor cupo; modales por rol (ver FE `pbd-9-sync-develop`) |
| 6 Venta efectivo + cliente | ✅ | — |
| 7 Venta entrega futura efectivo | ✅ | Falló una vez por "Fuera de línea" (entorno) y otra por el calendario; ambos con reintento |

#### 2026-10-16 · 004-150 · FE 1.13.0

Estado 2026-10-16 · FE 1.13.0 · caja 004-150 (cada caso corrido por separado en `pos4-dev`):

| Caso | Estado | Notas |
|---|---|---|
| 1 Suspensión única | ✅ | `SuspendedTxDialog` espera que cargue la tabla (antes contaba 0 radios) y su `modal` quedó acotado al `.p-dialog` |
| 2 Oferta Especial | ❌ **datos** | `GET /api/offers/v1/special-offer` → 404 para la oferta configurada en `.env` y para la anterior ("Advertencia – No se encontraron datos."). UI y selectores OK |
| 3 Independencia clientes | ✅ | Entrega futura con flujo +/Tab; carrito acotado (D-07); D-01 capturado como aviso efímero |
| 4 Autorización supervisor | ✅ | — |
| 5 Cuotas crédito | ✅ | `CreditoPyccaForm` reescrito (p-select por teclado, blur de "Valor a pagar", modales de datos de cliente y seguros); carrito de $500–$1,000 |
| 6 Venta efectivo + cliente | ✅ | Carrito $1,000–$1,500 (D-07); regalo +$2.99; sobrepago por descuento de colaborador (10% EFECTIVO) → borra y repaga (implementado, aún no ejercitado en corrida) |
| 7 Venta entrega futura efectivo | ✅ | Mismo flujo de entrega que el Caso 3 |
