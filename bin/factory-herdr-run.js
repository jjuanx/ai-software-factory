#!/usr/bin/env node
'use strict';

// Persistent wrapper used by the Herdr Factory mod so panes/tabs never vanish
// when factory-cli.js finishes (exit 0) or blocks with an error (exit 1).
const path = require('path');
const { spawnSync } = require('child_process');

const cliPath = path.join(__dirname, 'factory-cli.js');
const cliArgs = process.argv.slice(2);
let phaseLabel = 'factory';
for (let i = 0; i < cliArgs.length; i += 1) {
  const a = cliArgs[i];
  if (a === '--effort' || a === '--agent' || a === '--max-rounds') {
    i += 1;
    continue;
  }
  if (!a.startsWith('-')) {
    phaseLabel = a;
    break;
  }
}

console.log(`\n=== AI Software Factory · ${phaseLabel} ===`);
console.log(`Directorio: ${process.cwd()}\n`);

const res = spawnSync(process.execPath, [cliPath, ...cliArgs], {
  stdio: 'inherit',
  env: process.env,
});

const code = typeof res.status === 'number' ? res.status : 1;
if (code === 0) {
  console.log(`\n=== [Factory] '${phaseLabel}' completado OK (exit 0). El terminal queda abierto. ===\n`);
} else if (code === 2) {
  console.error(`\n=== ⚠️  [Factory] '${phaseLabel}' BLOQUEADA — Requiere tu acción / feedback. ===`);
  console.error(`Revisa el motivo arriba o usa los botones de Reintentar / Responder en el panel [Factory].\n`);
} else {
  console.error(`\n=== ❌ [Factory] '${phaseLabel}' falló (exit ${code}). Revisa el error arriba. ===\n`);
}

// Hand over to an interactive shell so Herdr keeps the pane/tab open and usable.
if (process.platform === 'win32') {
  spawnSync('powershell.exe', ['-NoLogo'], { stdio: 'inherit', env: process.env });
} else {
  const sh = process.env.SHELL || '/bin/bash';
  spawnSync(sh, ['-i'], { stdio: 'inherit', env: process.env });
}
