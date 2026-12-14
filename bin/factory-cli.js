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
let EFFORT = process.env.FACTORY_EFFORT || '';

function loadSavedFactoryConfig() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const SAVED_CONFIG = loadSavedFactoryConfig();

function getConfiguredPhaseAgent(phase, fallback) {
  const candidate = SAVED_CONFIG.phaseAgents && SAVED_CONFIG.phaseAgents[phase];
  return ['gemini', 'sonnet', 'opus'].includes(candidate) ? candidate : fallback;
}

function applyConfiguredPhaseEffort(phase) {
  if (EFFORT) return;
  const candidate = SAVED_CONFIG.phaseEfforts && SAVED_CONFIG.phaseEfforts[phase];
  if (['low', 'medium', 'high', 'max'].includes(candidate)) {
    EFFORT = candidate;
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
  console.log(`AI Software Factory — Orquestador Multi-Motor (Patrón A: Opus Spec/Audit + Gemini Build)

Uso:
  factory [--effort <nivel>] <subcomando> [argumentos]

Subcomandos:
  init [--force]         Inicializa docs/factory/{intent,spec,plan}.md,
                         .claude/settings.json, CLAUDE.md y GEMINI.md
  discover [--agent A] "<idea>"
                         Fase 1: Office Hours (preguntas + intent.md) [def: gemini]
  spec [--agent A] "<descripción>"
                         Fase 2: Genera intent.md y spec.md [def: opus]
  plan [--agent A] [notas]
                         Fase 3: Divide spec.md en tareas atómicas [def: gemini]
  test-gen [--agent A] [notas]
                         Fase 4: Escribe tests TDD en rojo [def: gemini]
  build [--agent A] [--all] [flags]
                         Fase 5A: Implementa siguiente tarea (o --all) [def: gemini]
  build-pro [--all]      Fase 5B: Implementa o depura tarea compleja con Opus
  qa [--agent A] [notas] Fase 6: Ejecuta QA funcional y genera qa-report.md [def: gemini]
  audit [--agent A]      Fase 7: Audita git diff contra spec.md [def: opus]
  worktree <list|add|remove> [args]
                         Gestiona git worktrees aislados por ticket/feature
  status                 Muestra artefactos existentes y progreso de plan.md
  ui                     Arranca la interfaz web local (puerto 4321) y la abre
                         en tu navegador
  help                   Muestra este menú de ayuda

Opciones globales:
  --agent <motor>        gemini (Neon/AI Pro), sonnet u opus
  --effort <nivel>       Nivel de razonamiento: low, medium, high, max`);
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

function runInteractiveOrPipe(cmd, args, stdinText = null) {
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
    process.exit(1);
  }
  if (typeof res.status === 'number' && res.status !== 0) {
    process.exit(res.status);
  }
}

function requirePrompt(name) {
  const filePath = path.join(PROMPTS_DIR, name);
  if (!fs.existsSync(filePath)) {
    console.error(`Error: No se encontró el prompt requerido: ${filePath}`);
    process.exit(1);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function invokeGeminiPrint(mode, promptText) {
  if (commandExists('agy')) {
    const args = ['--dangerously-skip-permissions'];
    if (mode) args.push('--mode', mode);
    if (EFFORT) args.push('--effort', EFFORT);
    if (Buffer.byteLength(promptText, 'utf8') > 150000 || IS_WIN) {
      args.push('-p');
      runInteractiveOrPipe('agy', args, promptText);
    } else {
      args.push('-p', promptText);
      runInteractiveOrPipe('agy', args);
    }
    return;
  }
  if (commandExists('gemini')) {
    const dir = EFFORT ? `${effortDirective(EFFORT)}\n\n` : '';
    const finalPrompt = `${dir}${promptText}`;
    runInteractiveOrPipe('gemini', ['-p', finalPrompt]);
    return;
  }
  console.error("Error: No se encontró 'agy' ni 'gemini' en el PATH.");
  process.exit(1);
}

function invokeClaudePhase(model, promptName, userText, extraArgs = []) {
  if (!commandExists('claude')) {
    console.error("Error: No se encontró el CLI 'claude' en el PATH.");
    process.exit(1);
  }
  const sysPrompt = requirePrompt(promptName);
  fs.mkdirSync(path.join('docs', 'factory'), { recursive: true });
  const args = ['--model', model];
  if (EFFORT) args.push('--effort', EFFORT);
  args.push(...extraArgs);
  const finalUser = userText || 'Ejecuta estrictamente las instrucciones del sistema sobre el repositorio actual.';
  args.push('--append-system-prompt', sysPrompt, finalUser);
  runInteractiveOrPipe('claude', args);
}

function invokeClaudePrint(model, promptName, stdinPayload, readOnly = false) {
  if (!commandExists('claude')) {
    console.error("Error: No se encontró el CLI 'claude' en el PATH.");
    process.exit(1);
  }
  const sysPrompt = requirePrompt(promptName);
  const args = ['--model', model, '-p'];
  if (EFFORT) args.push('--effort', EFFORT);
  if (readOnly) {
    args.push('--allowedTools', 'Read,Glob,Grep');
  }
  args.push('--append-system-prompt', sysPrompt);
  runInteractiveOrPipe('claude', args, stdinPayload);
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

function invokeGeminiPhase(promptName, userText) {
  const instructions = requirePrompt(promptName);
  fs.mkdirSync(path.join('docs', 'factory'), { recursive: true });
  const full = userText
    ? `${instructions}\n\n---\n\n## Solicitud / Notas del Usuario\n${userText}\n`
    : instructions;
  invokeGeminiPrint('accept-edits', full);
}

function runBuildPhase(defaultAgent, args) {
  if (!fs.existsSync('docs/factory/spec.md')) {
    console.error('Error: No existe docs/factory/spec.md. Ejecuta primero: factory spec "<descripción>"');
    process.exit(1);
  }

  let agent = defaultAgent;
  let runAll = false;
  const passArgs = [];
  const geminiNotes = [];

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
    invokeGeminiPrint('accept-edits', full);
    return;
  }

  if (!commandExists('claude')) {
    console.error("Error: No se encontró el CLI 'claude' en el PATH.");
    process.exit(1);
  }
  const claudeArgs = ['--model', agent, '--append-system-prompt', sysPrompt, ...passArgs];
  if (EFFORT) claudeArgs.push('--effort', EFFORT);
  claudeArgs.push(userPrompt);
  runInteractiveOrPipe('claude', claudeArgs);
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

function cmdAudit(args) {
  const { agent, notes } = parsePhaseFlags(args, getConfiguredPhaseAgent('audit', 'opus'));
  applyConfiguredPhaseEffort('audit');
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
    trackedDiff = runGitCapture(['diff', 'HEAD']);
  } else {
    trackedDiff = [runGitCapture(['diff', '--cached']), runGitCapture(['diff'])].filter(Boolean).join('\n');
  }

  let untrackedDiff = '';
  const untrackedRaw = runGitCapture(['ls-files', '--others', '--exclude-standard', '-z']);
  if (untrackedRaw) {
    for (const file of untrackedRaw.split('\0').filter(Boolean)) {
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
    invokeGeminiPrint('plan', `${instructions}\n\n---\n\n${diffPayload}`);
    return;
  }

  invokeClaudePrint(agent, 'audit-gemini.md', `Audita estrictamente el siguiente Git Diff contra docs/factory/spec.md:\n\n${diffPayload}`, true);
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
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredPhaseAgent('discover', 'gemini'));
      applyConfiguredPhaseEffort('discover');
      if (!notes) {
        console.error('Error: Indica la idea inicial. Ejemplo: factory discover "Sistema de pagos"');
        process.exit(1);
      }
      if (agent === 'gemini') {
        invokeGeminiPhase('discover-gemini.md', notes);
      } else {
        invokeClaudePhase(agent, 'discover-gemini.md', notes);
      }
      break;
    }
    case 'spec': {
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredPhaseAgent('spec', 'opus'));
      applyConfiguredPhaseEffort('spec');
      if (!notes && !fs.existsSync('docs/factory/intent.md')) {
        console.error('Error: Debes indicar una descripción. Ejemplo: factory spec "Añadir login OAuth"');
        process.exit(1);
      }
      if (agent === 'gemini') {
        invokeGeminiPhase('triage-gemini.md', notes);
      } else {
        const msg = notes || 'Lee docs/factory/intent.md y el repositorio actual para generar docs/factory/spec.md.';
        invokeClaudePhase(agent, 'triage-gemini.md', msg);
      }
      break;
    }
    case 'plan': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero: factory spec "<descripción>"');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredPhaseAgent('plan', 'gemini'));
      applyConfiguredPhaseEffort('plan');
      if (agent === 'gemini') {
        invokeGeminiPhase('plan-atomic.md', notes);
      } else {
        const msg = notes
          ? `Lee docs/factory/spec.md y genera docs/factory/plan.md siguiendo estrictamente el formato atómico.\n\nNotas adicionales: ${notes}`
          : 'Lee docs/factory/spec.md y genera docs/factory/plan.md siguiendo estrictamente el formato atómico.';
        invokeClaudePhase(agent, 'plan-atomic.md', msg);
      }
      break;
    }
    case 'test-gen': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero: factory spec "<descripción>"');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredPhaseAgent('test-gen', 'gemini'));
      applyConfiguredPhaseEffort('test-gen');
      if (agent === 'gemini') {
        invokeGeminiPhase('testgen-gemini.md', notes);
      } else {
        const msg = notes
          ? `Lee docs/factory/spec.md y docs/factory/plan.md y genera únicamente los tests TDD en rojo.\n\nNotas adicionales: ${notes}`
          : 'Lee docs/factory/spec.md y docs/factory/plan.md y genera únicamente los tests TDD en rojo.';
        invokeClaudePhase(agent, 'testgen-gemini.md', msg);
      }
      break;
    }
    case 'build':
      applyConfiguredPhaseEffort('build');
      runBuildPhase(getConfiguredPhaseAgent('build', 'gemini'), rest);
      break;
    case 'build-pro':
      applyConfiguredPhaseEffort('build');
      runBuildPhase('opus', rest);
      break;
    case 'qa': {
      if (!fs.existsSync('docs/factory/spec.md')) {
        console.error('Error: No existe docs/factory/spec.md. Ejecuta primero las fases previas.');
        process.exit(1);
      }
      const { agent, notes } = parsePhaseFlags(rest, getConfiguredPhaseAgent('qa', 'gemini'));
      applyConfiguredPhaseEffort('qa');
      if (agent === 'gemini') {
        invokeGeminiPhase('qa-gemini.md', notes);
      } else {
        const msg = notes
          ? `Lee GEMINI.md, docs/factory/spec.md y docs/factory/plan.md. Ejecuta pruebas funcionales reales y guarda el informe en docs/factory/qa-report.md.\n\nNotas adicionales: ${notes}`
          : 'Lee GEMINI.md, docs/factory/spec.md y docs/factory/plan.md. Ejecuta pruebas funcionales reales y guarda el informe en docs/factory/qa-report.md.';
        invokeClaudePhase(agent, 'qa-gemini.md', msg);
      }
      break;
    }
    case 'audit':
      cmdAudit(rest);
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
