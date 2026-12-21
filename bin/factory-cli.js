#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn, spawnSync, execFileSync } = require('child_process');
const core = require('./factory-core');

const IS_WIN = process.platform === 'win32';
const HOME_DIR = os.homedir();
const FACTORY_HOME = process.env.FACTORY_HOME || path.resolve(__dirname, '..');
const PROMPTS_DIR = path.join(FACTORY_HOME, 'prompts');
const CONFIG_FILE = path.join(HOME_DIR, '.ai-factory', 'config.json');
const RUNS_LOG_FILE = path.join(HOME_DIR, '.ai-factory', 'runs.jsonl');
let EFFORT = process.env.FACTORY_EFFORT || '';

const FACTORY_PRESETS = {
  'pattern-a': {
    id: 'pattern-a',
    name: 'Patrón A · Ahorro Claude',
    phaseAgents: { discover: 'gemini', spec: 'opus', plan: 'gemini', 'test-gen': 'gemini', build: 'gemini', qa: 'gemini', audit: 'opus' },
    phaseEfforts: { discover: 'medium', spec: 'high', plan: 'medium', 'test-gen': 'medium', build: 'medium', qa: 'medium', audit: 'high' },
  },
  'pattern-b': {
    id: 'pattern-b',
    name: 'Patrón B · Backend Crítico',
    phaseAgents: { discover: 'gemini', spec: 'gemini', plan: 'opus', 'test-gen': 'gemini', build: 'opus', qa: 'gemini', audit: 'gemini' },
    phaseEfforts: { discover: 'medium', spec: 'high', plan: 'high', 'test-gen': 'medium', build: 'high', qa: 'medium', audit: 'high' },
  },
  'full-gemini': {
    id: 'full-gemini',
    name: 'Full Gemini · Máximo ahorro',
    phaseAgents: { discover: 'gemini', spec: 'gemini', plan: 'gemini', 'test-gen': 'gemini', build: 'gemini', qa: 'gemini', audit: 'gemini' },
    phaseEfforts: { discover: 'medium', spec: 'high', plan: 'medium', 'test-gen': 'medium', build: 'medium', qa: 'medium', audit: 'high' },
  },
  'claude-heavy': {
    id: 'claude-heavy',
    name: 'Claude Heavy · Cross-Review Gemini',
    phaseAgents: { discover: 'gemini', spec: 'opus', plan: 'sonnet', 'test-gen': 'sonnet', build: 'sonnet', qa: 'gemini', audit: 'gemini' },
    phaseEfforts: { discover: 'medium', spec: 'high', plan: 'medium', 'test-gen': 'medium', build: 'medium', qa: 'medium', audit: 'high' },
  },
};

function loadFactoryConfig() {
  const def = FACTORY_PRESETS['pattern-a'];
  const fallback = {
    preset: 'pattern-a',
    phaseAgents: { ...def.phaseAgents },
    phaseEfforts: { ...def.phaseEfforts },
    projectRoots: [],
    autopilot: { enabled: false, pauseAfter: ['discover', 'spec'], buildAll: true, maxRounds: 2 },
  };
  try {
    if (!fs.existsSync(CONFIG_FILE)) return fallback;
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return {
      ...fallback,
      ...raw,
      phaseAgents: { ...fallback.phaseAgents, ...(raw.phaseAgents || {}) },
      phaseEfforts: { ...fallback.phaseEfforts, ...(raw.phaseEfforts || {}) },
      autopilot: { ...fallback.autopilot, ...(raw.autopilot || {}) },
    };
  } catch {
    return fallback;
  }
}

function saveFactoryConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function getConfiguredAgent(phase, fallback) {
  const cfg = loadFactoryConfig();
  return (cfg.phaseAgents && cfg.phaseAgents[phase]) || fallback;
}

function getConfiguredEffort(phase) {
  if (EFFORT) return EFFORT;
  const cfg = loadFactoryConfig();
  const key = phase === 'spec-plan' ? 'spec' : phase === 'build-fix' || phase === 'build-pro' ? 'build' : phase;
  return (cfg.phaseEfforts && cfg.phaseEfforts[key]) || '';
}

function appendRunLog(entry) {
  try {
    fs.mkdirSync(path.dirname(RUNS_LOG_FILE), { recursive: true });
    let branch = '';
    try {
      branch = execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      branch = '';
    }
    const record = {
      ts: new Date().toISOString(),
      project: path.basename(process.cwd()),
      cwd: process.cwd(),
      branch,
      ...entry,
    };
    fs.appendFileSync(RUNS_LOG_FILE, `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    // Non-fatal observability write
  }
}

function buildSanitizedEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.GEMINI_API_KEY;
  delete env.ANTIGRAVITY_API_KEY;

  const extraPaths = IS_WIN
    ? [
        path.join(FACTORY_HOME, 'bin'),
        process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : '',
        path.join(HOME_DIR, '.local', 'bin'),
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'claude') : '',
      ].filter(Boolean)
    : [
        path.join(FACTORY_HOME, 'bin'),
        path.join(HOME_DIR, '.local', 'bin'),
        '/usr/local/bin',
        '/opt/homebrew/bin',
      ];

  let currentPath = '';
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'path') {
      if (!currentPath && env[key]) currentPath = env[key];
      delete env[key];
    }
  }
  const merged = [...new Set([...extraPaths, ...currentPath.split(path.delimiter).filter(Boolean)])];
  const key = IS_WIN ? 'Path' : 'PATH';
  env[key] = merged.join(path.delimiter);
  if (IS_WIN) env.PATH = env[key];
  return env;
}

const SANITIZED_ENV = buildSanitizedEnv();

function usage() {
  const cfg = loadFactoryConfig();
  console.log(`AI Software Factory — Orquestador Multi-Motor (Patrón activo: ${cfg.preset})

Uso:
  factory [--effort <nivel>] <subcomando> [argumentos]

Flujo Express (3 pasos recomendados):
  spec-plan [--agent A] "<desc>"  Paso 1: Genera spec.md + plan.md en 1 pasada [${cfg.phaseAgents.spec}]
  build [--agent A] [--all]       Paso 2: Valida handoff e implementa [${cfg.phaseAgents.build}]
  verify                          Gate determinista: build y tests (o docs/factory/verify.json), 0 tokens
  audit [--agent A]               Paso 3: Cross-review read-only de git diff [${cfg.phaseAgents.audit}]
  autopilot "<issue>"             Issue nueva: Spec -> Plan -> Build tarea a tarea -> Verify -> Audit, con correcciones
  autopilot [--resume] ["<nota>"] Continúa donde se quedó; con --resume la nota responde al bloqueo
  pause                           Pausa el autopilot al terminar el paso actual
  resume ["<nota>"]               Continúa un autopilot en pausa, detenido o bloqueado
  stop                            Detiene ahora la ejecución de esta carpeta
            [--max-rounds N]      Rondas de corrección por gate (1-4, por defecto 2)

Flujo completo / utilidades:
  init [--force]                  Inicializa docs/factory/, .claude/settings.json, CLAUDE.md, GEMINI.md
  discover [--agent A] "<idea>"   Opcional: Office Hours (preguntas + intent.md) [${cfg.phaseAgents.discover}]
  spec [--agent A] "<desc>"       Genera intent.md y spec.md [${cfg.phaseAgents.spec}]
  plan [--agent A] [notas]        Divide spec.md en tareas atómicas [${cfg.phaseAgents.plan}]
  test-gen [--agent A] [notas]    Escribe tests TDD en rojo [${cfg.phaseAgents['test-gen']}]
  build-pro [--all]               Build complejo con Opus
  qa [--agent A] [notas]          QA funcional en qa-report.md [${cfg.phaseAgents.qa}]
  preset [pattern-a|pattern-b|full-gemini|claude-heavy]
                                  Muestra o cambia el patrón predefinido activo
  quota [set|calibrate]           Uso de la factoría en 5h / 7 días y % estimado de la suscripción
  worktree <list|add|remove>      Gestiona git worktrees aislados
  status                          Estado de artefactos y progreso de plan.md
  ui                              Arranca la interfaz web local (puerto 4321)
  help                            Muestra esta ayuda`);
}

function normalizeEffort(raw) {
  const val = String(raw || '').trim().toLowerCase();
  const map = {
    low: 'low',
    bajo: 'low',
    medium: 'medium',
    medio: 'medium',
    high: 'high',
    alto: 'high',
    max: 'max',
    maximo: 'max',
    'máximo': 'max',
  };
  if (!map[val]) {
    console.error(`Error: Nivel de esfuerzo inválido '${raw}'. Usa: low, medium, high, max.`);
    process.exit(1);
  }
  return map[val];
}

function effortDirective(level) {
  switch (level) {
    case 'low':
      return 'Nivel de profundidad: BAJO (responde de forma breve y directa, minimizando tokens).';
    case 'medium':
      return 'Nivel de profundidad: MEDIO (análisis estándar equilibrado).';
    case 'high':
      return 'Nivel de profundidad: ALTO (razonamiento profundo, revisa casos borde y riesgos).';
    case 'max':
      return 'Nivel de profundidad: MÁXIMO (análisis exhaustivo sin omitir validaciones ni casos límite).';
    default:
      return '';
  }
}

function whereCandidates(cmd) {
  if (!IS_WIN) {
    try {
      const out = execFileSync('which', [cmd], { env: SANITIZED_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return out ? [out] : [];
    } catch {
      return [];
    }
  }
  try {
    const out = execFileSync('where.exe', [cmd], {
      env: SANITIZED_ENV,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return String(out || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((p) => p && fs.existsSync(p));
  } catch {
    return [];
  }
}

function commandExists(cmd) {
  return whereCandidates(cmd).length > 0;
}

function resolveSpawnSpec(cmd, args) {
  if (!IS_WIN) return { cmd, args, shell: false };
  if (cmd === process.execPath || /\.(exe|com)$/i.test(cmd)) {
    return { cmd, args, shell: false };
  }
  const candidates = whereCandidates(cmd);
  const exe = candidates.find((c) => /\.(exe|com)$/i.test(c));
  if (exe) return { cmd: exe, args, shell: false };

  const cmdShim = candidates.find((c) => /\.(cmd|bat)$/i.test(c));
  if (cmdShim) {
    try {
      const text = fs.readFileSync(cmdShim, 'utf8');
      const m = text.match(/["']%(?:~?dp0)%[\\/]([^"']+?\.(?:m|c)?js)["']/i);
      if (m && m[1]) {
        const jsFile = path.resolve(path.dirname(cmdShim), m[1]);
        if (fs.existsSync(jsFile)) {
          return { cmd: process.execPath, args: [jsFile, ...args], shell: false };
        }
      }
    } catch {
      // Fallback
    }
    return { cmd: cmdShim, args, shell: true };
  }
  return { cmd, args, shell: true };
}

function runInteractiveOrPipe(cmd, args, stdinText = null, options = {}) {
  const spec = resolveSpawnSpec(cmd, args);
  const res = spawnSync(spec.cmd, spec.args, {
    env: SANITIZED_ENV,
    shell: spec.shell,
    input: stdinText !== null ? stdinText : undefined,
    stdio: stdinText !== null ? ['pipe', 'inherit', 'inherit'] : 'inherit',
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  if (res.error) {
    console.error(`Error ejecutando ${cmd}: ${res.error.message}`);
    if (options.returnStatus) return 1;
    process.exit(1);
  }
  const code = typeof res.status === 'number' ? res.status : 0;
  if (options.returnStatus) return code;
  if (code !== 0) {
    process.exit(code);
  }
  return 0;
}

function requirePrompt(name) {
  const filePath = path.join(PROMPTS_DIR, name);
  if (!fs.existsSync(filePath)) {
    console.error(`Error: No se encontró el prompt requerido: ${filePath}`);
    process.exit(1);
  }
  return fs.readFileSync(filePath, 'utf8');
}

let LAST_RUN_USAGE = null;
let LAST_AGENT_TEXT = '';
let LAST_BLOCKER = null;
let AUDIT_HAD_CHANGES = true;

// Fallo de un agente o de una fase, con el código de salida que debe devolver el CLI.
class PhaseError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

// Límites en minutos, ajustables en ~/.ai-factory/config.json ("timeouts"). 0 = sin límite.
function timeoutMs(name) {
  const fromEnv = process.env[`FACTORY_${name.toUpperCase()}_TIMEOUT_MS`];
  if (fromEnv) return Number(fromEnv) || 0;
  const minutes = { idle: 15, phase: 90, verify: 30, ...(loadFactoryConfig().timeouts || {}) }[name];
  return Math.max(0, Number(minutes) || 0) * 60000;
}

function assertAgentOk(cmd, res) {
  if (res.timedOut === 'idle') {
    throw new PhaseError(`${cmd} llevaba ${formatDuration(timeoutMs('idle') / 1000)} sin dar señales y se ha detenido.`, res.code);
  }
  if (res.timedOut === 'total') {
    throw new PhaseError(`${cmd} superó el límite de ${formatDuration(timeoutMs('phase') / 1000)} y se ha detenido.`, res.code);
  }
  if (res.error) throw new PhaseError(`No se pudo ejecutar ${cmd}: ${res.error.message}`);
  // El 2 está reservado para "bloqueada, necesita a la persona"
  if (res.code !== 0) throw new PhaseError(`${cmd} terminó con error (código ${res.code}).`);
}

function formatTokenShort(n) {
  const num = Number(n || 0);
  if (!num) return '0';
  if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function summarizeToolTarget(input) {
  if (!input || typeof input !== 'object') return '';
  const target =
    input.toolSummary ||
    input.file_path ||
    input.Path ||
    input.path ||
    input.command ||
    input.CommandLine ||
    input.pattern ||
    input.Pattern ||
    input.query ||
    input.Query ||
    '';
  if (!target) return '';
  const s = String(target).replace(/\s+/g, ' ').trim();
  return s.length > 72 ? `${s.slice(0, 72)}…` : s;
}

// ---------------------------------------------------------------------------
// Live state (docs/factory/.factory-live.json) — read by the Herdr Factory mod
// to draw the pipeline + human activity feed instead of raw terminal noise.
// ---------------------------------------------------------------------------
const LIVE_REL = path.join('docs', 'factory', '.factory-live.json');
const LOCK_REL = path.join('docs', 'factory', '.factory.lock');
const CONTROL_REL = path.join('docs', 'factory', '.factory-control.json');
const STATE_REL = path.join('docs', 'factory', '.factory-state.json');
const ARCHIVE_REL = path.join('docs', 'factory', 'archive');
const AUDIT_REPORT_REL = path.join('docs', 'factory', 'audit-report.md');
const HEARTBEAT_MS = 10000;
const CONTROL_POLL_MS = 500;
const LIVE_MAX_ACTIVITY = 40;
let LIVE = null;
let LIVE_LAST_FLUSH = 0;
let BUILD_WAS_CUT = false;

function phaseNode(phase) {
  if (['spec-plan', 'spec', 'plan', 'discover'].includes(phase)) return 'spec';
  if (['build', 'build-fix', 'build-pro', 'test-gen'].includes(phase)) return 'build';
  if (phase === 'verify') return 'verify';
  if (phase === 'audit') return 'audit';
  return null;
}

function ensureLiveExcluded() {
  try {
    const excludePath = runGitCapture(['rev-parse', '--git-path', 'info/exclude']).trim();
    if (!excludePath) return;
    const current = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
    const known = new Set(current.split(/\r?\n/).map((l) => l.trim()));
    const missing = [
      'docs/factory/.factory-live.json',
      'docs/factory/.factory-live.json.tmp',
      'docs/factory/.factory.lock',
      'docs/factory/.factory-state.json',
      'docs/factory/.factory-control.json',
      'docs/factory/.factory-control.json.tmp',
      'docs/factory/archive/',
      'docs/factory/audit-report.md',
    ].filter((e) => !known.has(e));
    if (!missing.length) return;
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    fs.appendFileSync(excludePath, `${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`, 'utf8');
  } catch {
    // Not a git repo: nothing to exclude
  }
}

// Reserva la carpeta para esta ejecución. Dos agentes a la vez en el mismo árbol se pisan
// el código, el plan y el estado del panel.
function beginRun(mode) {
  const runId = `${Date.now().toString(36)}-${process.pid}`;
  const lock = core.acquireLock(LOCK_REL, { pid: process.pid, runId, mode, startedAt: new Date().toISOString() });
  if (!lock.ok) {
    const o = lock.owner;
    console.error(
      `[Factory] Ya hay una ejecución en marcha en esta carpeta${o.mode ? `: ${o.mode} (PID ${o.pid}, desde ${o.startedAt})` : ''}.\n` +
        'Espera a que termine o ciérrala. Para trabajar en paralelo: factory worktree add <nombre>'
    );
    process.exit(core.EXIT_LOCKED);
  }
  process.on('exit', (c) => {
    core.killAll();
    liveEnd(typeof c === 'number' ? c : 0);
    fs.rmSync(CONTROL_REL, { force: true });
    core.releaseLock(LOCK_REL, runId);
  });
  // SIGHUP es lo que llega al cerrar la pestaña del terminal
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.on(sig, () => process.exit(code));
  }
  liveBegin(mode, runId);
  setInterval(readControl, CONTROL_POLL_MS).unref();
  setInterval(() => {
    core.touchLock(LOCK_REL);
    LIVE.heartbeatAt = new Date().toISOString();
    liveWrite();
  }, HEARTBEAT_MS).unref();
}

// Órdenes de `factory pause|resume|stop`. Llevan el runId para que una orden antigua no
// afecte a otra ejecución.
function readControl() {
  let order;
  try {
    order = JSON.parse(fs.readFileSync(CONTROL_REL, 'utf8'));
  } catch {
    return;
  }
  if (order.runId !== LIVE.runId) return;
  if (order.action === 'stop') {
    console.error('\n[Factory] Detenida a petición tuya.');
    process.exit(130);
  }
  const pause = order.action === 'pause';
  if (pause === LIVE.pauseRequested) return;
  LIVE.pauseRequested = pause;
  liveActivity('phase', pause ? 'Pausa solicitada: se parará al terminar este paso' : 'Pausa cancelada', true);
}

// Punto seguro entre pasos. Pausar es terminar el proceso: así no retiene la carpeta y se
// puede continuar otro día.
function pausePoint() {
  readControl();
  if (LIVE.pauseRequested) throw new PhaseError('Autopilot en pausa. Para continuar: factory resume', core.EXIT_PAUSED);
}

async function cmdControl(action) {
  const owner = core.lockOwner(LOCK_REL);
  if (!owner) throw new PhaseError('No hay ninguna ejecución en marcha en esta carpeta.');
  if (action === 'pause' && owner.mode !== 'autopilot') {
    throw new PhaseError(`Solo se puede pausar un autopilot. '${owner.mode}' es un único paso: usa factory stop.`);
  }
  fs.writeFileSync(`${CONTROL_REL}.tmp`, JSON.stringify({ runId: owner.runId, action }), 'utf8');
  fs.renameSync(`${CONTROL_REL}.tmp`, CONTROL_REL);
  if (action === 'pause') console.log('[Factory] Se pausará al terminar el paso actual.');
  if (action === 'resume') console.log('[Factory] Sigue en marcha, sin pausa.');
  if (action !== 'stop') return;
  for (let i = 0; i < 75; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    if (core.lockOwner(LOCK_REL)?.runId !== owner.runId) {
      console.log('[Factory] Detenida. Los cambios hechos hasta ahora siguen en la carpeta.');
      return;
    }
  }
  throw new PhaseError(`La ejecución (PID ${owner.pid}) no ha respondido en 15 s. Cierra su pestaña.`);
}

function liveBegin(mode, runId) {
  let prevNodes = {};
  try {
    if (fs.existsSync(LIVE_REL)) prevNodes = JSON.parse(fs.readFileSync(LIVE_REL, 'utf8')).nodes || {};
  } catch {
    prevNodes = {};
  }
  // 'running' en el estado anterior: aquel proceso murió sin poder cerrarlo
  BUILD_WAS_CUT = ['running', 'stopped'].includes(prevNodes.build?.status);
  // A new Spec+Plan / Autopilot from scratch resets the whole pipeline.
  if (mode === 'spec-plan' || mode === 'spec' || mode === 'discover') prevNodes = {};
  for (const k of Object.keys(prevNodes)) {
    if (prevNodes[k] && prevNodes[k].status === 'running') prevNodes[k].status = 'failed';
  }
  LIVE = {
    runId,
    mode,
    pid: process.pid,
    active: true,
    status: 'running',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    heartbeatAt: new Date().toISOString(),
    current: null,
    nodes: prevNodes,
    activity: [],
    pauseRequested: false,
    blocker: null,
    summary: '',
    exitCode: null,
  };
  ensureLiveExcluded();
  liveFlush(true);
}

function liveFlush(force = false) {
  if (!LIVE) return;
  const now = Date.now();
  if (!force && now - LIVE_LAST_FLUSH < 700) return;
  LIVE_LAST_FLUSH = now;
  LIVE.updatedAt = new Date().toISOString();
  LIVE.heartbeatAt = LIVE.updatedAt;
  liveWrite(force ? 5 : 1);
}

// En Windows el rename falla si el panel está leyendo el fichero justo entonces. Los cambios
// importantes se reintentan: perder el último dejaría el panel "en marcha".
function liveWrite(attempts = 1) {
  const tmp = `${LIVE_REL}.tmp`;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      fs.mkdirSync(path.dirname(LIVE_REL), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(LIVE), 'utf8');
      fs.renameSync(tmp, LIVE_REL);
      return;
    } catch {
      // Observability must never break a run
      if (i < attempts) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    }
  }
}

function liveNodeStart(phase, agent) {
  const node = phaseNode(phase);
  if (!LIVE || !node) return;
  LIVE.nodes[node] = {
    ...(LIVE.nodes[node] || {}),
    status: 'running',
    phase,
    agent,
    startedAt: new Date().toISOString(),
    endedAt: null,
  };
  LIVE.current = { node, phase, agent, action: 'Arrancando…' };
  liveActivity('phase', `${phaseTitle(phase)} con ${agentTitle(agent)}`, true);
}

function liveNodeEnd(phase, agent, statusOrOk, durationSec, usage) {
  const node = phaseNode(phase);
  if (!LIVE || !node) return;
  const st = typeof statusOrOk === 'string' ? statusOrOk : statusOrOk ? 'done' : 'failed';
  LIVE.nodes[node] = {
    ...(LIVE.nodes[node] || {}),
    status: st,
    phase,
    agent,
    endedAt: new Date().toISOString(),
    durationSec,
    usage: usage || null,
  };
  if (LIVE.current && LIVE.current.node === node) LIVE.current = null;
  const actKind = st === 'done' ? 'ok' : 'error';
  const actVerb = st === 'done' ? 'terminado' : st === 'blocked' ? 'bloqueado' : 'falló';
  liveActivity(actKind, `${phaseTitle(phase)} ${actVerb} (${formatDuration(durationSec)})`, true);
}

function liveActivity(kind, text, force = false) {
  if (!LIVE || !text) return;
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (!clean) return;
  const last = LIVE.activity[LIVE.activity.length - 1];
  if (last && last.text === clean && last.kind === kind) return;
  LIVE.activity.push({ ts: new Date().toISOString(), kind, text: clean.length > 180 ? `${clean.slice(0, 180)}…` : clean });
  if (LIVE.activity.length > LIVE_MAX_ACTIVITY) LIVE.activity.splice(0, LIVE.activity.length - LIVE_MAX_ACTIVITY);
  if (LIVE.current && ['read', 'edit', 'run', 'search', 'test', 'commit', 'tool', 'say'].includes(kind)) {
    LIVE.current.action = clean;
  }
  liveFlush(force);
}

function liveEnd(code) {
  if (!LIVE || !LIVE.active) return;
  LIVE.active = false;
  LIVE.exitCode = code;
  LIVE.current = null;
  if (code === 0) {
    LIVE.status = 'done';
    LIVE.blocker = null;
  } else if (code === core.EXIT_BLOCKED) LIVE.status = 'blocked';
  else if (code === core.EXIT_PAUSED) LIVE.status = 'paused';
  else if ([129, 130, 143].includes(code)) LIVE.status = 'stopped';
  else LIVE.status = 'failed';
  const byUser = LIVE.status === 'paused' || LIVE.status === 'stopped';
  if (byUser) LIVE.blocker = null;

  const nodeFinal = LIVE.status;
  for (const k of Object.keys(LIVE.nodes)) {
    if (LIVE.nodes[k] && LIVE.nodes[k].status === 'running') LIVE.nodes[k].status = nodeFinal;
  }
  const msg =
    LIVE.status === 'done'
      ? 'Factoría terminada'
      : LIVE.status === 'blocked'
      ? `Factoría bloqueada: ${(LIVE.blocker && LIVE.blocker.reason) || 'requiere tu acción'}`
      : LIVE.status === 'paused'
      ? 'Factoría en pausa'
      : LIVE.status === 'stopped'
      ? 'Factoría detenida a petición tuya'
      : `Factoría detenida (código ${code})`;
  liveActivity(LIVE.status === 'done' ? 'ok' : byUser ? 'phase' : 'error', msg, true);
  liveFlush(true);
}

function summarizeAgentOutput(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return '';
  return lines.slice(0, 4).join(' ').slice(0, 320);
}

function getPlanCounts() {
  const planPath = path.join('docs', 'factory', 'plan.md');
  return core.parsePlan(fs.existsSync(planPath) ? fs.readFileSync(planPath, 'utf8') : '');
}

function detectPhaseBlocker(phase, agentText, planBefore, runAll) {
  if (phase === 'audit') {
    if (!AUDIT_HAD_CHANGES || core.isAuditApproved(agentText)) return null;
    const text = String(agentText || '').trim();
    return {
      phase,
      kind: 'findings',
      reason: text ? 'El audit encontró problemas que hay que corregir.' : 'El audit no devolvió ningún dictamen.',
      detail: text.slice(0, 420),
    };
  }
  const isBuild = phase === 'build' || phase === 'build-pro';
  const plan = isBuild ? core.planBlocker(planBefore, getPlanCounts(), runAll) : null;
  const specMissing = (phase === 'spec-plan' || phase === 'spec') && !isSpecReady();
  const said = core.findTextBlocker(agentText, Boolean(plan) || specMissing);
  if (said) return { phase, ...said };
  if (plan) return { phase, ...plan, detail: summarizeAgentOutput(agentText) };
  if (specMissing) return { phase, kind: 'no-progress', reason: 'El agente terminó sin escribir spec.md.', detail: summarizeAgentOutput(agentText) };
  return null;
}

function phaseTitle(phase) {
  const map = {
    'spec-plan': 'Spec + Plan',
    spec: 'Spec',
    plan: 'Plan',
    discover: 'Discover',
    build: 'Build',
    'build-fix': 'Ronda de fix',
    'build-pro': 'Build Pro',
    'test-gen': 'Tests TDD',
    verify: 'Verify',
    audit: 'Audit',
    qa: 'QA',
  };
  return map[phase] || phase;
}

function agentTitle(agent) {
  if (agent === 'opus') return 'Claude Opus';
  if (agent === 'sonnet') return 'Claude Sonnet';
  if (agent === 'gemini') return 'Gemini';
  return agent || '';
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

function shortPath(p) {
  if (!p) return '';
  let s = String(p).replace(/\\/g, '/');
  const cwd = process.cwd().replace(/\\/g, '/');
  if (s.toLowerCase().startsWith(`${cwd.toLowerCase()}/`)) s = s.slice(cwd.length + 1);
  const parts = s.split('/');
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : s;
}

// Translates raw tool calls (Claude + agy) into short Spanish sentences.
function humanizeTool(name, input) {
  const n = String(name || '').toLowerCase();
  const inp = input && typeof input === 'object' ? input : {};
  const file = inp.file_path || inp.Path || inp.path || inp.TargetFile || inp.AbsolutePath || '';
  const cmdLine = String(inp.command || inp.CommandLine || '').replace(/\s+/g, ' ').trim();
  const pattern = inp.pattern || inp.Pattern || inp.query || inp.Query || '';
  const cut = (s, max = 90) => (s.length > max ? `${s.slice(0, max)}…` : s);

  if (/^(read|view_file|read_file|notebookread|view_code_item)$/.test(n)) {
    return { kind: 'read', icon: '📖', text: `Leyendo ${shortPath(file) || 'archivo'}` };
  }
  if (/(edit|write|replace|sed_file|notebook_edit|create_file)/.test(n)) {
    return { kind: 'edit', icon: '✏️ ', text: `Editando ${shortPath(file) || 'archivo'}` };
  }
  if (/(bash|run_command|shell|powershell|exec)/.test(n)) {
    if (/\bgit\s+commit\b/.test(cmdLine)) {
      const m = cmdLine.match(/-m\s+["']([^"']+)["']/);
      return { kind: 'commit', icon: '📦', text: `Commit: ${cut(m ? m[1] : 'cambios', 100)}` };
    }
    if (/(\btest\b|deno test|node --test|vitest|jest|pytest|check\.sh|npm run build|tsc\b)/.test(cmdLine)) {
      return { kind: 'test', icon: '🧪', text: `Probando: ${cut(cmdLine)}` };
    }
    return { kind: 'run', icon: '▶ ', text: `Ejecutando: ${cut(cmdLine || 'comando')}` };
  }
  if (/(grep|glob|search|find|list_dir|^ls$)/.test(n)) {
    return { kind: 'search', icon: '🔎', text: `Buscando ${cut(String(pattern || shortPath(file) || inp.DirectoryPath || ''), 70)}`.trim() };
  }
  if (/todo/.test(n)) return { kind: 'tool', icon: '🗒 ', text: 'Actualizando su lista de tareas' };
  const target = summarizeToolTarget(inp);
  return { kind: 'tool', icon: '🔧', text: `${name}${target ? ` ${target}` : ''}` };
}

function lastMeaningfulSentence(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s`]+/, '').trim())
    .filter((l) => l.length > 3);
  return lines.length ? lines[0] : '';
}

// ---------------------------------------------------------------------------
// Subscription quota estimate (configurable + calibratable, never exact)
// ---------------------------------------------------------------------------
function engineOf(agent) {
  if (agent === 'gemini') return 'gemini';
  if (agent === 'opus' || agent === 'sonnet') return 'claude';
  return null;
}

function quotaUnits(engine, usage) {
  if (!usage) return 0;
  if (engine === 'claude') return typeof usage.costUsd === 'number' ? usage.costUsd : 0;
  if (engine === 'gemini') return Number(usage.totalTokens || 0);
  return 0;
}

function quotaPct(engine, usage, cfg = loadFactoryConfig()) {
  const q = (cfg.quota && cfg.quota[engine]) || {};
  const units = quotaUnits(engine, usage);
  if (!units) return { weekly: null, fiveHour: null };
  const weeklyCap = engine === 'claude' ? q.weeklyUsd : q.weeklyTokens;
  const fiveCap = engine === 'claude' ? q.fiveHourUsd : q.fiveHourTokens;
  return {
    weekly: weeklyCap ? Number(((units / weeklyCap) * 100).toFixed(1)) : null,
    fiveHour: fiveCap ? Number(((units / fiveCap) * 100).toFixed(1)) : null,
  };
}

function quotaLabel(engine, usage) {
  if (!engine) return '';
  const p = quotaPct(engine, usage);
  if (p.weekly === null && p.fiveHour === null) return ' (cuota sin calibrar: factory quota calibrate)';
  const parts = [];
  if (p.weekly !== null) parts.push(`~${p.weekly}% semanal`);
  if (p.fiveHour !== null) parts.push(`~${p.fiveHour}% de 5h`);
  return ` (${parts.join(' · ')})`;
}

function readRunsLog() {
  if (!fs.existsSync(RUNS_LOG_FILE)) return [];
  return fs
    .readFileSync(RUNS_LOG_FILE, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function cmdQuota(args) {
  const cfg = loadFactoryConfig();
  cfg.quota = cfg.quota || {};
  const action = args[0];

  if (action === 'set') {
    const engine = args[1];
    const key = args[2];
    const value = Number(args[3]);
    const keyMap = {
      claude: { 'weekly-usd': 'weeklyUsd', '5h-usd': 'fiveHourUsd' },
      gemini: { 'weekly-tokens': 'weeklyTokens', '5h-tokens': 'fiveHourTokens' },
    };
    if (!keyMap[engine] || !keyMap[engine][key] || !(value > 0)) {
      console.error('Uso: factory quota set claude <weekly-usd|5h-usd> <valor>\n     factory quota set gemini <weekly-tokens|5h-tokens> <valor>');
      process.exit(1);
    }
    cfg.quota[engine] = { ...(cfg.quota[engine] || {}), [keyMap[engine][key]]: value };
    saveFactoryConfig(cfg);
    console.log(`Cuota ${engine}.${keyMap[engine][key]} = ${value}`);
    return;
  }

  if (action === 'calibrate') {
    // factory quota calibrate claude 4 [--5h 18]
    // "La última ejecución de Claude me gastó un 4% semanal (y 18% de las 5h)"
    const engine = args[1];
    const weeklyPct = Number(args[2]);
    const fiveIdx = args.indexOf('--5h');
    const fivePct = fiveIdx >= 0 ? Number(args[fiveIdx + 1]) : null;
    if (!['claude', 'gemini'].includes(engine) || !(weeklyPct > 0)) {
      console.error('Uso: factory quota calibrate <claude|gemini> <% semanal que gastó la última ejecución> [--5h <% de 5h>]');
      console.error('Ej.: mira /usage antes y después de una fase y pon la diferencia.');
      process.exit(1);
    }
    const last = readRunsLog().reverse().find((r) => engineOf(r.agent) === engine && quotaUnits(engine, r.usage) > 0);
    if (!last) {
      console.error(`No hay ejecuciones de ${engine} con uso registrado en ${RUNS_LOG_FILE}.`);
      process.exit(1);
    }
    const units = quotaUnits(engine, last.usage);
    const q = { ...(cfg.quota[engine] || {}) };
    if (engine === 'claude') {
      q.weeklyUsd = Number((units / (weeklyPct / 100)).toFixed(2));
      if (fivePct > 0) q.fiveHourUsd = Number((units / (fivePct / 100)).toFixed(2));
    } else {
      q.weeklyTokens = Math.round(units / (weeklyPct / 100));
      if (fivePct > 0) q.fiveHourTokens = Math.round(units / (fivePct / 100));
    }
    cfg.quota[engine] = q;
    saveFactoryConfig(cfg);
    console.log(`Calibrado con ${last.phase} (${last.ts}): ${JSON.stringify(q)}`);
    return;
  }

  // Default: rolling usage of the factory in the last 5h / 7 days
  const runs = readRunsLog();
  const now = Date.now();
  console.log('Uso de la factoría (solo lo lanzado con factory, no tus sesiones manuales):\n');
  for (const engine of ['claude', 'gemini']) {
    const sum = (ms) =>
      runs
        .filter((r) => engineOf(r.agent) === engine && now - Date.parse(r.ts) <= ms)
        .reduce((acc, r) => acc + quotaUnits(engine, r.usage), 0);
    const w = sum(7 * 24 * 3600 * 1000);
    const f = sum(5 * 3600 * 1000);
    const q = cfg.quota[engine] || {};
    const unit = engine === 'claude' ? 'USD-eq' : 'tokens';
    const wCap = engine === 'claude' ? q.weeklyUsd : q.weeklyTokens;
    const fCap = engine === 'claude' ? q.fiveHourUsd : q.fiveHourTokens;
    const fmt = (v) => (engine === 'claude' ? `$${v.toFixed(2)}` : formatTokenShort(v));
    console.log(
      `  ${engine.padEnd(7)} 7 días: ${fmt(w)} ${unit}${wCap ? ` (~${((w / wCap) * 100).toFixed(1)}% semanal)` : ''} · 5h: ${fmt(f)}${
        fCap ? ` (~${((f / fCap) * 100).toFixed(1)}% de 5h)` : ''
      }${!wCap && !fCap ? '  [sin calibrar]' : ''}`
    );
  }
  console.log('\nCalibra con: factory quota calibrate claude <%> [--5h <%>]  (mira /usage antes y después de una fase)');
}

async function runStreamingAgent(cmd, args, stdinText, engineKind) {
  const spec = resolveSpawnSpec(cmd, args);
  let markDone = () => {};
  let buffer = '';
  let emittedText = false;
  let agyTextBuf = '';
  let collectedText = '';
  LAST_AGENT_TEXT = '';
  const seenAgySteps = new Set();
  const flushAgyText = () => {
    const s = lastMeaningfulSentence(agyTextBuf);
    if (s) liveActivity('say', s);
    agyTextBuf = '';
  };
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    cacheCreateTokens: 0,
    totalTokens: 0,
    costUsd: null,
    turns: 0,
  };

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (engineKind === 'plain') {
      collectedText += `${line}\n`;
      process.stdout.write(`${line}\n`);
      return;
    }
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      process.stdout.write(`${line}\n`);
      return;
    }

    if (engineKind === 'agy') {
      if (obj.event === 'step_update' && obj.step_update) {
        const su = obj.step_update;
        if (su.text_delta) {
          emittedText = true;
          agyTextBuf += su.text_delta;
          collectedText += su.text_delta;
          process.stdout.write(su.text_delta);
        } else if (su.step_type && su.step_type !== 'agent_response' && su.step_type !== 'user_input' && su.state === 'ACTIVE') {
          const stepKey = `${su.step_index ?? ''}:${su.tool_name || su.step_type}`;
          if (!seenAgySteps.has(stepKey)) {
            seenAgySteps.add(stepKey);
            flushAgyText();
            const toolName = su.tool_name || (su.tool_info && su.tool_info.name) || su.step_type;
            const h = humanizeTool(toolName, su.tool_info && su.tool_info.parameters);
            process.stdout.write(`\n${h.icon} ${h.text}\n`);
            liveActivity(h.kind, h.text);
          }
        }
        if (su.usage && su.state === 'DONE') {
          usage.inputTokens = Math.max(usage.inputTokens, Number(su.usage.input_tokens || 0));
          usage.outputTokens = Math.max(usage.outputTokens, Number(su.usage.output_tokens || 0));
          usage.thinkingTokens = Math.max(usage.thinkingTokens, Number(su.usage.thinking_tokens || 0));
          usage.cacheReadTokens = Math.max(usage.cacheReadTokens, Number(su.usage.cache_read_tokens || 0));
          usage.totalTokens = usage.inputTokens + usage.cacheReadTokens + usage.outputTokens + usage.thinkingTokens;
        }
        return;
      }
      if (obj.event === 'result' && obj.result) {
        const r = obj.result;
        flushAgyText();
        if (r.response) {
          collectedText = String(r.response);
          if (!emittedText) {
            emittedText = true;
            process.stdout.write(collectedText);
            const s = lastMeaningfulSentence(collectedText);
            if (s) liveActivity('say', s);
          }
        }
        if (r.usage) {
          usage.inputTokens = Number(r.usage.input_tokens || usage.inputTokens || 0);
          usage.outputTokens = Number(r.usage.output_tokens || usage.outputTokens || 0);
          usage.thinkingTokens = Number(r.usage.thinking_tokens || usage.thinkingTokens || 0);
          usage.cacheReadTokens = Number(r.usage.cache_read_tokens || usage.cacheReadTokens || 0);
          usage.totalTokens = usage.inputTokens + usage.cacheReadTokens + usage.outputTokens + usage.thinkingTokens;
        }
        if (typeof r.num_turns === 'number') usage.turns = r.num_turns;
        if (r.response && !r.error) markDone();
        return;
      }
      return;
    }

    // Claude stream-json
    if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
      for (const block of obj.message.content) {
        if (block.type === 'text' && block.text) {
          emittedText = true;
          collectedText = `${collectedText ? `${collectedText}\n` : ''}${block.text}`;
          process.stdout.write(`\n💬 ${block.text}\n`);
          const s = lastMeaningfulSentence(block.text);
          if (s) liveActivity('say', s);
        } else if (block.type === 'tool_use') {
          const h = humanizeTool(block.name, block.input);
          process.stdout.write(`${h.icon} ${h.text}\n`);
          liveActivity(h.kind, h.text);
        }
      }
      return;
    }
    if (obj.type === 'content_block_delta' && obj.delta && obj.delta.type === 'text_delta' && obj.delta.text) {
      emittedText = true;
      process.stdout.write(obj.delta.text);
      return;
    }
    if (obj.type === 'result') {
      if (obj.result) {
        collectedText = String(obj.result);
        if (!emittedText) {
          emittedText = true;
          process.stdout.write(`${collectedText}\n`);
        }
      }
      if (obj.usage) {
        usage.inputTokens = Number(obj.usage.input_tokens || 0);
        usage.cacheReadTokens = Number(obj.usage.cache_read_input_tokens || 0);
        usage.cacheCreateTokens = Number(obj.usage.cache_creation_input_tokens || 0);
        usage.outputTokens = Number(obj.usage.output_tokens || 0);
        usage.totalTokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreateTokens + usage.outputTokens;
      }
      if (typeof obj.total_cost_usd === 'number') usage.costUsd = Number(obj.total_cost_usd.toFixed(4));
      if (typeof obj.num_turns === 'number') usage.turns = obj.num_turns;
      if (!obj.is_error) markDone();
    }
  };

  const res = await core.runProcess(spec, {
    env: SANITIZED_ENV,
    stdin: stdinText ?? null,
    idleMs: timeoutMs('idle'),
    totalMs: timeoutMs('phase'),
    onStdout: (text, done) => {
      markDone = done;
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const l of lines) handleLine(l);
    },
    onStderr: (text) => process.stderr.write(text),
  });
  if (buffer.trim()) handleLine(buffer);
  if (emittedText) process.stdout.write('\n');
  LAST_AGENT_TEXT = collectedText;
  LAST_RUN_USAGE = usage;
  assertAgentOk(cmd, res);
  return 0;
}

async function invokeGeminiPrint(mode, promptText) {
  if (commandExists('agy')) {
    const args = [];
    if (mode) args.push('--mode', mode);
    if (EFFORT) args.push('--effort', EFFORT);
    args.push('--output-format', 'stream-json');

    let tmpPromptFile = null;
    if (Buffer.byteLength(promptText, 'utf8') > 22000) {
      fs.mkdirSync(path.join('docs', 'factory'), { recursive: true });
      tmpPromptFile = path.join('docs', 'factory', '.factory-prompt.tmp.md');
      fs.writeFileSync(tmpPromptFile, promptText, 'utf8');
      args.push('-p', `Lee y ejecuta estrictamente todas las instrucciones contenidas en ${tmpPromptFile.replace(/\\/g, '/')}. No modifiques ese archivo temporal.`);
    } else {
      args.push('-p', promptText);
    }

    try {
      return await runStreamingAgent('agy', args, null, 'agy');
    } finally {
      if (tmpPromptFile && fs.existsSync(tmpPromptFile)) {
        try { fs.unlinkSync(tmpPromptFile); } catch { /* ignore */ }
      }
    }
  }
  if (commandExists('gemini')) {
    const dir = EFFORT ? `${effortDirective(EFFORT)}\n\n` : '';
    const finalPrompt = `${dir}${promptText}`;
    return runStreamingAgent('gemini', ['-p', finalPrompt], null, 'plain');
  }
  console.error("Error: No se encontró 'agy' ni 'gemini' en el PATH.");
  process.exit(1);
}

async function invokeClaudePhase(model, promptName, userText, extraArgs = []) {
  if (!commandExists('claude')) {
    console.error("Error: No se encontró el CLI 'claude' en el PATH.");
    process.exit(1);
  }
  const sysPrompt = requirePrompt(promptName);
  fs.mkdirSync(path.join('docs', 'factory'), { recursive: true });
  const args = [
    '--model',
    model,
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'acceptEdits',
    '--allowedTools',
    'Read,Edit,Write,Bash,Glob,Grep',
  ];
  if (EFFORT) args.push('--effort', EFFORT);
  args.push(...extraArgs);
  args.push('--append-system-prompt', sysPrompt);
  const finalUser = userText || 'Ejecuta estrictamente las instrucciones del sistema sobre el repositorio actual.';
  return runStreamingAgent('claude', args, finalUser, 'claude');
}

async function invokeClaudePrint(model, promptName, stdinPayload, readOnly = false) {
  if (!commandExists('claude')) {
    console.error("Error: No se encontró el CLI 'claude' en el PATH.");
    process.exit(1);
  }
  const sysPrompt = requirePrompt(promptName);
  const args = ['--model', model, '-p', '--output-format', 'stream-json', '--verbose'];
  if (EFFORT) args.push('--effort', EFFORT);
  if (readOnly) {
    args.push('--allowedTools', 'Read,Glob,Grep', '--disallowedTools', 'Bash,Edit,Write,NotebookEdit');
  } else {
    args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Edit,Write,Bash,Glob,Grep');
  }
  args.push('--append-system-prompt', sysPrompt);
  return runStreamingAgent('claude', args, stdinPayload, 'claude');
}

function writeIfNeeded(relTarget, force, content) {
  if (fs.existsSync(relTarget) && !force) {
    console.log(`  [omitido] ${relTarget} ya existe (usa --force para sobrescribir)`);
    return false;
  }
  fs.mkdirSync(path.dirname(relTarget), { recursive: true });
  fs.writeFileSync(relTarget, content, 'utf8');
  console.log(`  [creado]  ${relTarget}`);
  return true;
}

function ensureGitExcludes() {
  let targetFile = '.gitignore';
  try {
    const excludePath = runGitCapture(['rev-parse', '--git-path', 'info/exclude']).trim();
    if (excludePath) {
      fs.mkdirSync(path.dirname(excludePath), { recursive: true });
      targetFile = excludePath;
    }
  } catch {
    if (fs.existsSync('.git') && fs.statSync('.git').isDirectory()) {
      fs.mkdirSync(path.join('.git', 'info'), { recursive: true });
      targetFile = path.join('.git', 'info', 'exclude');
    }
  }

  const readLines = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split(/\r?\n/) : []);
  const targetLines = new Set(readLines(targetFile).map((l) => l.trim()));
  const gitignoreLines = new Set(readLines('.gitignore').map((l) => l.trim()));

  const entries = ['docs/factory/attachments/', 'docs/factory/qa-report.md'];
  let added = 0;

  for (const entry of entries) {
    if (targetLines.has(entry) || gitignoreLines.has(entry)) continue;
    let existing = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, 'utf8') : '';
    if (existing && !existing.endsWith('\n')) existing += '\n';
    if (!existing.includes('# AI Software Factory')) {
      existing += '# AI Software Factory\n';
    }
    existing += `${entry}\n`;
    fs.writeFileSync(targetFile, existing, 'utf8');
    targetLines.add(entry);
    added += 1;
  }

  const displayTarget = targetFile.replace(/\\/g, '/');
  if (added > 0) {
    console.log(`  [git]     Exclusiones añadidas en ${displayTarget}`);
  } else {
    console.log(`  [git]     Exclusiones ya configuradas (${displayTarget})`);
  }
}

function cmdInit(args) {
  let force = false;
  for (const arg of args) {
    if (arg === '--force') force = true;
    else if (arg === '-h' || arg === '--help') {
      console.log('Uso: factory init [--force]');
      return;
    } else {
      console.error(`Error: Opción desconocida para init: ${arg}`);
      process.exit(1);
    }
  }

  console.log(`Inicializando AI Software Factory en ${process.cwd()}...`);

  writeIfNeeded(
    'docs/factory/intent.md',
    force,
    `# Intent

## Contexto y Porqué
<!-- Describe el problema actual y por qué es necesario resolverlo. -->

## Objetivo
<!-- Resultado esperado. -->

## Alcance (In-Scope)
- 

## Fuera de Alcance (Out-of-Scope)
- 
`
  );

  writeIfNeeded(
    'docs/factory/spec.md',
    force,
    `# Especificación Técnica

## Arquitectura y Diseño
<!-- Flujo de datos, componentes implicados y decisiones clave. -->

## Contratos de Interfaces / API
<!-- Firmas, endpoints, payloads y errores esperados. -->

## Modelos de Datos / Esquemas
<!-- Tipos, DTOs, tablas o validaciones. -->

## Archivos a Crear / Modificar / Leer
- \`[LEER]\` 
- \`[MODIFICAR]\` 
- \`[CREAR]\` 

## Estrategia de Tests (TDD)
- Comando de tests: 
- Casos de prueba:
  - 

## Criterios de Aceptación Verificables
1. 
`
  );

  writeIfNeeded(
    'docs/factory/plan.md',
    force,
    `# Plan de Ejecución

1. [ ] Triaje y especificación (\`factory spec "..."\`)
2. [ ] Implementación TDD (\`factory build\` o \`factory build-pro\`)
3. [ ] Auditoría contra spec (\`factory audit\`)
`
  );

  writeIfNeeded(
    '.claude/settings.json',
    force,
    `${JSON.stringify(
      {
        permissions: {
          allow: [
            'Bash(npm test*)',
            'Bash(npm run build*)',
            'Bash(npm run lint*)',
            'Bash(./mvnw test*)',
            'Bash(mvn test*)',
            'Bash(pytest*)',
            'Bash(git status*)',
            'Bash(git diff*)',
          ],
          deny: [
            'Read(.env*)',
            'Read(**/.env*)',
            'Edit(.env*)',
            'Edit(**/.env*)',
            'Write(.env*)',
            'Write(**/.env*)',
            'Bash(cat .env*)',
            'Bash(less .env*)',
            'Bash(head .env*)',
            'Bash(tail .env*)',
            'Bash(rm -rf *)',
            'Bash(rm -fr *)',
            'Bash(sudo rm *)',
            'Bash(git push --force*)',
            'Bash(git push -f*)',
            'Bash(git reset --hard*)',
          ],
        },
      },
      null,
      2
    )}\n`
  );

  writeIfNeeded(
    'CLAUDE.md',
    force,
    `# CLAUDE.md — Reglas de Ahorro de Tokens

- Lee **únicamente** \`docs/factory/plan.md\`, \`docs/factory/spec.md\` y los archivos de la tarea activa.
- Implementa solo la primera tarea \`[ ]\` pendiente en \`docs/factory/plan.md\` (salvo \`--all\`) y márcala \`[x]\` al pasar sus tests.
- Prohibido explorar carpetas ajenas o hacer búsquedas globales innecesarias.
- Prohibido modificar, saltar o borrar tests existentes para forzar que pasen.
- Nunca leas ni edites \`.env*\` ni ejecutes comandos destructivos (\`rm -rf\`, \`git push --force\`).
`
  );

  writeIfNeeded(
    'GEMINI.md',
    force,
    `# GEMINI.md — Contexto Base de Arquitectura

## Visión General del Proyecto
<!-- Resume aquí el propósito del proyecto, stack tecnológico y puntos de entrada. -->

## Arquitectura y Convenciones
- **Estructura de carpetas**: <!-- ej. src/, tests/, docs/ -->
- **Lenguaje / Runtime / Frameworks**: <!-- ej. TypeScript + Node 22 / Python 3.12 + FastAPI -->
- **Comandos clave**:
  - Tests: <!-- ej. npm test / pytest -->
  - Build / Lint: <!-- ej. npm run build / ruff check -->

## Flujo Factory
- En fase \`spec\`: analiza el repo y escribe únicamente \`docs/factory/intent.md\` y \`docs/factory/spec.md\` sin tocar código fuente.
- En fase \`audit\`: compara \`git diff\` estrictamente contra \`docs/factory/spec.md\`.
`
  );

  ensureGitExcludes();
  console.log('Inicialización completada.');
}

function parsePhaseFlags(args, defaultAgent = 'gemini') {
  let agent = defaultAgent;
  const notes = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--agent') {
      i += 1;
      if (i >= args.length) {
        console.error('Error: --agent requiere un valor (gemini|sonnet|opus).');
        process.exit(1);
      }
      agent = args[i];
    } else if (a.startsWith('--agent=')) {
      agent = a.slice('--agent='.length);
    } else if (a === '--effort') {
      i += 1;
      if (i >= args.length) {
        console.error('Error: --effort requiere un nivel (low|medium|high|max).');
        process.exit(1);
      }
      EFFORT = normalizeEffort(args[i]);
    } else if (a.startsWith('--effort=')) {
      EFFORT = normalizeEffort(a.slice('--effort='.length));
    } else {
      notes.push(a);
    }
  }
  if (!['gemini', 'sonnet', 'opus'].includes(agent)) {
    console.error(`Error: Agente inválido '${agent}'. Usa: gemini, sonnet u opus.`);
    process.exit(1);
  }
  return { agent, notes: notes.join(' ').trim() };
}

async function invokeGeminiPhase(promptName, userText, mode = 'auto') {
  const instructions = requirePrompt(promptName);
  fs.mkdirSync(path.join('docs', 'factory'), { recursive: true });
  const full = userText
    ? `${instructions}\n\n---\n\n## Solicitud / Notas del Usuario\n${userText}\n`
    : instructions;
  return invokeGeminiPrint(mode, full);
}

function isSpecReady() {
  if (!fs.existsSync('docs/factory/spec.md')) return false;
  const spec = fs.readFileSync('docs/factory/spec.md', 'utf8').trim();
  if (!spec) return false;
  if (spec.includes('<!-- Flujo de datos') && spec.includes('<!-- Firmas, endpoints') && spec.length < 750) return false;
  return true;
}

function validateSpecHandoff(force = false) {
  if (!fs.existsSync('docs/factory/spec.md')) {
    console.error('Error: No existe docs/factory/spec.md. Ejecuta primero: factory spec-plan "<descripción>"');
    process.exit(1);
  }
  if (force) return;
  const spec = fs.readFileSync('docs/factory/spec.md', 'utf8');
  const trimmed = spec.trim();
  if (
    !trimmed ||
    (trimmed.includes('<!-- Flujo de datos') && trimmed.includes('<!-- Firmas, endpoints') && trimmed.length < 750)
  ) {
    console.error('[Handoff bloqueado] docs/factory/spec.md aún tiene la plantilla vacía. Genera la spec antes de gastar tokens en Build (o usa --force).');
    process.exit(1);
  }
  const hasOpenQuestions = /^##\s*(Preguntas Cr[ií]ticas Abiertas|Open Questions)/im.test(spec);
  if (hasOpenQuestions) {
    console.error('[Handoff bloqueado] docs/factory/spec.md contiene preguntas abiertas sin resolver. Responde/elimina esa sección antes de Build (o usa --force).');
    process.exit(1);
  }
}

async function runVerifyGate() {
  const steps = core.detectVerifySteps(process.cwd());
  if (!steps.length) {
    console.log('[Verify Gate] No se detectó comando de build/test (omitido). Puedes definirlo en docs/factory/verify.json.');
    liveActivity('test', 'Verify omitido: este repo no tiene build ni tests detectables', true);
    return { ok: true, skipped: true, output: '' };
  }
  if (LIVE) LIVE.blocker = null;
  liveNodeStart('verify', 'deterministic');
  const t0 = Date.now();
  let code = 0;
  let failed = null;
  let output = '';
  for (const step of steps) {
    console.log(`\n[Verify Gate] Ejecutando: ${step.label} ...`);
    liveActivity('test', `Probando: ${step.label}`, true);
    output = '';
    const collect = (stream) => (text) => {
      output = (output + text).slice(-20000);
      stream.write(text);
    };
    const res = await core.runProcess(step.shell ? step : resolveSpawnSpec(step.cmd, step.args), {
      // CI=1: vitest, jest y similares ejecutan una vez en lugar de quedarse observando cambios
      env: { ...SANITIZED_ENV, CI: '1' },
      totalMs: timeoutMs('verify'),
      onStdout: collect(process.stdout),
      onStderr: collect(process.stderr),
    });
    if (res.timedOut) output += `\n[Factory] ${step.label} superó el límite de ${formatDuration(timeoutMs('verify') / 1000)} y se detuvo.`;
    if (res.error) output += `\n[Factory] No se pudo ejecutar ${step.label}: ${res.error.message}`;
    code = res.code;
    if (code !== 0) {
      failed = step;
      break;
    }
  }
  const verifySec = Number(((Date.now() - t0) / 1000).toFixed(1));
  appendRunLog({ phase: 'verify', agent: 'deterministic', effort: '-', durationSec: verifySec, exitCode: code });
  liveNodeEnd('verify', 'deterministic', code === 0, verifySec, null);
  if (!failed) {
    console.log(`[Verify Gate] OK (${steps.map((x) => x.label).join(' + ')})`);
    return { ok: true, skipped: false, label: steps.map((x) => x.label).join(' + '), output: output.trim() };
  }
  output = output.trim();
  console.error(`[Verify Gate] FALLO con código ${code} (${failed.label})`);
  if (LIVE) LIVE.blocker = { phase: 'verify', reason: `Falló ${failed.label} (código ${code}).`, detail: output.slice(-420), ts: new Date().toISOString() };
  return { ok: false, skipped: false, label: failed.label, output: output.slice(-6000) };
}

function cmdPreset(args) {
  const cfg = loadFactoryConfig();
  const target = args[0];
  if (!target) {
    console.log(`Patrón activo: ${cfg.preset}\n`);
    for (const p of Object.values(FACTORY_PRESETS)) {
      const mark = p.id === cfg.preset ? '*' : ' ';
      console.log(`  ${mark} ${p.id.padEnd(14)} ${p.name} (Spec: ${p.phaseAgents.spec}, Build: ${p.phaseAgents.build}, Audit: ${p.phaseAgents.audit})`);
    }
    return;
  }
  if (!FACTORY_PRESETS[target]) {
    console.error(`Error: Patrón desconocido '${target}'. Usa: ${Object.keys(FACTORY_PRESETS).join(', ')}`);
    process.exit(1);
  }
  const chosen = FACTORY_PRESETS[target];
  saveFactoryConfig({
    ...cfg,
    preset: chosen.id,
    phaseAgents: { ...chosen.phaseAgents },
    phaseEfforts: { ...chosen.phaseEfforts },
  });
  console.log(`Patrón actualizado a '${chosen.id}' (${chosen.name}).`);
}

async function runTrackedPhase(phase, agent, fn, { runAll = false } = {}) {
  const prevEffort = EFFORT;
  if (!EFFORT) EFFORT = getConfiguredEffort(phase);
  LAST_RUN_USAGE = null;
  LAST_AGENT_TEXT = '';
  LAST_BLOCKER = null;
  if (LIVE) LIVE.blocker = null;
  const planBefore = getPlanCounts();
  const t0 = Date.now();
  let code = 0;
  liveNodeStart(phase, agent);
  try {
    const ret = await fn();
    if (typeof ret === 'number') code = ret;
  } catch (err) {
    code = err.exitCode || 1;
    const failSec = Number(((Date.now() - t0) / 1000).toFixed(1));
    if (LIVE) {
      LIVE.status = 'failed';
      LIVE.blocker = { phase, agent, reason: err?.message || 'Error inesperado en la ejecución', detail: '', ts: new Date().toISOString() };
    }
    liveNodeEnd(phase, agent, 'failed', failSec, LAST_RUN_USAGE);
    appendRunLog({
      phase,
      agent,
      effort: EFFORT || 'medium',
      durationSec: failSec,
      exitCode: code,
      usage: LAST_RUN_USAGE,
    });
    EFFORT = prevEffort;
    throw err;
  }
  const durationSec = Number(((Date.now() - t0) / 1000).toFixed(1));
  const u = LAST_RUN_USAGE;
  const engine = engineOf(agent);
  const qp = engine ? quotaPct(engine, u) : { weekly: null, fiveHour: null };
  const blocker = code === 0 ? detectPhaseBlocker(phase, LAST_AGENT_TEXT, planBefore, runAll) : null;
  LAST_BLOCKER = blocker;
  const finalStatus = blocker ? 'blocked' : code === 0 ? 'done' : 'failed';
  if (blocker) code = core.EXIT_BLOCKED;

  if (LIVE) {
    if (blocker) {
      LIVE.status = 'blocked';
      LIVE.blocker = { ...blocker, agent, ts: new Date().toISOString() };
    } else if (code !== 0) {
      LIVE.status = 'failed';
      LIVE.blocker = { phase, agent, reason: `La fase ${phaseTitle(phase)} terminó con error (código ${code}).`, detail: summarizeAgentOutput(LAST_AGENT_TEXT), ts: new Date().toISOString() };
    } else {
      LIVE.summary = summarizeAgentOutput(LAST_AGENT_TEXT);
    }
  }

  appendRunLog({
    phase,
    agent,
    effort: EFFORT || 'medium',
    durationSec,
    exitCode: code,
    blocked: Boolean(blocker),
    blockerReason: blocker ? blocker.reason : undefined,
    usage: u,
    quota: qp,
  });
  liveNodeEnd(phase, agent, finalStatus, durationSec, u ? { ...u, quota: qp } : null);
  if (blocker) {
    console.error(`\n⚠️  [Factory BLOQUEADA en ${phaseTitle(phase)}] ${blocker.reason}\n`);
  }
  if (u && (u.totalTokens > 0 || u.inputTokens > 0 || u.outputTokens > 0)) {
    const cachePart = u.cacheReadTokens ? ` (cache: ${formatTokenShort(u.cacheReadTokens)})` : '';
    const thinkPart = u.thinkingTokens ? ` · think: ${formatTokenShort(u.thinkingTokens)}` : '';
    const costPart = typeof u.costUsd === 'number' ? ` · ~$${u.costUsd}` : '';
    console.log(
      `\n[Factory Telemetry] ${phase} · ${agent} (${EFFORT || 'medium'}) · ${durationSec}s · in: ${formatTokenShort(
        u.inputTokens
      )}${cachePart} · out: ${formatTokenShort(u.outputTokens)}${thinkPart} · total: ${formatTokenShort(u.totalTokens)}${costPart}${quotaLabel(engine, u)}`
    );
  }
  EFFORT = prevEffort;
  return code;
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_REL, 'utf8')) || {};
  } catch {
    return {};
  }
}

function updateState(changes) {
  fs.writeFileSync(STATE_REL, JSON.stringify({ ...readState(), ...changes }, null, 2), 'utf8');
}

function hasRealPlan() {
  return getPlanCounts().total > 0;
}

// Aparta la spec y el plan anteriores sin borrarlos, para empezar una issue nueva.
function archivePreviousIssue() {
  if (!isSpecReady() && !hasRealPlan()) return;
  const dest = path.join(ARCHIVE_REL, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ['intent.md', 'spec.md', 'plan.md', 'qa-report.md', 'audit-report.md']) {
    const from = path.join('docs', 'factory', f);
    if (fs.existsSync(from)) fs.renameSync(from, path.join(dest, f));
  }
  console.log(`[Autopilot] La spec y el plan anteriores se han guardado en ${dest.replace(/\\/g, '/')}`);
}

function openQuestions() {
  if (!fs.existsSync('docs/factory/spec.md')) return '';
  const lines = fs.readFileSync('docs/factory/spec.md', 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s*(Preguntas Cr[ií]ticas Abiertas|Open Questions)/i.test(l));
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return rest.slice(0, end < 0 ? undefined : end).join('\n').trim() || 'La spec tiene una sección de preguntas abiertas.';
}

// Deja la factoría esperando a la persona, con el motivo visible en el terminal y en el panel.
function escalate(phase, reason, detail = '') {
  if (LIVE) LIVE.blocker = { phase, reason, detail: String(detail || '').trim().slice(0, 420), ts: new Date().toISOString() };
  console.error(`\n⚠️  [Autopilot DETENIDO] ${reason}`);
  if (detail) console.error(detail);
  console.error('Para continuar: factory autopilot --resume "<tu respuesta>"');
  return core.EXIT_BLOCKED;
}

// Un fallo suelto del agente (red, límite de tiempo...) se reintenta una vez antes de parar.
async function runPhaseWithRetry(phase, agent, fn) {
  try {
    return await runTrackedPhase(phase, agent, fn);
  } catch (err) {
    console.error(`\n[Autopilot] ${phaseTitle(phase)}: ${err.message} Reintentando una vez...`);
    liveActivity('error', `${err.message} Reintentando…`, true);
    return runTrackedPhase(phase, agent, fn);
  }
}

function runSpecPlan(agent, note) {
  const full = `${note}\n\nMODO EXPRESS (1 sola pasada): Además de escribir docs/factory/intent.md y docs/factory/spec.md, genera también docs/factory/plan.md con las tareas atómicas "- [ ] Tarea N: ..." listas para ejecutar con factory build. Toma decisiones razonables y documéntalas en spec.md. Solo si falta una decisión que cambia el resultado y no puedes deducirla, añade una sección "## Preguntas Críticas Abiertas" en spec.md.`;
  if (agent === 'gemini') return invokeGeminiPhase('triage-gemini.md', full);
  return invokeClaudePhase(agent, 'triage-gemini.md', full);
}

function runFix(agent, problem) {
  const task = `Corrección puntual: no implementes tareas nuevas del plan ni cambies docs/factory/spec.md. No borres ni debilites tests. Lee docs/factory/spec.md, corrige únicamente lo siguiente y comprueba que queda resuelto:\n\n${problem}`;
  if (agent === 'gemini') return invokeGeminiPrint('auto', `${requirePrompt('build-claude.md')}\n\n---\n\n## Instrucción de Ejecución\n${task}\n`);
  return invokeClaudePhase(agent, 'build-claude.md', task);
}

// Una tarea por agente, con contexto limpio, hasta agotar el plan.
async function runBuildLoop(agent, userNote) {
  const maxRuns = getPlanCounts().pending * 2 + 3;
  let stalled = '';
  for (let run = 1; ; run += 1) {
    const plan = getPlanCounts();
    if (!plan.pending) return 0;
    pausePoint();
    if (run > maxRuns) return escalate('build', `El plan no termina: quedan ${plan.pending} tareas tras ${maxRuns} intentos.`);
    console.log(`\n=== [Autopilot · Build ${plan.done + 1}/${plan.total}] ${plan.nextTask} (${agent}) ===`);
    const notes = [
      userNote,
      run === 1 && BUILD_WAS_CUT && 'La ejecución anterior se cortó a mitad de una tarea: puede haber cambios parciales en el código. Revísalos con git diff y complétalos.',
      stalled && `El intento anterior no completó esta tarea: ${stalled} Averigua por qué y termínala. Si no puedes, responde con una línea "BLOQUEADO: <motivo>".`,
    ].filter(Boolean);
    let problem;
    try {
      await runTrackedPhase('build', agent, () => runBuildPhase(agent, ['--force', ...notes]));
      problem = LAST_BLOCKER;
    } catch (err) {
      problem = { kind: 'error', reason: err.message };
    }
    // El agente puede fallar justo después de completar la tarea: eso cuenta como avance.
    const advanced = getPlanCounts().pending < plan.pending;
    if (!problem || (advanced && problem.kind !== 'explicit')) {
      stalled = '';
      continue;
    }
    if (problem.kind === 'explicit' || stalled) return escalate('build', problem.reason, problem.detail);
    stalled = problem.reason;
  }
}

async function cmdAutopilot(args) {
  const cfg = loadFactoryConfig();
  const clampRounds = (n) => Math.max(1, Math.min(4, Number(n) || 2));
  let maxRounds = clampRounds(cfg.autopilot?.maxRounds);
  let resume = false;
  const noteParts = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--max-rounds' && i + 1 < args.length) {
      maxRounds = clampRounds(args[i + 1]);
      i += 1;
    } else if (args[i] === '--resume') {
      resume = true;
    } else if (args[i] === '--effort' && i + 1 < args.length) {
      EFFORT = normalizeEffort(args[i + 1]);
      i += 1;
    } else if (args[i].startsWith('--effort=')) {
      EFFORT = normalizeEffort(args[i].slice('--effort='.length));
    } else {
      noteParts.push(args[i]);
    }
  }
  let note = noteParts.join(' ').trim();
  const { spec: specAgent, plan: planAgent, build: buildAgent, audit: auditAgent } = cfg.phaseAgents;

  let dirty = '';
  try {
    dirty = runGitCapture(['status', '--porcelain', '--', '.', ':!docs/factory/']).trim();
  } catch {
    throw new PhaseError('Autopilot necesita un repositorio Git para poder auditar los cambios. Ejecuta antes: git init');
  }

  // Texto sin --resume = issue nueva. Repetir la misma issue la continúa.
  if (note && note === readState().issue) {
    note = '';
  } else if (note && !resume) {
    archivePreviousIssue();
    if (dirty) console.warn('[Autopilot] Aviso: hay cambios sin commit. El audit los revisará junto con esta issue.');
    let baseSha = null;
    try {
      baseSha = runGitCapture(['rev-parse', '--verify', 'HEAD']).trim();
    } catch {
      // Repositorio sin commits todavía
    }
    fs.writeFileSync(STATE_REL, JSON.stringify({ issue: note, baseSha, startedAt: new Date().toISOString() }, null, 2), 'utf8');
    if (LIVE) LIVE.nodes = {};
    BUILD_WAS_CUT = false;
    note = '';
  }

  // 1. Spec + Plan
  const questions = openQuestions();
  if (!isSpecReady() || (questions && note)) {
    const intentPath = 'docs/factory/intent.md';
    const hasIntent = fs.existsSync(intentPath) && fs.readFileSync(intentPath, 'utf8').trim().length > 250;
    const issue = readState().issue || (hasIntent ? 'Lee docs/factory/intent.md y el repositorio actual.' : '');
    if (!issue && !note) throw new PhaseError('No hay spec ni issue. Ejemplo: factory autopilot "Añadir filtro por fecha"');
    const reply = note
      ? `\n\nRespuesta del usuario${questions ? ' a las preguntas abiertas (incorpórala a spec.md y elimina esa sección)' : ''}: ${note}`
      : '';
    console.log(`\n=== [Autopilot · Spec + Plan] (${specAgent}) ===`);
    const code = await runPhaseWithRetry('spec-plan', specAgent, () => runSpecPlan(specAgent, `${issue}${reply}`));
    if (code !== 0) return escalate('spec-plan', LAST_BLOCKER.reason, LAST_BLOCKER.detail);
    note = '';
  }
  const unanswered = openQuestions();
  if (unanswered) return escalate('spec-plan', 'La spec necesita una decisión tuya antes de programar.', unanswered);

  // Lo que quedó a medias al pausar, detener o fallar: una nota tuya o una corrección
  note = [readState().pending, note].filter(Boolean).join('\n\n');

  if (!hasRealPlan()) {
    pausePoint();
    console.log(`\n=== [Autopilot · Plan Atómico] (${planAgent}) ===`);
    const code = await runPhaseWithRetry('plan', planAgent, () =>
      planAgent === 'gemini'
        ? invokeGeminiPhase('plan-atomic.md', '')
        : invokeClaudePhase(planAgent, 'plan-atomic.md', 'Lee docs/factory/spec.md y genera docs/factory/plan.md en tareas atómicas.')
    );
    if (code !== 0) return escalate('plan', LAST_BLOCKER.reason, LAST_BLOCKER.detail);
    if (!hasRealPlan()) return escalate('plan', 'El agente no generó tareas en plan.md.', summarizeAgentOutput(LAST_AGENT_TEXT));
  }

  // 2. Build, o corrección directa si el plan ya estaba hecho y la persona pide algo
  const fix = async (problem) => {
    updateState({ pending: problem });
    pausePoint();
    const code = await runPhaseWithRetry('build-fix', buildAgent, () => runFix(buildAgent, problem));
    if (code !== 0) return escalate('build', LAST_BLOCKER.reason, LAST_BLOCKER.detail);
    updateState({ pending: '' });
    return 0;
  };
  if (getPlanCounts().pending) {
    updateState({ pending: note });
    const code = await runBuildLoop(buildAgent, note);
    if (code !== 0) return code;
    updateState({ pending: '' });
  } else if (note) {
    const code = await fix(note);
    if (code !== 0) return code;
  }

  // 3. Verify y Audit, cada uno con su tope de correcciones para no entrar en bucle
  const rounds = { verify: 0, audit: 0 };
  for (;;) {
    let gate = 'verify';
    let problem = '';
    pausePoint();
    const verify = await runVerifyGate();
    if (!verify.ok) {
      problem = `Falló ${verify.label}:\n\n${verify.output}`;
    } else {
      gate = 'audit';
      pausePoint();
      console.log(`\n=== [Autopilot · Audit independiente] (${auditAgent}, solo lectura) ===`);
      const code = await runPhaseWithRetry('audit', auditAgent, () => cmdAudit(['--agent', auditAgent], verify));
      if (!AUDIT_HAD_CHANGES) return escalate('audit', 'El plan figura como completado, pero no hay cambios de código que auditar.');
      if (code === 0) break;
      if (!LAST_AGENT_TEXT.trim()) return escalate('audit', LAST_BLOCKER.reason);
      problem = `Un auditor independiente encontró estos problemas:\n\n${LAST_AGENT_TEXT}`;
    }
    if (rounds[gate] >= maxRounds) {
      const what = gate === 'verify' ? `${verify.label} sigue fallando` : 'El audit sigue encontrando problemas';
      return escalate(gate, `${what} tras ${maxRounds} rondas de corrección.`, gate === 'verify' ? verify.output.slice(-420) : LAST_AGENT_TEXT);
    }
    rounds[gate] += 1;
    console.log(`\n=== [Autopilot · Corrección ${rounds[gate]}/${maxRounds} tras ${phaseTitle(gate)}] (${buildAgent}) ===`);
    const code = await fix(problem);
    if (code !== 0) return code;
  }

  const tested = core.detectVerifySteps(process.cwd()).length > 0;
  const summary = tested ? 'Verify y audit superados.' : 'Audit superado. Este repo no tiene build ni tests que ejecutar.';
  if (LIVE) LIVE.summary = `${summary} Cambios listos para tu revisión.`;
  console.log(`\n=== [Autopilot] Completado. ${summary} Revisa los cambios: no se ha hecho push ni merge. ===`);
  return 0;
}

// Agente pedido con --agent, para que la telemetría registre el que se usa de verdad.
function requestedAgent(args, fallback) {
  const i = args.indexOf('--agent');
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const inline = args.find((a) => a.startsWith('--agent='));
  return inline ? inline.slice('--agent='.length) : fallback;
}

async function runBuildPhase(defaultAgent, args) {
  const forceHandoff = args.includes('--force');
  validateSpecHandoff(forceHandoff);

  let agent = defaultAgent;
  let runAll = false;
  const passArgs = [];
  const geminiNotes = [];

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--force') {
      continue;
    } else if (a === '--agent') {
      i += 1;
      if (i >= args.length) {
        console.error('Error: --agent requiere un valor (gemini|sonnet|opus).');
        process.exit(1);
      }
      agent = args[i];
    } else if (a.startsWith('--agent=')) {
      agent = a.slice('--agent='.length);
    } else if (a === '--all') {
      runAll = true;
    } else if (a === '--effort') {
      i += 1;
      if (i >= args.length) {
        console.error('Error: --effort requiere un nivel (low|medium|high|max).');
        process.exit(1);
      }
      EFFORT = normalizeEffort(args[i]);
    } else if (a.startsWith('--effort=')) {
      EFFORT = normalizeEffort(a.slice('--effort='.length));
    } else {
      passArgs.push(a);
      geminiNotes.push(a);
    }
  }

  if (!['gemini', 'sonnet', 'opus'].includes(agent)) {
    console.error(`Error: Agente inválido '${agent}'. Usa: gemini, sonnet u opus.`);
    process.exit(1);
  }

  const sysPrompt = requirePrompt('build-claude.md');
  const userPrompt = runAll
    ? 'Modo --all: Lee docs/factory/plan.md y docs/factory/spec.md. Implementa secuencialmente todas las tareas pendientes [ ] verificando los tests y marcando cada una como [x].'
    : 'Lee docs/factory/plan.md y docs/factory/spec.md. Implementa únicamente la primera tarea pendiente [ ], verifica que sus tests pasan y márcala como [x].';

  if (agent === 'gemini') {
    fs.mkdirSync(path.join('docs', 'factory'), { recursive: true });
    const extra = geminiNotes.length ? `\n\nNotas adicionales: ${geminiNotes.join(' ')}` : '';
    const full = `${sysPrompt}\n\n---\n\n## Instrucción de Ejecución\n${userPrompt}${extra}\n`;
    return invokeGeminiPrint('auto', full);
  }

  if (!commandExists('claude')) {
    console.error("Error: No se encontró el CLI 'claude' en el PATH.");
    process.exit(1);
  }
  const extraUser = geminiNotes.length ? `${userPrompt}\n\nNotas adicionales: ${geminiNotes.join(' ')}` : userPrompt;
  return invokeClaudePhase(agent, 'build-claude.md', extraUser);
}

function runGitCapture(gitArgs, allowExit1 = false) {
  try {
    return execFileSync('git', gitArgs, {
      env: SANITIZED_ENV,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 15 * 1024 * 1024,
    });
  } catch (err) {
    if (allowExit1 && err && err.status === 1 && typeof err.stdout === 'string') {
      return err.stdout;
    }
    throw err;
  }
}

// El auditor es de solo lectura y no puede ejecutar los tests: recibe el resultado de Verify.
function verifyEvidence(verify) {
  if (!verify) return '';
  const text = verify.skipped
    ? 'Este repositorio no tiene build ni tests detectables: no se ha ejecutado ninguno.'
    : `La factoría acaba de ejecutar ${verify.label} sobre este mismo código y ha terminado con código 0. Final de la salida:\n\n\`\`\`\n${verify.output.slice(-1500)}\n\`\`\``;
  return `\n\n---\n\n## Resultado de Verify\n${text}\n`;
}

async function cmdAudit(args, verify = null) {
  AUDIT_HAD_CHANGES = true;
  const { agent, notes } = parsePhaseFlags(args, getConfiguredAgent('audit', 'opus'));
  try {
    runGitCapture(['rev-parse', '--is-inside-work-tree']);
  } catch {
    console.error('Error: El directorio actual no es un repositorio Git.');
    process.exit(1);
  }
  if (!fs.existsSync('docs/factory/spec.md')) {
    console.error('Error: No existe docs/factory/spec.md para comparar contra el diff.');
    process.exit(1);
  }

  let hasHead = true;
  try {
    runGitCapture(['rev-parse', '--verify', 'HEAD']);
  } catch {
    hasHead = false;
  }

  let trackedDiff = '';
  if (hasHead) {
    let diffBase = 'HEAD';
    for (const candidate of ['origin/main', 'main', 'origin/master', 'master']) {
      try {
        const mb = runGitCapture(['merge-base', candidate, 'HEAD']).trim();
        const headSha = runGitCapture(['rev-parse', 'HEAD']).trim();
        if (mb && mb !== headSha) {
          diffBase = mb;
          console.log(`[Audit] Auditando rama completa desde merge-base ${mb.slice(0, 8)} (${candidate}) + working tree.`);
          break;
        }
      } catch {
        // Candidate branch not found
      }
    }
    // Trabajando directamente en main no hay merge-base útil: se usa el commit en el que
    // empezó el autopilot, para no perder lo que los agentes hayan comiteado.
    const { baseSha } = readState();
    if (diffBase === 'HEAD' && baseSha) {
      try {
        runGitCapture(['merge-base', '--is-ancestor', baseSha, 'HEAD']);
        diffBase = baseSha;
      } catch {
        // El commit ya no pertenece a esta rama
      }
    }
    trackedDiff = runGitCapture(['diff', diffBase, '--', '.', ':!docs/factory/', ':!GEMINI.md', ':!CLAUDE.md', ':!.claude/settings.json']);
  } else {
    trackedDiff = [
      runGitCapture(['diff', '--cached', '--', '.', ':!docs/factory/', ':!GEMINI.md', ':!CLAUDE.md', ':!.claude/settings.json']),
      runGitCapture(['diff', '--', '.', ':!docs/factory/', ':!GEMINI.md', ':!CLAUDE.md', ':!.claude/settings.json']),
    ].filter(Boolean).join('\n');
  }

  let untrackedDiff = '';
  const untrackedRaw = runGitCapture(['ls-files', '--others', '--exclude-standard', '-z']);
  if (untrackedRaw) {
    for (const file of untrackedRaw.split('\0').filter(Boolean)) {
      if (file.startsWith('docs/factory/') || file === 'GEMINI.md' || file === 'CLAUDE.md' || file === '.claude/settings.json') continue;
      try {
        const d = runGitCapture(['diff', '--no-index', '--', '/dev/null', file], true);
        if (d) untrackedDiff += `${d}\n`;
      } catch {
        // Ignore binary/unreadable edge cases
      }
    }
  }

  const fullDiff = [trackedDiff.trimEnd(), untrackedDiff.trimEnd()].filter(Boolean).join('\n\n');
  if (!fullDiff.trim()) {
    console.log('No hay cambios pendientes (ni archivos modificados ni archivos nuevos sin seguimiento) para auditar.');
    AUDIT_HAD_CHANGES = false;
    return 0;
  }

  const specContent = fs.readFileSync('docs/factory/spec.md', 'utf8');
  const notesBlock = notes ? `\n\n---\n\n## Notas del Usuario\n${notes}\n` : '';
  const diffPayload = `## docs/factory/spec.md\n\`\`\`markdown\n${specContent}\n\`\`\`\n\n---\n\n## Git Diff Completo\n\`\`\`diff\n${fullDiff}\n\`\`\`${verifyEvidence(verify)}${notesBlock}\n`;

  if (agent === 'gemini') {
    const instructions = requirePrompt('audit-gemini.md');
    await invokeGeminiPrint('plan', `${instructions}\n\n---\n\n${diffPayload}`);
  } else {
    await invokeClaudePrint(agent, 'audit-gemini.md', `Audita estrictamente el siguiente Git Diff contra docs/factory/spec.md:\n\n${diffPayload}`, true);
  }
  fs.writeFileSync(AUDIT_REPORT_REL, `${LAST_AGENT_TEXT.trim()}\n`, 'utf8');
  return 0;
}

function slugifyWorktreeName(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^feat\//, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function listWorktreesRaw() {
  const raw = runGitCapture(['worktree', 'list', '--porcelain']);
  const blocks = raw.trim().split(/\r?\n\r?\n/).filter(Boolean);
  return blocks.map((blk, index) => {
    const entry = { path: '', head: '', branch: null, bare: false, detached: false, isMain: index === 0 };
    for (const line of blk.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) entry.path = line.slice(9).trim();
      else if (line.startsWith('HEAD ')) entry.head = line.slice(5).trim();
      else if (line.startsWith('branch ')) entry.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
      else if (line === 'bare') entry.bare = true;
      else if (line === 'detached') entry.detached = true;
    }
    return entry;
  });
}

function cmdWorktree(args) {
  const action = args[0] || 'list';
  try {
    runGitCapture(['rev-parse', '--is-inside-work-tree']);
  } catch {
    console.error('Error: El directorio actual no es un repositorio Git.');
    process.exit(1);
  }

  if (action === 'list' || action === 'ls') {
    const items = listWorktreesRaw();
    console.log(`Git Worktrees (${items.length}):\n`);
    for (const wt of items) {
      const tag = wt.isMain ? '[main]' : '[worktree]';
      const br = wt.branch || (wt.detached ? `HEAD (${wt.head.slice(0, 7)})` : 'sin rama');
      console.log(`  ${tag.padEnd(11)} ${br.padEnd(28)} ${wt.path}`);
    }
    return;
  }

  if (action === 'add' || action === 'new') {
    let rawName = '';
    let baseRef = '';
    let withPlan = false;
    for (let i = 1; i < args.length; i += 1) {
      if (args[i] === '--base' && i + 1 < args.length) {
        baseRef = args[i + 1];
        i += 1;
      } else if (args[i] === '--with-plan') {
        withPlan = true;
      } else if (!rawName) {
        rawName = args[i];
      }
    }
    const slug = slugifyWorktreeName(rawName);
    if (!slug) {
      console.error('Uso: factory worktree add <nombre-ticket> [--base <rama>] [--with-plan]');
      process.exit(1);
    }
    const branchName = rawName.includes('/') ? rawName.trim() : `feat/${slug}`;
    const repoTop = path.resolve(runGitCapture(['rev-parse', '--show-toplevel']).trim());
    const repoName = path.basename(repoTop);
    const wtRoot = path.join(path.dirname(repoTop), '.factory-worktrees', repoName);
    const wtPath = path.join(wtRoot, slug);
    fs.mkdirSync(wtRoot, { recursive: true });

    const gitArgs = ['worktree', 'add', '-b', branchName, wtPath];
    if (baseRef) gitArgs.push(baseRef);
    runGitCapture(gitArgs);

    // Por defecto empieza limpio: la spec y el plan de esta carpeta son de otra issue
    const srcFactory = path.join(repoTop, 'docs', 'factory');
    const dstFactory = path.join(wtPath, 'docs', 'factory');
    if (withPlan && fs.existsSync(srcFactory)) {
      fs.mkdirSync(dstFactory, { recursive: true });
      for (const f of ['intent.md', 'spec.md', 'plan.md']) {
        const srcFile = path.join(srcFactory, f);
        const dstFile = path.join(dstFactory, f);
        if (fs.existsSync(srcFile) && !fs.existsSync(dstFile)) {
          fs.copyFileSync(srcFile, dstFile);
        }
      }
    }

    console.log(`Worktree creado:\n  Ruta: ${wtPath}\n  Rama: ${branchName}`);
    return;
  }

  if (action === 'remove' || action === 'rm') {
    const target = args[1];
    const force = args.includes('--force');
    if (!target) {
      console.error('Uso: factory worktree remove <ruta|nombre> [--force]');
      process.exit(1);
    }
    const items = listWorktreesRaw();
    const match = items.find(
      (wt) =>
        !wt.isMain &&
        (path.resolve(wt.path).toLowerCase() === path.resolve(target).toLowerCase() ||
          path.basename(wt.path).toLowerCase() === target.toLowerCase() ||
          (wt.branch && wt.branch.toLowerCase() === target.toLowerCase()))
    );
    if (!match) {
      console.error(`No se encontró un worktree secundario que coincida con '${target}'.`);
      process.exit(1);
    }
    const rmArgs = ['worktree', 'remove'];
    if (force) rmArgs.push('--force');
    rmArgs.push(match.path);
    runGitCapture(rmArgs);
    console.log(`Worktree eliminado: ${match.path}`);
    return;
  }

  console.error('Uso: factory worktree <list|add|remove> [args]');
  process.exit(1);
}

function cmdStatus() {
  console.log(`Estado de AI Software Factory en ${process.cwd()}:\n`);
  for (const item of ['intent.md', 'spec.md', 'plan.md', 'qa-report.md']) {
    const p = path.join('docs', 'factory', item);
    if (fs.existsSync(p)) {
      const content = fs.readFileSync(p, 'utf8');
      if (content.trim()) {
        console.log(`  [OK]       docs/factory/${item} (${content.split(/\r?\n/).length} líneas)`);
      } else {
        console.log(`  [VACÍO]    docs/factory/${item}`);
      }
    } else {
      console.log(`  [FALTA]    docs/factory/${item}`);
    }
  }

  const attDir = path.join('docs', 'factory', 'attachments');
  const attCount = fs.existsSync(attDir)
    ? fs.readdirSync(attDir, { withFileTypes: true }).filter((e) => e.isFile()).length
    : 0;
  console.log(`  [ADJUNTOS] ${attCount} archivo(s) en docs/factory/attachments/\n`);

  const planPath = path.join('docs', 'factory', 'plan.md');
  if (!fs.existsSync(planPath)) {
    console.log('Progreso de plan.md: archivo no generado.');
    return;
  }
  const lines = fs.readFileSync(planPath, 'utf8').split(/\r?\n/);
  const done = lines.filter((l) => /^\s*[-*]\s*\[[xX]\]\s/.test(l));
  const pending = lines.filter((l) => /^\s*[-*]\s*\[\s\]\s/.test(l));
  console.log(`Progreso de plan.md: ${done.length} / ${done.length + pending.length} tareas completadas (${pending.length} pendientes)`);
  if (pending.length > 0) {
    console.log('Tareas pendientes:');
    pending.forEach((l) => console.log(`  ${l}`));
  }
}

function checkHealth(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function openBrowser(url) {
  if (IS_WIN) {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function cmdUi() {
  const uiDir = path.join(FACTORY_HOME, 'ui');
  const serverJs = path.join(uiDir, 'server.js');
  const port = Number(process.env.FACTORY_UI_PORT || 4321);
  const url = `http://localhost:${port}`;

  if (!fs.existsSync(serverJs)) {
    console.error(`Error: No se encontró la interfaz web en ${serverJs}`);
    process.exit(1);
  }

  if (!fs.existsSync(path.join(uiDir, 'node_modules'))) {
    console.log('Instalando dependencias de AI Factory UI...');
    runInteractiveOrPipe('npm', ['--prefix', uiDir, 'install']);
  }

  let running = await checkHealth(port);
  if (!running) {
    console.log(`Iniciando AI Factory UI en ${url}...`);
    const logFd = fs.openSync(path.join(uiDir, 'server.log'), 'a');
    const child = spawn(process.execPath, [serverJs], {
      cwd: uiDir,
      env: SANITIZED_ENV,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
    });
    child.unref();

    for (let i = 0; i < 25; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 200));
      // eslint-disable-next-line no-await-in-loop
      if (await checkHealth(port)) {
        running = true;
        break;
      }
    }
    if (!running) {
      console.log(`Aviso: El servidor está arrancando (revisa ${path.join(uiDir, 'server.log')} si no responde).`);
    }
  } else {
    console.log(`AI Factory UI ya está corriendo en ${url}`);
  }

  openBrowser(url);
}

async function main() {
  const argv = process.argv.slice(2);
  let idx = 0;
  while (idx < argv.length) {
    if (argv[idx] === '--effort') {
      idx += 1;
      if (idx >= argv.length) {
        console.error('Error: --effort requiere un nivel (low|medium|high|max).');
        process.exit(1);
      }
      EFFORT = normalizeEffort(argv[idx]);
      idx += 1;
    } else if (argv[idx].startsWith('--effort=')) {
      EFFORT = normalizeEffort(argv[idx].slice('--effort='.length));
      idx += 1;
    } else {
      break;
    }
  }

  if (idx >= argv.length) {
    usage();
    return;
  }

  let subcmd = argv[idx];
  let rest = argv.slice(idx + 1);
  if (subcmd === 'resume' && !core.lockOwner(LOCK_REL)) {
    subcmd = 'autopilot';
    rest = ['--resume', ...rest];
  }

  const LIVE_PHASES = ['discover', 'spec', 'spec-plan', 'plan', 'test-gen', 'build', 'build-pro', 'verify', 'qa', 'audit', 'autopilot'];
  if (LIVE_PHASES.includes(subcmd)) {
    beginRun(subcmd);
  }

  switch (subcmd) {
    case 'quota':
      cmdQuota(rest);
      break;
    case 'init':
      cmdInit(rest);
      break;
    case 'discover': {
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('discover', 'gemini'));
      if (!notes) {
        console.error('Error: Indica la idea inicial. Ejemplo: factory discover "Sistema de pagos"');
        process.exit(1);
      }
      process.exitCode = await runTrackedPhase('discover', agent, async () => {
        if (agent === 'gemini') await invokeGeminiPhase('discover-gemini.md', notes);
        else await invokeClaudePhase(agent, 'discover-gemini.md', notes);
      });
      break;
    }
    case 'spec': {
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('spec', 'opus'));
      if (!notes && !fs.existsSync('docs/factory/intent.md')) {
        console.error('Error: Debes indicar una descripción. Ejemplo: factory spec "Añadir login OAuth"');
        process.exit(1);
      }
      process.exitCode = await runTrackedPhase('spec', agent, async () => {
        if (agent === 'gemini') await invokeGeminiPhase('triage-gemini.md', notes);
        else await invokeClaudePhase(agent, 'triage-gemini.md', notes || 'Lee docs/factory/intent.md y genera docs/factory/spec.md.');
      });
      break;
    }
    case 'spec-plan': {
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('spec', 'opus'));
      if (!notes && !fs.existsSync('docs/factory/intent.md')) {
        console.error('Error: Debes indicar una descripción. Ejemplo: factory spec-plan "Añadir filtro por fecha"');
        process.exit(1);
      }
      const combinedNote = `${notes || 'Lee docs/factory/intent.md y el repositorio actual.'}\n\nMODO EXPRESS (1 sola pasada): Además de escribir docs/factory/intent.md y docs/factory/spec.md, genera también docs/factory/plan.md con las tareas atómicas "- [ ] Tarea N: ..." listas para ejecutar con factory build. No dejes preguntas abiertas sin resolver en spec.md; toma decisiones razonables y documéntalas.`;
      process.exitCode = await runTrackedPhase('spec-plan', agent, async () => {
        if (agent === 'gemini') await invokeGeminiPhase('triage-gemini.md', combinedNote);
        else await invokeClaudePhase(agent, 'triage-gemini.md', combinedNote);
      });
      break;
    }
    case 'plan': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero: factory spec "<descripción>"');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('plan', 'gemini'));
      process.exitCode = await runTrackedPhase('plan', agent, async () => {
        if (agent === 'gemini') {
          await invokeGeminiPhase('plan-atomic.md', notes);
        } else {
          const msg = notes
            ? `Lee docs/factory/spec.md y genera docs/factory/plan.md siguiendo estrictamente el formato atómico.\n\nNotas adicionales: ${notes}`
            : 'Lee docs/factory/spec.md y genera docs/factory/plan.md siguiendo estrictamente el formato atómico.';
          await invokeClaudePhase(agent, 'plan-atomic.md', msg);
        }
      });
      break;
    }
    case 'test-gen': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero: factory spec "<descripción>"');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('test-gen', 'gemini'));
      process.exitCode = await runTrackedPhase('test-gen', agent, async () => {
        if (agent === 'gemini') {
          await invokeGeminiPhase('testgen-gemini.md', notes);
        } else {
          const msg = notes
            ? `Lee docs/factory/spec.md y docs/factory/plan.md y genera únicamente los tests TDD en rojo.\n\nNotas adicionales: ${notes}`
            : 'Lee docs/factory/spec.md y docs/factory/plan.md y genera únicamente los tests TDD en rojo.';
          await invokeClaudePhase(agent, 'testgen-gemini.md', msg);
        }
      });
      break;
    }
    case 'build': {
      const defBuild = getConfiguredAgent('build', 'gemini');
      const agent = requestedAgent(rest, defBuild);
      process.exitCode = await runTrackedPhase('build', agent, () => runBuildPhase(agent, rest), { runAll: rest.includes('--all') });
      break;
    }
    case 'build-pro': {
      const agent = requestedAgent(rest, 'opus');
      process.exitCode = await runTrackedPhase('build-pro', agent, () => runBuildPhase(agent, rest), { runAll: rest.includes('--all') });
      break;
    }
    case 'verify': {
      const v = await runVerifyGate();
      if (!v.ok) process.exit(1);
      break;
    }
    case 'qa': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero las fases previas.');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('qa', 'gemini'));
      process.exitCode = await runTrackedPhase('qa', agent, async () => {
        if (agent === 'gemini') {
          await invokeGeminiPhase('qa-gemini.md', notes);
        } else {
          const msg = notes
            ? `Lee GEMINI.md, docs/factory/spec.md y docs/factory/plan.md. Ejecuta pruebas funcionales reales y guarda el informe en docs/factory/qa-report.md.\n\nNotas adicionales: ${notes}`
            : 'Lee GEMINI.md, docs/factory/spec.md y docs/factory/plan.md. Ejecuta pruebas funcionales reales y guarda el informe en docs/factory/qa-report.md.';
          await invokeClaudePhase(agent, 'qa-gemini.md', msg);
        }
      });
      break;
    }
    case 'audit': {
      const defAudit = getConfiguredAgent('audit', 'opus');
      process.exitCode = await runTrackedPhase('audit', requestedAgent(rest, defAudit), () => cmdAudit(rest));
      break;
    }
    case 'autopilot':
      process.exitCode = await cmdAutopilot(rest);
      break;
    case 'pause':
    case 'resume':
    case 'stop':
      await cmdControl(subcmd);
      break;
    case 'preset':
      cmdPreset(rest);
      break;
    case 'worktree':
    case 'wt':
      cmdWorktree(rest);
      break;
    case 'status':
      cmdStatus();
      break;
    case 'ui':
      await cmdUi();
      break;
    case 'help':
    case '-h':
    case '--help':
      usage();
      break;
    default:
      console.error(`Error: Subcomando desconocido '${subcmd}'.\n`);
      usage();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(`\n[Factory] ${err.message || err}`);
  process.exit(err.exitCode || 1);
});
