'use strict';

// Piezas sin estado de sesión que comparten el CLI y los tests: progreso del plan,
// veredicto del audit, comandos de verificación, bloqueo por carpeta y procesos con límite de tiempo.

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const IS_WIN = process.platform === 'win32';
const EXIT_BLOCKED = 2;
const EXIT_LOCKED = 3;
const EXIT_PAUSED = 4;
const EXIT_TIMEOUT = 124;

// ---------------------------------------------------------------- plan.md

function parsePlan(text) {
  let done = 0;
  let pending = 0;
  let nextTask = '';
  for (const l of String(text || '').split(/\r?\n/)) {
    if (/^\s*[-*]\s*\[[xX]\]\s+/.test(l)) done += 1;
    else if (/^\s*[-*]\s*\[\s\]\s+/.test(l)) {
      pending += 1;
      if (!nextTask) nextTask = l.replace(/^\s*[-*]\s*\[\s\]\s+/, '').trim();
    }
  }
  return { done, pending, total: done + pending, nextTask };
}

// Compara el plan antes y después de un build. En modo "una tarea" es normal que queden
// pendientes: solo es un problema que no haya avanzado ninguna.
function planBlocker(before, after, runAll) {
  if (!after.pending) return null;
  if (runAll) {
    return { kind: 'incomplete', reason: `Quedaron ${after.pending}/${after.total} tareas sin completar en plan.md.` };
  }
  if (after.done > before.done || after.pending < before.pending) return null;
  return { kind: 'no-progress', reason: `El agente terminó sin completar la tarea: ${after.nextTask}` };
}

// ---------------------------------------------------------------- texto del agente

const EXPLICIT_BLOCKER = /^[^\p{L}\p{N}]*BLOQUEAD[OA][\s*_`]*[:—–-]/iu;
const HINT_BLOCKER =
  /(no está en ejecución|dockerDesktopLinuxEngine|Permission denied|permission check failed|espera tu aprobación|requiere tu aprobación|no pude continuar)/i;

// allowHints: las pistas sueltas ("Permission denied"...) solo valen si la fase no avanzó;
// un agente que resolvió el problema también las menciona en su resumen.
function findTextBlocker(text, allowHints) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let idx = lines.findIndex((l) => EXPLICIT_BLOCKER.test(l));
  if (idx < 0 && allowHints) idx = lines.findIndex((l) => HINT_BLOCKER.test(l));
  if (idx < 0) return null;
  return {
    kind: 'explicit',
    reason: lines[idx].replace(/^[#>*\-\s`]+/, '').replace(/\*\*/g, '').trim().slice(0, 200),
    detail: lines.slice(idx, idx + 4).join('\n').replace(/\*\*/g, '').slice(0, 420),
  };
}

// Solo aprueba un APROBADO inequívoco: ante la duda, el audit no está aprobado.
function isAuditApproved(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[*_`#.\s]/g, ''))
    .filter(Boolean);
  if (!lines.length) return false;
  if (lines[0] !== 'APROBADO' && lines[lines.length - 1] !== 'APROBADO') return false;
  return !/\.\w{1,6}:\d+/.test(text);
}

// ---------------------------------------------------------------- verify

function detectVerifySteps(cwd) {
  const custom = path.join(cwd, 'docs', 'factory', 'verify.json');
  if (fs.existsSync(custom)) {
    let commands;
    try {
      commands = JSON.parse(fs.readFileSync(custom, 'utf8')).commands;
    } catch (err) {
      throw new Error(`docs/factory/verify.json no es un JSON válido: ${err.message}`);
    }
    if (!Array.isArray(commands) || !commands.every((c) => typeof c === 'string' && c.trim())) {
      throw new Error('docs/factory/verify.json debe tener la forma { "commands": ["npm test"] }');
    }
    return commands.map((c) => ({ cmd: c, args: [], label: c, shell: true }));
  }

  const pkgPath = path.join(cwd, 'package.json');
  if (fs.existsSync(pkgPath)) {
    let scripts = {};
    try {
      scripts = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).scripts || {};
    } catch {
      scripts = {};
    }
    const steps = [];
    if (scripts.build) steps.push({ cmd: 'npm', args: ['run', 'build'], label: 'npm run build' });
    if (scripts.test && !String(scripts.test).includes('no test specified')) {
      steps.push({ cmd: 'npm', args: ['test'], label: 'npm test' });
    }
    if (steps.length) return steps;
  }
  const has = (f) => fs.existsSync(path.join(cwd, f));
  if (has('Cargo.toml')) return [{ cmd: 'cargo', args: ['test'], label: 'cargo test' }];
  if (has('go.mod')) return [{ cmd: 'go', args: ['test', './...'], label: 'go test ./...' }];
  if (has('pyproject.toml') || has('pytest.ini')) return [{ cmd: 'pytest', args: [], label: 'pytest' }];
  return [];
}

// ---------------------------------------------------------------- una ejecución por carpeta

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

// El dueño toca el fichero en cada latido. Sin latido reciente, el PID es de otro
// programa que lo ha reutilizado.
const LOCK_STALE_MS = 2 * 60 * 1000;

function readLock(file) {
  try {
    const ageMs = Date.now() - fs.statSync(file).mtimeMs;
    let owner = null;
    try {
      owner = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      owner = null;
    }
    return { owner, ageMs };
  } catch {
    return null;
  }
}

// Quién está trabajando ahora en la carpeta, o null si nadie.
function lockOwner(file) {
  const held = readLock(file);
  return held && held.owner && held.ageMs < LOCK_STALE_MS && pidAlive(held.owner.pid) ? held.owner : null;
}

function acquireLock(file, owner) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; i < 5; i += 1) {
    try {
      fs.writeFileSync(file, JSON.stringify(owner), { flag: 'wx' });
      return { ok: true };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const held = readLock(file);
    if (!held) continue;
    // Reciente y sin dueño legible: otro proceso lo está creando ahora mismo.
    const fresh = held.ageMs < LOCK_STALE_MS;
    if (fresh && (!held.owner || pidAlive(held.owner.pid))) return { ok: false, owner: held.owner || {} };
    try {
      fs.unlinkSync(file);
    } catch {
      // Otro proceso lo ha retirado antes
    }
  }
  return { ok: false, owner: {} };
}

function touchLock(file) {
  try {
    const now = new Date();
    fs.utimesSync(file, now, now);
  } catch {
    // Se reintenta en el siguiente latido
  }
}

function releaseLock(file, runId) {
  const held = readLock(file);
  if (!held || !held.owner || held.owner.runId !== runId) return;
  try {
    fs.unlinkSync(file);
  } catch {
    // Quedará como caducado
  }
}

// ---------------------------------------------------------------- procesos

const ACTIVE = new Set();

function killTree(child) {
  if (!child || !child.pid) return;
  if (IS_WIN) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // El grupo ya no existe
  }
}

function killAll() {
  for (const child of ACTIVE) killTree(child);
  ACTIVE.clear();
}

// Lanza un proceso que siempre termina: por sí mismo, por inactividad (idleMs) o por
// duración total (totalMs). No espera a nietos en segundo plano que retengan la salida.
// onStdout recibe (texto, markDone); markDone avisa de que el resultado ya está completo.
function runProcess(spec, opts = {}) {
  const { env, stdin = null, onStdout, onStderr, idleMs = 0, totalMs = 0, exitGraceMs = 3000, doneGraceMs = 60000 } = opts;
  return new Promise((resolve) => {
    let settled = false;
    let finished = false;
    let timedOut = null;
    let idleTimer = null;
    let totalTimer = null;
    let graceTimer = null;

    const child = spawn(spec.cmd, spec.args, {
      env,
      shell: Boolean(spec.shell),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: !IS_WIN,
    });
    ACTIVE.add(child);

    const settle = (code, error = null) => {
      if (settled) return;
      settled = true;
      for (const t of [idleTimer, totalTimer, graceTimer]) clearTimeout(t);
      ACTIVE.delete(child);
      for (const s of [child.stdin, child.stdout, child.stderr]) if (s) s.destroy();
      child.unref();
      resolve({ code: timedOut ? EXIT_TIMEOUT : code, timedOut, error });
    };
    const abort = (why) => {
      if (settled || timedOut) return;
      timedOut = why;
      killTree(child);
      clearTimeout(graceTimer);
      graceTimer = setTimeout(() => settle(EXIT_TIMEOUT), exitGraceMs);
    };
    const bump = () => {
      if (!idleMs || timedOut || finished || settled) return;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => abort('idle'), idleMs);
    };
    // El agente ya entregó su resultado: si no cierra, no se le espera eternamente.
    const markDone = () => {
      if (finished || settled || timedOut) return;
      finished = true;
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      graceTimer = setTimeout(() => {
        killTree(child);
        settle(0);
      }, doneGraceMs);
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      if (settled) return;
      bump();
      if (onStdout) onStdout(text, markDone);
    });
    child.stderr.on('data', (text) => {
      if (settled) return;
      bump();
      if (onStderr) onStderr(text);
    });
    child.stdin.on('error', () => {});
    child.on('error', (err) => settle(1, err));
    child.on('exit', (code) => {
      if (settled) return;
      const c = typeof code === 'number' ? code : 1;
      clearTimeout(graceTimer);
      graceTimer = setTimeout(() => {
        if (!IS_WIN) killTree(child);
        settle(c);
      }, exitGraceMs);
    });
    child.on('close', (code) => settle(typeof code === 'number' ? code : 1));

    if (stdin === null) child.stdin.end();
    else child.stdin.end(stdin);
    if (totalMs) totalTimer = setTimeout(() => abort('total'), totalMs);
    bump();
  });
}

module.exports = {
  EXIT_BLOCKED,
  EXIT_LOCKED,
  EXIT_PAUSED,
  EXIT_TIMEOUT,
  parsePlan,
  planBlocker,
  findTextBlocker,
  isAuditApproved,
  detectVerifySteps,
  acquireLock,
  lockOwner,
  touchLock,
  releaseLock,
  runProcess,
  killAll,
};
