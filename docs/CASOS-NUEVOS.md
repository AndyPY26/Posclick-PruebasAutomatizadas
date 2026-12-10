# Casos nuevos: `context.md` (RAG) + MCP de Playwright

> Une las antiguas `generar-casos.md` y `PLANTILLA-CASO-NUEVO.md` (2026-12-10).

## 1. ¿Agente o a mano?

| Situación | Qué usar |
|---|---|
| Caso nuevo, con Claude Code en este repo | **`/caso-agent`** con el bloque de la §3. Encadena mapear → generar → verificar → 🛑 permiso → ejecutar → parche (ver `README.md` §8) |
| Otro LLM, o paso a paso | El prompt de la §2 y el flujo de la §4 |
| Sin MCP | `npx playwright codegen http://localhost:4200`: graba clicks y genera selectores; luego pedile al LLM que lo limpie al estilo de la suite |

`context.md` funciona como **base de conocimiento (RAG)**: reglas, selectores, trucos, datos y
defectos ya conocidos. Cuanto más actualizado esté, menos exploración en vivo hace falta.

## 2. Prompt para copiar

```
Vas a generar un nuevo caso E2E para la suite POSCLICK.

FUENTES DE VERDAD (en este orden):
1. CLAUDE.md y context.md — reglas, selectores conocidos, trucos, datos, defectos.
   Úsalos PRIMERO. Si el selector o el flujo ya está documentado, reutilízalo tal cual.
2. tests/fixtures/pos.fixture.ts, tests/support/dom.ts, tests/fixtures/dataset.ts
   y las Page Objects de tests/pages/ — helpers ya implementados. Reutilízalos.
3. Playwright MCP (browser_*) — SOLO para lo que NO esté en 1 ni en 2.
   Para cada selector nuevo: browser_snapshot de la pantalla, confirmar unicidad con
   browser_evaluate (querySelectorAll(...).length === 1) y decirme por qué lo elegiste,
   siguiendo la jerarquía de docs/ARQUITECTURA.md §1.3 (ID del FE primero).
   Prohibido XPath posicional.

CASO A GENERAR:
- Objetivo: <...>
- Precondiciones: <...>
- Pasos: <...>
- Resultado esperado: <...>
- Criterios de aceptación: <...>
- Datos: <qué variable del .env usa>

ENTREGABLE:
1. El caso en el estilo de tests/pos-flujos-avanzados.spec.ts: el spec sin selectores,
   los selectores dentro de las Page Objects, retries:0, workers:1, mock de impresión.
2. Un parche sugerido para context.md (Selectores clave / Trucos no obvios).
3. Si el DOM no coincide con context.md, avísamelo explícitamente.
```

## 3. Cómo llenar el bloque `CASO A GENERAR`

| Campo | Qué poner | Ejemplo |
|---|---|---|
| **Objetivo** | Qué se valida, en una frase | *"Una devolución parcial actualiza el stock."* |
| **Precondiciones** | Estado previo: caja, cliente, factura, cupo | *"Caja abierta, factura de hoy con 2 ítems."* |
| **Pasos** | Lista numerada en lenguaje de usuario, sin selectores | *"1. Entrar a Devoluciones. 2. Buscar factura…"* |
| **Resultado esperado** | Qué pasa en la UI y en el sistema | *"Modal con monto a reembolsar; stock +1."* |
| **Criterios de aceptación** | Las aserciones concretas | *"Mensaje `Devolución exitosa` visible."* |
| **Datos** | Variable del `.env`, nunca el valor | *"Cédula de `E2E_CEDULA_POOL`."* |

Sin criterios de aceptación no hay prueba: es un script de clicks.

## 4. Flujo en dos vueltas

```
Caso nuevo
  ├─ ¿Documentado en context.md / Pages? ── sí ──► usar directo
  └─ no ──► Vuelta 1: explorar con MCP (snapshot + selectores, SIN escribir el spec)
              └─► revisás la lista y confirmás los dudosos
                    └─► Vuelta 2: generar el spec + parche a context.md
                          └─► typecheck → 1.ª corrida headed (con permiso) → ✅ → firmar context.md
```

Separar exploración y generación da mejores resultados que pedir todo junto.

## 5. Reglas prácticas

- **Un caso = una sesión de MCP**, con objetivo. Explorar sin rumbo inventa selectores.
- **Snapshot antes de clickear**, para confirmar que está en la pantalla correcta.
- **El MCP corre contra el POS real**: si el caso toca caja, stock o cupo, avisalo antes.
- **El LLM no ve los datos reales** (stock, cupo): garantizarlos es tarea tuya, como en el Caso 5.
- **Flujos largos, por partes**: primero el método en la Page y después el `test(...)`.

