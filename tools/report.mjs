// Abre el reporte HTML de una corrida guardada en evidencias/corridas/.
//   npm run report                          → la corrida más reciente
//   npm run report -- 2026-12-10_15-42-07   → una corrida concreta
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const base = 'evidencias/corridas';
const corridas = fs.existsSync(base)
  ? fs.readdirSync(base).filter((d) => fs.existsSync(`${base}/${d}/html-report/index.html`)).sort()
  : [];
if (corridas.length === 0) {
  console.error(`[report] no hay reportes en ${base}/. Corre un caso primero.`);
  process.exit(1);
}
const pedida = process.argv[2];
if (pedida && !corridas.includes(pedida)) {
  console.error(`[report] no existe la corrida "${pedida}". Disponibles:\n  ${corridas.join('\n  ')}`);
  process.exit(1);
}
const corrida = pedida ?? corridas[corridas.length - 1];
console.log(`[report] corrida ${corrida} (${corridas.length} guardadas)`);
const r = spawnSync('npx', ['playwright', 'show-report', `${base}/${corrida}/html-report`], {
  stdio: 'inherit',
  shell: true,
});
process.exit(r.status ?? 0);
