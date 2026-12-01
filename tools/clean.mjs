// Limpia las evidencias de la corrida anterior (videos, traces, html-report y
// capturas sueltas). Lo usan los scripts de npm antes de cada corrida de casos.
// OJO: borra la evidencia de la corrida anterior; no correr con otra suite activa.
import fs from 'node:fs';

fs.rmSync('evidencias/test-results', { recursive: true, force: true });
fs.rmSync('evidencias/html-report', { recursive: true, force: true });
if (fs.existsSync('evidencias')) {
  for (const f of fs.readdirSync('evidencias')) {
    if (f.endsWith('.png')) fs.rmSync(`evidencias/${f}`);
  }
}
fs.mkdirSync('evidencias/test-results', { recursive: true });
