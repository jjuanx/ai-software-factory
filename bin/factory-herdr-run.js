#!/usr/bin/env node
'use strict';

// Persistent wrapper used by the Herdr Factory mod so panes/tabs never vanish
// when factory-cli.js finishes (exit 0) or blocks with an error (exit 1).
const path = require('path');
const { spawn } = require('child_process');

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

// Ctrl+C detiene la factoría, no este envoltorio: la pestaña debe seguir abierta.
process.on('SIGINT', () => {});

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env: process.env });
    child.on('error', (err) => {
      console.error(`No se pudo ejecutar ${cmd}: ${err.message}`);
      resolve(1);
    });
    child.on('exit', (code) => resolve(typeof code === 'number' ? code : 1));
  });
}

(async () => {
  const code = await run(process.execPath, [cliPath, ...cliArgs]);
  if (code === 0) {
    console.log(`\n=== [Factory] '${phaseLabel}' completado OK (exit 0). El terminal queda abierto. ===\n`);
  } else if (code === 2) {
    console.error(`\n=== ⚠️  [Factory] '${phaseLabel}' BLOQUEADA — Requiere tu acción / feedback. ===`);
    console.error(`Revisa el motivo arriba o usa los botones de Reintentar / Responder en el panel [Factory].\n`);
  } else if (code === 4) {
    console.log(`\n=== [Factory] '${phaseLabel}' en pausa. Pulsa Continuar en el panel [Factory] o ejecuta: factory resume ===\n`);
  } else if (code === 130) {
    console.log(`\n=== [Factory] '${phaseLabel}' detenida. Los cambios hechos siguen en la carpeta. ===\n`);
  } else if (code === 3) {
    console.error(`\n=== [Factory] '${phaseLabel}' no se ha iniciado: ya hay otra ejecución en esta carpeta. ===\n`);
  } else {
    console.error(`\n=== ❌ [Factory] '${phaseLabel}' falló (exit ${code}). Revisa el error arriba. ===\n`);
  }

  // Hand over to an interactive shell so Herdr keeps the pane/tab open and usable.
  if (process.platform === 'win32') await run('powershell.exe', ['-NoLogo']);
  else await run(process.env.SHELL || '/bin/bash', ['-i']);
})();
