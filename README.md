# Suite E2E POSCLICK

Pruebas end-to-end con [Playwright](https://playwright.dev/) + TypeScript para el POS **POSCLICK**.

## Índice

1. [Propósito y alcance](#1-propósito-y-alcance)
2. [Organización del repositorio](#2-organización-del-repositorio)
3. [Mapa global (consolidado)](#3-mapa-global-consolidado)
4. [Cómo corre un test](#4-cómo-corre-un-test)
5. [Instalación y configuración](#5-instalación-y-configuración)
6. [Ejecución local](#6-ejecución-local)
7. [Reglas críticas](#7-reglas-críticas)
8. [Agentes y skills](#8-agentes-y-skills)
9. [Evidencias y diagnóstico](#9-evidencias-y-diagnóstico)
10. [Dónde está el detalle](#10-dónde-está-el-detalle)

---

## 1. Propósito y alcance

- **App bajo prueba:** `http://localhost:4200` (Angular + PrimeNG, SSO Azure AD) · FE/BE `1.14.0`.
- **Caja:** cualquiera; la suite detecta sola el centro y usa un pool general de SKUs.
- ⚠️ **Transacciones reales:** cada corrida mueve stock, caja y cupo de crédito del POS.

| # | Caso | Cobra | Se salta si… |
|---|---|---|---|
| 1 | Suspensión única y recuperación unitaria | No | — |
| 2 | Proforma de Oferta Especial → factura | Efectivo | ninguna oferta de `E2E_OFERTA_POOL` es válida en la caja (lo verifica `globalSetup`) |
| 3 | Independencia cliente de facturación / persona de retiro | Efectivo | — |
| 4 | Autorización de supervisor con lector de tarjeta | No | — |
| 5 | Cuotas Crédito PYCCA: pantalla vs. documento | Crédito (consume cupo) | `E2E_CREDITO_POOL` vacío |
| 6 | Venta en efectivo con cliente CLUB PYCCA | Efectivo | — |
| 7 | Venta con entrega futura + efectivo | Efectivo | — |

El estado de cada caso (✅ / ❌ / ⏭) y los defectos D-01…D-09 viven en
[`context.md` → Estado conocido](./context.md#estado-conocido).

## 2. Organización del repositorio

```
e2e/
├── playwright.config.ts   # workers:1, retries:0, video siempre, trace en fallo
├── global-setup.ts        # login SSO → detecta centro → abre caja (una vez)
├── .env / .env.example    # credenciales y datos (el .env no se versiona)
├── context.md             # fuente de verdad: selectores, trucos, estado, defectos
├── CLAUDE.md              # reglas no negociables para el asistente
├── sync.ps1               # copia el repo al servidor pos4-dev
├── Plantilla - Casos de pruebas POSCLICK.ods  # registro de casos y corridas (§9)
├── Plantilla Reporte de bugs.xlsx             # registro de defectos (§9)
├── docs/                  # arquitectura, operación, casos nuevos, acceso SSH
├── tools/                 # clean.mjs (borra evidencias) · report.mjs (abre el último reporte)
├── .claude/               # skills y el agente /caso-agent
├── tests/
│   ├── pos-flujos-avanzados.spec.ts  # los 7 casos: solo intención de negocio
│   ├── fixtures/          # datos (skus.json, centros.ts, dataset.ts) + fixture `pos`
│   ├── pages/             # Page Objects: una clase por pantalla; aquí viven los selectores
│   ├── support/           # dom.ts (mañas de PrimeNG) · stock.ts y oferta.ts (consultas al backend)
│   │                      #   sesion-api.ts · registro-skus.ts · carrito-con-tope.ts
│   └── utils/             # explorar-skus: utilidad de datos, no es un caso
└── evidencias/corridas/   # una carpeta por corrida: videos, traces, capturas, reporte (generado)
```

| Capa | Responsabilidad | Se toca cuando… |
|---|---|---|
| `spec` | **Qué** se valida (negocio) | cambia una regla de negocio |
| `pages/` | **Dónde** está cada elemento | cambia un selector o una pantalla |
| `support/` | **Cómo** interactuar con PrimeNG | aparece una maña nueva del DOM |
| `fixtures/` + `.env` | **Con qué datos** | cambia un SKU, una cédula o un centro |

## 3. Mapa global (consolidado)

```mermaid
flowchart TD
    ENV[".env"] --> DATA["fixtures/<br/>dataset.ts · centros.ts · skus.json"]
    RUN["npm test / test:casoN"] --> GS
    GS["global-setup.ts<br/>login SSO · CAJA_ACTUAL · abre caja"] --> FIX
    FIX["fixture pos<br/>mock impresión · login · Facturación"] --> SPEC
    DATA --> SPEC["spec<br/>intención de negocio"]
    SPEC --> PAGES["pages/<br/>selectores"]
    PAGES --> SUP["support/<br/>dom.ts · stock.ts"]
    SUP --> POS[("POS real :4200")]
    POS --> EVI["evidencias/corridas/fecha_hora/<br/>video · trace · reporte"]
    EVI --> RES{"¿Resultado?"}
    RES -- rojo --> DIAG["diagnosticar-fallo-pos"]
    RES -- verde --> ACT["actualizar-context"]
    ACT --> CTX["context.md<br/>firma QA"]
```

## 4. Cómo corre un test

1. **`npm test`** (o `test:casoN`) crea `evidencias/corridas/<fecha_hora>/`: la evidencia anterior se conserva.
2. **Datos:** el `.env` alimenta `fixtures/` (SKUs, cédulas, datos del centro). Se leen al usarse.
3. **Setup global:** `global-setup.ts` hace login, publica `CAJA_ACTUAL`, libera entregas de caja
   pendientes y deja la caja abierta.
4. **Por cada test** (modo serial):
   - los saltos por datos del centro (Casos 2 y 5) se evalúan **antes** de abrir el navegador;
   - el fixture `pos` hace mock de impresión → login → caja → Facturación;
   - el spec dice *qué* hacer, `pages/` *dónde* y `support/` *cómo*.
5. **Resultado:** video siempre; trace y captura solo en fallo. Si un caso falla, los siguientes
   del bloque serial quedan como skipped.
6. **Cierre:** rojo → diagnóstico; verde → parche a `context.md` → firma QA.
   En ambos casos se registra el resultado en las [plantillas](#registro-de-resultados-plantillas).

Los SKUs que no existen o no tienen stock en la caja se descartan y reemplazan solos
(detalle en [`docs/OPERACION.md`](./docs/OPERACION.md)).

## 5. Instalación y configuración

```bash
npm install
npx playwright install chromium
cp .env.example .env              # PowerShell: Copy-Item .env.example .env
```

Completa el `.env` (valores: pídelos al equipo QA). **Obligatorias:**

| Variable | Uso |
|---|---|
| `E2E_SSO_EMAIL`, `E2E_SSO_PASSWORD` | Login SSO de Azure AD |
| `E2E_SUPERVISOR_TRAMA`, `E2E_SUPERVISOR_CLAVE` | Autorización de supervisor |
| `E2E_CODIGO_VENDEDOR` | Código de vendedor/asesor |
| `E2E_CEDULA_POOL` | Cédulas de clientes de prueba, separadas por coma |

**Opcionales:** `E2E_<centro>_*` (oferta, crédito, rango de efectivo por centro),
`E2E_CENTRO_ESPERADO` (modo estricto), `E2E_SEED` (repetir un carrito), `E2E_TELEFONO_ENTREGA`,
`E2E_SUPERVISOR_NOMBRE`. Lista completa con comentarios en `.env.example`.

Si falta una variable, el caso que la necesita falla diciendo cuál.

## 6. Ejecución local

El navegador corre en tu máquina y llega al POS de `pos4-dev` por túneles SSH (el SSO exige
`http://localhost:4200`). Acceso SSH por llave, una vez por máquina: [`docs/acceso-ssh.md`](./docs/acceso-ssh.md).

```bash
# 1. Túneles (una vez por sesión)
ssh -fN -L 4200:localhost:4200 pos4-dev
ssh -fN -L 3000:localhost:3000 pos4-dev
```

```powershell
# 2. Verificar (ambos deben dar 200)
curl.exe -s -o NUL -w "%{http_code}\n" http://localhost:4200/login
curl.exe -s -o NUL -w "%{http_code}\n" http://localhost:3000/api/configuration/v1/pos
```

```bash
# 3. Ejecutar
npm run typecheck              # chequeo de tipos, sin tocar el POS
npm run test:caso6             # un caso (caso1 … caso7)
npm run test:caso6 -- --headed # un caso viendo el navegador
npm test                       # los 7 casos (serial: se detiene en el primer fallo)
npm run report                 # reporte HTML de la última corrida
npm run clean                  # borra la evidencia de todas las corridas
```

Si los túneles se caen (*"Address already in use"* al reabrir): `Get-Process ssh | Stop-Process`.
Más consideraciones y fallas de entorno toleradas: [`docs/OPERACION.md`](./docs/OPERACION.md).

## 7. Reglas críticas

1. **`retries: 0`**: un reintento duplica transacciones reales.
2. **`workers: 1`, serial**: la caja es estado global. **Nunca** correr local y servidor a la vez en la misma caja.
3. **Mock de impresión antes de navegar**: sin impresora la app falla.
4. **Secretos solo en `.env`**: nunca en código, docs ni logs.
5. **El Caso 5 consume cupo de crédito** que no se repone.

Reglas completas: [`CLAUDE.md`](./CLAUDE.md) y [`context.md` → Reglas críticas](./context.md#reglas-críticas).

## 8. Agentes y skills

Viven en `.claude/`. Ninguno ejecuta contra el POS sin tu permiso ni firma un resultado.

| Skill | Cuándo | Qué hace |
|---|---|---|
| `mapear-pantalla-mcp` | Falta un selector o cambió el FE | Explora la pantalla con el MCP y propone locators verificados |
| `generar-caso-posclick` | Hay que escribir un caso nuevo | Escribe el caso al estilo de la suite y lo verifica (typecheck, `--list`, rúbrica) |
| `diagnosticar-fallo-pos` | Un caso salió rojo | Clasifica la causa: POS · ENTORNO · DATO · SUITE, con evidencia |
| `actualizar-context` | Un caso salió verde | Propone el parche a `context.md` (lo pegas y firmas tú) |

**¿Cuál uso?**

| Situación | Uso |
|---|---|
| Caso **nuevo** | `/caso-agent <objetivo, pasos, criterios>`: encadena las skills solo |
| Caso **existente** en rojo | `diagnosticar-fallo-pos` |
| Caso **existente** en verde | `actualizar-context` y luego firmas |
| Cambió el FE / falta un selector | `mapear-pantalla-mcp` |

```mermaid
flowchart LR
    A["/caso-agent"] --> B{"¿Faltan<br/>selectores?"}
    B -- sí --> M["mapear-pantalla-mcp"] --> G
    B -- no --> G["generar-caso-posclick"]
    G --> V["verificar<br/>(sin tocar el POS)"]
    V --> P["🛑 permiso QA"]
    P --> E["ejecutar 1 caso"]
    E -- verde --> U["actualizar-context<br/>CANDIDATO"]
    E -- rojo --> D["diagnosticar-fallo-pos"]
    D -- SUITE --> G
    D -- "DATO / ENTORNO / POS" --> X["ESCALADO"]
```

Máximo 3 intentos; el permiso vale para **una** corrida. Entrada de ejemplo:
[`docs/CASOS-NUEVOS.md`](./docs/CASOS-NUEVOS.md).

## 9. Evidencias y diagnóstico

Cada corrida tiene su carpeta `evidencias/corridas/<fecha_hora>/` (ej. `2026-12-10_15-42-07`):

| Salida | Dentro de la carpeta de la corrida | Cuándo |
|---|---|---|
| Video | `test-results/<caso>/video.webm` | siempre |
| Trace + captura | `test-results/<caso>/trace.zip` | solo en fallo |
| Capturas de pasos | `casoN-*.png` | siempre |
| Reporte HTML / JSON | `html-report/` · `resultados.json` | siempre |

```bash
npm run report                            # última corrida
npm run report -- 2026-12-10_15-42-07     # una corrida concreta
npx playwright show-trace evidencias/corridas/<fecha_hora>/test-results/**/trace.zip
npm run clean                             # borra todas las corridas guardadas
```

- La evidencia **se acumula** hasta correr `npm run clean` (los videos pesan: limpiá cada tanto).
  `clean` borra todas las corridas y conserva `evidencias/skus-*.json`.
- Cada corrida imprime su semilla (`[dataset] semilla aleatoria N`); con `E2E_SEED=N` en el `.env`
  se repite el mismo carrito para reproducir un rojo.

### Registro de resultados (plantillas)

En la raíz hay dos plantillas para llevar en orden lo que se ejecuta y lo que falla:

| Plantilla | Para qué | Cuándo se llena |
|---|---|---|
| [`Plantilla - Casos de pruebas POSCLICK.ods`](./Plantilla%20-%20Casos%20de%20pruebas%20POSCLICK.ods) | Diseño de los casos (TC-01…TC-07 = Casos 1…7), historial de corridas y resumen por caja | En cada ejecución |
| [`Plantilla Reporte de bugs.xlsx`](./Plantilla%20Reporte%20de%20bugs.xlsx) | Un defecto por fila: pasos, esperado/actual, evidencia, severidad, prioridad, estado y arreglo | Cuando un rojo se confirma como defecto del POS |

1. **Copia** las plantillas y trabaja sobre la copia; las de la raíz quedan como modelo.
2. **Después de cada corrida**, en la plantilla de casos:
   - hoja *Test Case*: resultado actual, resultado de prueba y comentarios;
   - hoja *Historial de corridas*: una fila por caso, con fecha, caja, versión FE/BE, corrida y resultado
     (borra antes la fila de ejemplo);
   - hojas *Resumen*: las celdas grises son fórmulas, no se editan; las amarillas se llenan a mano.
3. **Si salió rojo**, clasifícalo primero con `diagnosticar-fallo-pos`. Solo si la causa es **POS**, y no es
   un defecto ya conocido (D-01…D-09 en [`context.md`](./context.md#estado-conocido)), va al reporte de bugs.
   ENTORNO, DATO y SUITE se anotan solo en el historial.
4. En *Evidencia*, indica la carpeta de la corrida (`evidencias/corridas/<fecha_hora>/`) y guarda aparte el
   video o el trace: `npm run clean` los borra.

Nunca escribas credenciales ni tramas en las plantillas; las cédulas van enmascaradas (`******1234`).

## 10. Dónde está el detalle

| Documento | Contenido |
|---|---|
| [`context.md`](./context.md) | Selectores, trucos de PrimeNG, estado de casos, defectos, datos de prueba |
| [`docs/ARQUITECTURA.md`](./docs/ARQUITECTURA.md) | Capas, locators, TypeScript, guía de modificación |
| [`docs/OPERACION.md`](./docs/OPERACION.md) | Centros, pool de SKUs, carrito con tope, fallas toleradas, `explorar-skus` |
| [`docs/CASOS-NUEVOS.md`](./docs/CASOS-NUEVOS.md) | Casos nuevos: agente o a mano, prompt para copiar, flujo en dos vueltas, checklist |
| [`Plantilla - Casos de pruebas POSCLICK.ods`](./Plantilla%20-%20Casos%20de%20pruebas%20POSCLICK.ods) | Plantilla: casos, historial de corridas y resúmenes por caja |
| [`Plantilla Reporte de bugs.xlsx`](./Plantilla%20Reporte%20de%20bugs.xlsx) | Plantilla: registro de defectos |
| [`docs/acceso-ssh.md`](./docs/acceso-ssh.md) | Llave SSH y alias `pos4-dev` |
| [`CLAUDE.md`](./CLAUDE.md) | Reglas no negociables |
