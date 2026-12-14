#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn, spawnSync, execFileSync } = require('child_process');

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
  verify                          Gate determinista (build/tests en código puro, 0 tokens)
  audit [--agent A]               Paso 3: Cross-review read-only de git diff [${cfg.phaseAgents.audit}]
  autopilot [--max-rounds N]      Encadena Plan -> Build -> Verify (max 2 fixes) -> Audit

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

function runStreamingAgent(cmd, args, stdinText, engineKind) {
  return new Promise((resolve) => {
    const spec = resolveSpawnSpec(cmd, args);
    const child = spawn(spec.cmd, spec.args, {
      env: SANITIZED_ENV,
      shell: spec.shell,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (stdinText !== null && stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();

    let buffer = '';
    let emittedText = false;
    const seenAgySteps = new Set();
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
            process.stdout.write(su.text_delta);
          } else if (su.step_type && su.step_type !== 'agent_response' && su.step_type !== 'user_input' && su.state === 'ACTIVE') {
            const stepKey = `${su.step_index ?? ''}:${su.tool_name || su.step_type}`;
            if (!seenAgySteps.has(stepKey)) {
              seenAgySteps.add(stepKey);
              const toolName = su.tool_name || (su.tool_info && su.tool_info.name) || su.step_type;
              const detail = summarizeToolTarget(su.tool_info && su.tool_info.parameters);
              process.stdout.write(`[Tool] ${toolName}${detail ? ` (${detail})` : ''}\n`);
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
          if (!emittedText && r.response) {
            emittedText = true;
            process.stdout.write(String(r.response));
          }
          if (r.usage) {
            usage.inputTokens = Number(r.usage.input_tokens || usage.inputTokens || 0);
            usage.outputTokens = Number(r.usage.output_tokens || usage.outputTokens || 0);
            usage.thinkingTokens = Number(r.usage.thinking_tokens || usage.thinkingTokens || 0);
            usage.cacheReadTokens = Number(r.usage.cache_read_tokens || usage.cacheReadTokens || 0);
            usage.totalTokens = usage.inputTokens + usage.cacheReadTokens + usage.outputTokens + usage.thinkingTokens;
          }
          if (typeof r.num_turns === 'number') usage.turns = r.num_turns;
          return;
        }
        return;
      }

      // Claude stream-json
      if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
        for (const block of obj.message.content) {
          if (block.type === 'text' && block.text) {
            emittedText = true;
            process.stdout.write(`${block.text}\n`);
          } else if (block.type === 'tool_use') {
            const detail = summarizeToolTarget(block.input);
            process.stdout.write(`[Tool] ${block.name}${detail ? ` (${detail})` : ''}\n`);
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
        if (!emittedText && obj.result) {
          emittedText = true;
          process.stdout.write(`${String(obj.result)}\n`);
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
      }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });

    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk.toString('utf8'));
    });

    child.on('error', (err) => {
      console.error(`Error ejecutando ${cmd}: ${err.message}`);
      LAST_RUN_USAGE = usage;
      resolve(1);
    });

    child.on('close', (code) => {
      if (buffer.trim()) handleLine(buffer);
      if (emittedText) process.stdout.write('\n');
      LAST_RUN_USAGE = usage;
      resolve(typeof code === 'number' ? code : 0);
    });
  });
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
      const code = await runStreamingAgent('agy', args, null, 'agy');
      if (code !== 0) process.exit(code);
      return code;
    } finally {
      if (tmpPromptFile && fs.existsSync(tmpPromptFile)) {
        try { fs.unlinkSync(tmpPromptFile); } catch { /* ignore */ }
      }
    }
  }
  if (commandExists('gemini')) {
    const dir = EFFORT ? `${effortDirective(EFFORT)}\n\n` : '';
    const finalPrompt = `${dir}${promptText}`;
    return runInteractiveOrPipe('gemini', ['-p', finalPrompt]);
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
  const code = await runStreamingAgent('claude', args, finalUser, 'claude');
  if (code !== 0) process.exit(code);
  return code;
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
  const code = await runStreamingAgent('claude', args, stdinPayload, 'claude');
  if (code !== 0) process.exit(code);
  return code;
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

function detectVerifyCommand(cwd = process.cwd()) {
  const pkgPath = path.join(cwd, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const scripts = (pkg && pkg.scripts) || {};
      if (scripts.build && scripts.test && !String(scripts.test).includes('no test specified')) {
        return { cmd: 'npm', args: ['run', 'build'], label: 'npm run build' };
      }
      if (scripts.build) return { cmd: 'npm', args: ['run', 'build'], label: 'npm run build' };
      if (scripts.test && !String(scripts.test).includes('no test specified')) {
        return { cmd: 'npm', args: ['test'], label: 'npm test' };
      }
    } catch {
      // Fall through
    }
  }
  if (fs.existsSync(path.join(cwd, 'Cargo.toml'))) return { cmd: 'cargo', args: ['test'], label: 'cargo test' };
  if (fs.existsSync(path.join(cwd, 'go.mod'))) return { cmd: 'go', args: ['test', './...'], label: 'go test ./...' };
  if (fs.existsSync(path.join(cwd, 'pyproject.toml')) || fs.existsSync(path.join(cwd, 'pytest.ini'))) {
    return { cmd: 'pytest', args: [], label: 'pytest' };
  }
  return null;
}

function runVerifyGate() {
  const detected = detectVerifyCommand(process.cwd());
  if (!detected) {
    console.log('[Verify Gate] No se detectó comando automático de build/test en este repo (omitido).');
    return { ok: true, skipped: true, output: '' };
  }
  console.log(`\n[Verify Gate] Ejecutando verificación determinista: ${detected.label} ...`);
  const spec = resolveSpawnSpec(detected.cmd, detected.args);
  const t0 = Date.now();
  const res = spawnSync(spec.cmd, spec.args, {
    env: SANITIZED_ENV,
    shell: spec.shell,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (combined) console.log(combined);
  const code = typeof res.status === 'number' ? res.status : 1;
  appendRunLog({
    phase: 'verify',
    agent: 'deterministic',
    effort: '-',
    durationSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    exitCode: code,
  });
  if (code === 0) {
    console.log(`[Verify Gate] OK (${detected.label})`);
    return { ok: true, skipped: false, output: combined };
  }
  console.error(`[Verify Gate] FALLO con código ${code} (${detected.label})`);
  return { ok: false, skipped: false, output: combined.slice(-4000) };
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

async function runTrackedPhase(phase, agent, fn) {
  const prevEffort = EFFORT;
  if (!EFFORT) EFFORT = getConfiguredEffort(phase);
  LAST_RUN_USAGE = null;
  const t0 = Date.now();
  let code = 0;
  try {
    const ret = await fn();
    if (typeof ret === 'number') code = ret;
  } catch (err) {
    code = 1;
    appendRunLog({
      phase,
      agent,
      effort: EFFORT || 'medium',
      durationSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
      exitCode: code,
      usage: LAST_RUN_USAGE,
    });
    EFFORT = prevEffort;
    throw err;
  }
  const durationSec = Number(((Date.now() - t0) / 1000).toFixed(1));
  const u = LAST_RUN_USAGE;
  appendRunLog({
    phase,
    agent,
    effort: EFFORT || 'medium',
    durationSec,
    exitCode: code,
    usage: u,
  });
  if (u && (u.totalTokens > 0 || u.inputTokens > 0 || u.outputTokens > 0)) {
    const cachePart = u.cacheReadTokens ? ` (cache: ${formatTokenShort(u.cacheReadTokens)})` : '';
    const thinkPart = u.thinkingTokens ? ` · think: ${formatTokenShort(u.thinkingTokens)}` : '';
    const costPart = typeof u.costUsd === 'number' ? ` · ~$${u.costUsd}` : '';
    console.log(
      `\n[Factory Telemetry] ${phase} · ${agent} (${EFFORT || 'medium'}) · ${durationSec}s · in: ${formatTokenShort(
        u.inputTokens
      )}${cachePart} · out: ${formatTokenShort(u.outputTokens)}${thinkPart} · total: ${formatTokenShort(u.totalTokens)}${costPart}`
    );
  }
  EFFORT = prevEffort;
  return code;
}

async function cmdAutopilot(args) {
  let maxRounds = loadFactoryConfig().autopilot?.maxRounds || 2;
  const noteParts = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--max-rounds' && i + 1 < args.length) {
      maxRounds = Math.max(1, Math.min(4, Number(args[i + 1]) || 2));
      i += 1;
    } else if (args[i] === '--effort' && i + 1 < args.length) {
      EFFORT = normalizeEffort(args[i + 1]);
      i += 1;
    } else if (args[i].startsWith('--effort=')) {
      EFFORT = normalizeEffort(args[i].slice('--effort='.length));
    } else {
      noteParts.push(args[i]);
    }
  }
  const userNote = noteParts.join(' ').trim();
  const cfg = loadFactoryConfig();

  if (!isSpecReady()) {
    const hasIntent = fs.existsSync('docs/factory/intent.md') && fs.readFileSync('docs/factory/intent.md', 'utf8').trim().length > 250;
    if (userNote || hasIntent) {
      const specAgent = cfg.phaseAgents.spec || 'opus';
      console.log(`\n=== [Autopilot 0/3] Spec + Plan (${specAgent}) ===`);
      const combinedNote = `${userNote || 'Lee docs/factory/intent.md y el repositorio actual.'}\n\nMODO EXPRESS (1 sola pasada): Además de escribir docs/factory/intent.md y docs/factory/spec.md, genera también docs/factory/plan.md con las tareas atómicas "- [ ] Tarea N: ..." listas para ejecutar con factory build. No dejes preguntas abiertas sin resolver en spec.md; toma decisiones razonables y documéntalas.`;
      await runTrackedPhase('spec-plan', specAgent, async () => {
        if (specAgent === 'gemini') await invokeGeminiPhase('triage-gemini.md', combinedNote);
        else await invokeClaudePhase(specAgent, 'triage-gemini.md', combinedNote);
      });
    }
  }

  validateSpecHandoff(false);

  const planPath = path.join('docs', 'factory', 'plan.md');
  const planText = fs.existsSync(planPath) ? fs.readFileSync(planPath, 'utf8') : '';
  const hasRealTasks = /^\s*[-*]\s*\[\s\]\s+/m.test(planText) && !planText.includes('Triaje y especificación (`factory spec');

  if (!hasRealTasks) {
    const planAgent = cfg.phaseAgents.plan || 'gemini';
    console.log(`\n=== [Autopilot 1/3] Plan Atómico (${planAgent}) ===`);
    await runTrackedPhase('plan', planAgent, async () => {
      if (planAgent === 'gemini') await invokeGeminiPhase('plan-atomic.md', '');
      else await invokeClaudePhase(planAgent, 'plan-atomic.md', 'Lee docs/factory/spec.md y genera docs/factory/plan.md en tareas atómicas.');
    });
  }

  const buildAgent = cfg.phaseAgents.build || 'gemini';
  console.log(`\n=== [Autopilot 2/3] Build --all (${buildAgent}) ===`);
  await runTrackedPhase('build', buildAgent, async () => {
    await runBuildPhase(buildAgent, ['--all', '--force']);
  });

  // Deterministic Verification Gate with hard cap against infinite fix loops (Slide 05 & 06)
  let verify = runVerifyGate();
  let round = 1;
  while (!verify.ok && round <= maxRounds) {
    console.log(`\n=== [Autopilot Fix Ronda ${round}/${maxRounds}] (${buildAgent}) ===`);
    const fixNote = `El gate determinista de build/tests falló. Corrige únicamente estos errores sin alterar la spec:\n\n${verify.output}`;
    await runTrackedPhase('build-fix', buildAgent, async () => {
      await runBuildPhase(buildAgent, ['--all', '--force', fixNote]);
    });
    verify = runVerifyGate();
    round += 1;
  }

  if (!verify.ok) {
    console.error(`\n[Autopilot DETENIDO] El gate de build/tests siguió fallando tras ${maxRounds} rondas. Escalando a revisión humana sin gastar cuota en Audit.`);
    process.exit(1);
  }

  const auditAgent = cfg.phaseAgents.audit || 'opus';
  console.log(`\n=== [Autopilot 3/3] Audit independiente (${auditAgent} · solo lectura) ===`);
  await runTrackedPhase('audit', auditAgent, async () => {
    await cmdAudit(['--agent', auditAgent]);
  });

  console.log('\n=== [Autopilot] Completado. Revisa el dictamen y haz merge cuando des tu OK. ===');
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

async function cmdAudit(args) {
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
    return;
  }

  const specContent = fs.readFileSync('docs/factory/spec.md', 'utf8');
  const notesBlock = notes ? `\n\n---\n\n## Notas del Usuario\n${notes}\n` : '';
  const diffPayload = `## docs/factory/spec.md\n\`\`\`markdown\n${specContent}\n\`\`\`\n\n---\n\n## Git Diff Completo\n\`\`\`diff\n${fullDiff}\n\`\`\`${notesBlock}\n`;

  if (agent === 'gemini') {
    const instructions = requirePrompt('audit-gemini.md');
    return invokeGeminiPrint('plan', `${instructions}\n\n---\n\n${diffPayload}`);
  }

  return invokeClaudePrint(agent, 'audit-gemini.md', `Audita estrictamente el siguiente Git Diff contra docs/factory/spec.md:\n\n${diffPayload}`, true);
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
    for (let i = 1; i < args.length; i += 1) {
      if (args[i] === '--base' && i + 1 < args.length) {
        baseRef = args[i + 1];
        i += 1;
      } else if (!rawName) {
        rawName = args[i];
      }
    }
    const slug = slugifyWorktreeName(rawName);
    if (!slug) {
      console.error('Uso: factory worktree add <nombre-ticket> [--base <rama>]');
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

    const srcFactory = path.join(repoTop, 'docs', 'factory');
    const dstFactory = path.join(wtPath, 'docs', 'factory');
    if (fs.existsSync(srcFactory)) {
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

  const subcmd = argv[idx];
  const rest = argv.slice(idx + 1);

  switch (subcmd) {
    case 'init':
      cmdInit(rest);
      break;
    case 'discover': {
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('discover', 'gemini'));
      if (!notes) {
        console.error('Error: Indica la idea inicial. Ejemplo: factory discover "Sistema de pagos"');
        process.exit(1);
      }
      await runTrackedPhase('discover', agent, async () => {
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
      await runTrackedPhase('spec', agent, async () => {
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
      await runTrackedPhase('spec-plan', agent, async () => {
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
      await runTrackedPhase('plan', agent, async () => {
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
      await runTrackedPhase('test-gen', agent, async () => {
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
      await runTrackedPhase('build', defBuild, async () => runBuildPhase(defBuild, rest));
      break;
    }
    case 'build-pro':
      await runTrackedPhase('build-pro', 'opus', async () => runBuildPhase('opus', rest));
      break;
    case 'verify': {
      const v = runVerifyGate();
      if (!v.ok) process.exit(1);
      break;
    }
    case 'qa': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero las fases previas.');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredAgent('qa', 'gemini'));
      await runTrackedPhase('qa', agent, async () => {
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
      await runTrackedPhase('audit', defAudit, async () => cmdAudit(rest));
      break;
    }
    case 'autopilot':
      await cmdAutopilot(rest);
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
  console.error(err.message || err);
  process.exit(1);
});
