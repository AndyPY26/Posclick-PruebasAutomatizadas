import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';

// Carga credenciales y datos de prueba desde .env (ver .env.example). Se hace
// aquí para que globalSetup y los workers los hereden en process.env.
// quiet: dotenv >= 17 imprime un aviso en cada proceso (config + workers).
dotenv.config({ quiet: true });

// Las utilidades de tests/utils (p.ej. explorar-skus) son un proyecto aparte,
// "utilidades", que solo existe si se lo pide por nombre (npm run explorar:skus
// → --project=utilidades). Así `npx playwright test` a secas nunca las corre.
const pideUtilidades = process.argv.some((a) => a.includes('utilidades'));

// Cada corrida guarda su evidencia en su propia carpeta con fecha y hora:
// evidencias/corridas/AAAA-MM-DD_HH-mm-ss/. Así no se pisa la anterior y la
// evidencia se acumula hasta correr `npm run clean`. Se fija una sola vez en
// el proceso principal; globalSetup y el worker la heredan por process.env
// (el worker vuelve a evaluar este archivo y reutiliza el valor heredado).
if (!process.env.E2E_CORRIDA_DIR) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const sello = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  process.env.E2E_CORRIDA_DIR = `./evidencias/corridas/${sello}`;
}
const CORRIDA = process.env.E2E_CORRIDA_DIR;
// `playwright test --list` no corre nada: sin reportes, para no dejar carpetas vacías.
const soloLista = process.argv.includes('--list');

const usoComun = {
  ...devices['Desktop Chrome'],
  // El SSO de Azure AD redirige a http://localhost:4200: el navegador
  // DEBE correr en la misma máquina que la app (ver README de la suite).
  launchOptions: { args: ['--no-sandbox'] },
};

/**
 * Configuración para la suite E2E de POSCLICK.
 *
 * Requisitos cubiertos:
 *  - Ejecución estrictamente secuencial (fullyParallel: false, workers: 1)
 *  - Evidencias en ./evidencias/corridas/<fecha_hora>/ (una carpeta por
 *    corrida, se acumulan hasta `npm run clean`): video de cada prueba
 *    (pase o falle); trace y screenshot automático solo cuando falla.
 *  - Sin reintentos: cada caso toca datos reales del POS, un reintento
 *    automático generaría transacciones duplicadas.
 */
export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  outputDir: `${CORRIDA}/test-results`,

  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15 * 60 * 1000,
  expect: { timeout: 20_000 },

  reporter: soloLista
    ? [['list']]
    : [
        ['list'],
        ['html', { outputFolder: `${CORRIDA}/html-report`, open: 'never' }],
        ['json', { outputFile: `${CORRIDA}/resultados.json` }],
      ],

  use: {
    baseURL: 'http://localhost:4200',
    video: 'on',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
    ignoreHTTPSErrors: true,
    viewport: { width: 1400, height: 900 },
  },

  projects: [
    { name: 'chromium-pos', testIgnore: '**/utils/**', use: usoComun },
    ...(pideUtilidades ? [{ name: 'utilidades', testMatch: '**/utils/**/*.spec.ts', use: usoComun }] : []),
  ],
});
