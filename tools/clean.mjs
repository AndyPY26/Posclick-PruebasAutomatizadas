// Borra la evidencia de TODAS las corridas guardadas. Ya no se ejecuta solo:
// cada corrida guarda su evidencia en evidencias/corridas/<fecha_hora>/ y se
// acumula hasta que alguien corre `npm run clean`.
//
// Borra:   evidencias/corridas/ (videos, traces, reportes, capturas de cada corrida)
//          y los restos del formato anterior (test-results/, html-report/, *.png sueltos).
// Conserva: evidencias/skus-<centro>.json (reportes de `npm run explorar:skus`).
//
// OJO: no correrlo con una suite activa: le rompe los traces a esa corrida.
import fs from 'node:fs';

for (const dir of ['evidencias/corridas', 'evidencias/test-results', 'evidencias/html-report']) {
  fs.rmSync(dir, { recursive: true, force: true });
}
if (fs.existsSync('evidencias')) {
  for (const f of fs.readdirSync('evidencias')) {
    if (f.endsWith('.png') || f === 'resultados.json') fs.rmSync(`evidencias/${f}`);
  }
}
console.log('[clean] evidencia de corridas anteriores borrada (se conservan evidencias/skus-*.json)');
