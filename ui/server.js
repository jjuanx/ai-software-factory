const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFileSync, execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';
const PORT = Number(process.env.FACTORY_UI_PORT || 4321);
const HOST = '127.0.0.1';
const HOME_DIR = os.homedir();
const FACTORY_HOME = process.env.FACTORY_HOME || path.resolve(__dirname, '..');
const FACTORY_BIN = path.join(FACTORY_HOME, 'bin', 'factory');
const FACTORY_CLI_JS = path.join(FACTORY_HOME, 'bin', 'factory-cli.js');
const PROMPTS_DIR = path.join(FACTORY_HOME, 'prompts');
const WORKSPACES_FILE = path.join(HOME_DIR, '.ai-factory', 'workspaces.json');
const CONFIG_FILE = path.join(HOME_DIR, '.ai-factory', 'config.json');

const IGNORED_HOME_DIRS = new Set([
  'Applications',
  'AppData',
  'Contacts',
  'Favorites',
  'Library',
  'Links',
  'Movies',
  'Music',
  'Pictures',
  'Public',
  'Saved Games',
  'Searches',
  '3D Objects',
  'node_modules',
  'venvs',
  'anaconda_projects',
  'nltk_data',
  'sklearn-env',
  'test-results',
  'go',
  'snap',
  'Postman',
]);

const runs = new Map();
const MAX_STORED_RUNS = 50;

const DEFAULT_PHASE_AGENT = {
  discover: 'gemini',
  spec: 'opus',
  plan: 'gemini',
  'test-gen': 'gemini',
  build: 'gemini',
  'build-pro': 'opus',
  qa: 'gemini',
  audit: 'opus',
};

const DEFAULT_PHASE_EFFORT = {
  discover: 'medium',
  spec: 'high',
  plan: 'medium',
  'test-gen': 'medium',
  build: 'medium',
  qa: 'medium',
  audit: 'high',
};

const FACTORY_PRESETS = {
  'pattern-a': {
    id: 'pattern-a',
    name: 'Patrón A · Ahorro Claude',
    badge: 'Recomendado',
    description: 'Opus diseña la arquitectura (Spec) y audita el diff final (Audit). Gemini 4 Neon ejecuta Plan, Tests, Build y QA.',
    phaseAgents: {
      discover: 'gemini',
      spec: 'opus',
      plan: 'gemini',
      'test-gen': 'gemini',
      build: 'gemini',
      qa: 'gemini',
      audit: 'opus',
    },
    phaseEfforts: {
      discover: 'medium',
      spec: 'high',
      plan: 'medium',
      'test-gen': 'medium',
      build: 'medium',
      qa: 'medium',
      audit: 'high',
    },
  },
  'pattern-b': {
    id: 'pattern-b',
    name: 'Patrón B · Backend / Crítico',
    badge: 'Alta precisión',
    description: 'Gemini explora y redacta el borrador; Opus planifica e implementa el código complejo; Gemini realiza QA y Audit cruzado.',
    phaseAgents: {
      discover: 'gemini',
      spec: 'gemini',
      plan: 'opus',
      'test-gen': 'gemini',
      build: 'opus',
      qa: 'gemini',
      audit: 'gemini',
    },
    phaseEfforts: {
      discover: 'medium',
      spec: 'high',
      plan: 'high',
      'test-gen': 'medium',
      build: 'high',
      qa: 'medium',
      audit: 'high',
    },
  },
  'full-gemini': {
    id: 'full-gemini',
    name: 'Full Gemini · Máximo ahorro',
    badge: '0% cuota Claude',
    description: 'Todas las fases corren en Gemini AI Pro / Neon para reservar por completo tu cuota semanal de Claude.',
    phaseAgents: {
      discover: 'gemini',
      spec: 'gemini',
      plan: 'gemini',
      'test-gen': 'gemini',
      build: 'gemini',
      qa: 'gemini',
      audit: 'gemini',
    },
    phaseEfforts: {
      discover: 'medium',
      spec: 'high',
      plan: 'medium',
      'test-gen': 'medium',
      build: 'medium',
      qa: 'medium',
      audit: 'high',
    },
  },
  'claude-heavy': {
    id: 'claude-heavy',
    name: 'Claude Heavy · Cross-Review Gemini',
    badge: 'Calidad Claude',
    description: 'Opus define Spec, Sonnet implementa Plan/Tests/Build y Gemini hace QA + Audit independiente para evitar sesgo.',
    phaseAgents: {
      discover: 'gemini',
      spec: 'opus',
      plan: 'sonnet',
      'test-gen': 'sonnet',
      build: 'sonnet',
      qa: 'gemini',
      audit: 'gemini',
    },
    phaseEfforts: {
      discover: 'medium',
      spec: 'high',
      plan: 'medium',
      'test-gen': 'medium',
      build: 'medium',
      qa: 'medium',
      audit: 'high',
    },
  },
};

const DEFAULT_AUTOPILOT = {
  enabled: false,
  pauseAfter: ['discover', 'spec'],
  buildAll: true,
};

function loadFactoryConfig() {
  const fallback = {
    preset: 'pattern-a',
    phaseAgents: { ...FACTORY_PRESETS['pattern-a'].phaseAgents },
    phaseEfforts: { ...DEFAULT_PHASE_EFFORT },
    projectRoots: [],
    autopilot: { ...DEFAULT_AUTOPILOT, pauseAfter: [...DEFAULT_AUTOPILOT.pauseAfter] },
  };
  try {
    if (!fs.existsSync(CONFIG_FILE)) return fallback;
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const validAgents = new Set(['gemini', 'sonnet', 'opus']);
    const validEfforts = new Set(['low', 'medium', 'high', 'max']);
    const validPhases = new Set(['discover', 'spec', 'plan', 'test-gen', 'build', 'qa', 'audit']);
    const phaseAgents = { ...fallback.phaseAgents };
    const phaseEfforts = { ...fallback.phaseEfforts };
    if (raw.phaseAgents && typeof raw.phaseAgents === 'object') {
      for (const k of Object.keys(phaseAgents)) {
        if (validAgents.has(raw.phaseAgents[k])) phaseAgents[k] = raw.phaseAgents[k];
      }
    }
    if (raw.phaseEfforts && typeof raw.phaseEfforts === 'object') {
      for (const k of Object.keys(phaseEfforts)) {
        if (validEfforts.has(raw.phaseEfforts[k])) phaseEfforts[k] = raw.phaseEfforts[k];
      }
    }
    const projectRoots = Array.isArray(raw.projectRoots)
      ? raw.projectRoots.map((p) => String(p || '').trim()).filter(Boolean)
      : [];
    const preset = typeof raw.preset === 'string' && (FACTORY_PRESETS[raw.preset] || raw.preset === 'custom')
      ? raw.preset
      : 'custom';
    const autopilot = { ...fallback.autopilot };
    if (raw.autopilot && typeof raw.autopilot === 'object') {
      if (typeof raw.autopilot.enabled === 'boolean') autopilot.enabled = raw.autopilot.enabled;
      if (typeof raw.autopilot.buildAll === 'boolean') autopilot.buildAll = raw.autopilot.buildAll;
      if (Array.isArray(raw.autopilot.pauseAfter)) {
        autopilot.pauseAfter = raw.autopilot.pauseAfter.filter((p) => validPhases.has(p));
      }
    }
    return { preset, phaseAgents, phaseEfforts, projectRoots, autopilot };
  } catch {
    return fallback;
  }
}

function saveFactoryConfig(nextConfig) {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(nextConfig, null, 2), 'utf8');
  return nextConfig;
}

function summarizeRun(run) {
  const rawPreview = (run.assistantText || run.logsText || '').trim();
  const previewTail = rawPreview.length > 320 ? `…${rawPreview.slice(-320)}` : rawPreview;
  return {
    runId: run.runId,
    workspace: run.workspace,
    mode: run.mode,
    agent: run.agent,
    effort: run.effort,
    command: run.command,
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    exitCode: run.exitCode,
    signal: run.signal,
    previewTail,
  };
}

function getActiveRunForWorkspace(workspacePath) {
  for (const run of runs.values()) {
    if (run.workspace === workspacePath && run.status === 'running') {
      return summarizeRun(run);
    }
  }
  return null;
}

function pruneOldRuns() {
  if (runs.size <= MAX_STORED_RUNS) return;
  for (const [id, run] of runs.entries()) {
    if (runs.size <= MAX_STORED_RUNS) break;
    if (run.status !== 'running') {
      runs.delete(id);
    }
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
  const targetPathKey = IS_WIN ? 'Path' : 'PATH';
  env[targetPathKey] = merged.join(path.delimiter);
  if (IS_WIN) {
    env.PATH = env[targetPathKey];
  }
  return env;
}

function expandHome(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') return '';
  const trimmed = inputPath.trim();
  if (trimmed === '~') return HOME_DIR;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(HOME_DIR, trimmed.slice(2));
  }
  return trimmed;
}

function resolveExistingDir(inputPath) {
  const expanded = expandHome(inputPath);
  if (!expanded) {
    throw new Error('Ruta de workspace vacía.');
  }
  const resolved = path.resolve(expanded);
  if (!fs.existsSync(resolved)) {
    throw new Error(`La ruta no existe: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`La ruta no es un directorio: ${resolved}`);
  }
  return fs.realpathSync(resolved);
}

function loadWorkspacesState() {
  try {
    if (!fs.existsSync(WORKSPACES_FILE)) {
      return { activeWorkspace: null, recent: [] };
    }
    const raw = JSON.parse(fs.readFileSync(WORKSPACES_FILE, 'utf8'));
    return {
      activeWorkspace: typeof raw.activeWorkspace === 'string' ? raw.activeWorkspace : null,
      recent: Array.isArray(raw.recent) ? raw.recent : [],
    };
  } catch {
    return { activeWorkspace: null, recent: [] };
  }
}

function saveWorkspacesState(state) {
  fs.mkdirSync(path.dirname(WORKSPACES_FILE), { recursive: true });
  fs.writeFileSync(WORKSPACES_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function recordRecentWorkspace(dirPath) {
  const state = loadWorkspacesState();
  const now = new Date().toISOString();
  const name = path.basename(dirPath) || dirPath;
  const filtered = state.recent.filter((item) => item && item.path !== dirPath);
  filtered.unshift({ path: dirPath, name, lastOpened: now });
  const nextState = {
    activeWorkspace: dirPath,
    recent: filtered.slice(0, 30),
  };
  saveWorkspacesState(nextState);
  return nextState;
}

function normalizeFsKey(p) {
  const resolved = path.resolve(p);
  return IS_WIN ? resolved.toLowerCase() : resolved;
}

function readGitHeadBranch(gitDirPath) {
  try {
    const headFile = path.join(gitDirPath, 'HEAD');
    if (!fs.existsSync(headFile)) return null;
    const raw = fs.readFileSync(headFile, 'utf8').trim();
    if (raw.startsWith('ref:')) {
      return raw.replace(/^ref:\s*/, '').replace(/^refs\/heads\//, '').trim() || null;
    }
    return raw ? raw.slice(0, 7) : null;
  } catch {
    return null;
  }
}

function parseWorktreeGitFile(dirPath) {
  try {
    const gitFile = path.join(dirPath, '.git');
    if (!fs.existsSync(gitFile) || !fs.statSync(gitFile).isFile()) return null;
    const content = fs.readFileSync(gitFile, 'utf8').trim();
    const match = content.match(/^gitdir:\s*(.+)$/im);
    if (!match || !match[1]) return null;
    const resolvedGitDir = path.resolve(dirPath, match[1].trim());
    const wtMatch = resolvedGitDir.match(/^(.*)[/\\]\.git[/\\]worktrees[/\\][^/\\]+$/);
    if (!wtMatch || !wtMatch[1]) {
      return { parentRepoPath: null, gitDir: resolvedGitDir, branch: readGitHeadBranch(resolvedGitDir) };
    }
    const parentCandidate = wtMatch[1];
    const parentRepoPath = fs.existsSync(parentCandidate) ? fs.realpathSync(parentCandidate) : path.resolve(parentCandidate);
    return {
      parentRepoPath,
      gitDir: resolvedGitDir,
      branch: readGitHeadBranch(resolvedGitDir),
    };
  } catch {
    return null;
  }
}

function discoverChildWorktrees(mainRepoPath, recentMap) {
  const wtMetaDir = path.join(mainRepoPath, '.git', 'worktrees');
  if (!fs.existsSync(wtMetaDir)) return [];
  const children = [];
  for (const entry of safeReaddir(wtMetaDir)) {
    if (!entry.isDirectory()) continue;
    const metaFolder = path.join(wtMetaDir, entry.name);
    const gitdirPointerFile = path.join(metaFolder, 'gitdir');
    if (!fs.existsSync(gitdirPointerFile)) continue;
    try {
      const pointerRaw = fs.readFileSync(gitdirPointerFile, 'utf8').trim();
      if (!pointerRaw) continue;
      const dotGitPath = path.resolve(metaFolder, pointerRaw);
      const wtDir = path.dirname(dotGitPath);
      if (!fs.existsSync(wtDir) || !fs.statSync(wtDir).isDirectory()) continue;
      const realWtDir = fs.realpathSync(wtDir);
      const recentEntry = recentMap.get(realWtDir);
      children.push({
        path: realWtDir,
        name: path.basename(realWtDir) || entry.name,
        branch: readGitHeadBranch(metaFolder) || entry.name,
        initialized: fs.existsSync(path.join(realWtDir, 'docs', 'factory')),
        isGit: true,
        isWorktree: true,
        parentRepoPath: mainRepoPath,
        activeRun: getActiveRunForWorkspace(realWtDir),
        recent: Boolean(recentEntry),
        lastOpened: recentEntry ? recentEntry.lastOpened : null,
      });
    } catch {
      // Skip invalid or stale worktree pointers
    }
  }
  return children.sort((a, b) => {
    if (Boolean(a.activeRun) !== Boolean(b.activeRun)) return a.activeRun ? -1 : 1;
    return (a.branch || a.name).localeCompare(b.branch || b.name);
  });
}

function inspectWorkspace(dirPath, recentMap) {
  const initialized = fs.existsSync(path.join(dirPath, 'docs', 'factory'));
  const gitMarker = path.join(dirPath, '.git');
  let isGit = false;
  let isWorktree = false;
  let parentRepoPath = null;
  let branch = null;

  if (fs.existsSync(gitMarker)) {
    isGit = true;
    try {
      const stat = fs.statSync(gitMarker);
      if (stat.isFile()) {
        isWorktree = true;
        const wtInfo = parseWorktreeGitFile(dirPath);
        if (wtInfo) {
          parentRepoPath = wtInfo.parentRepoPath;
          branch = wtInfo.branch;
        }
      } else if (stat.isDirectory()) {
        branch = readGitHeadBranch(gitMarker);
      }
    } catch {
      isWorktree = false;
    }
  }
  const recentEntry = recentMap.get(dirPath);
  const activeRun = getActiveRunForWorkspace(dirPath);
  return {
    path: dirPath,
    name: path.basename(dirPath) || dirPath,
    branch,
    initialized,
    isGit,
    isWorktree,
    parentRepoPath,
    worktrees: [],
    activeRun,
    recent: Boolean(recentEntry),
    lastOpened: recentEntry ? recentEntry.lastOpened : null,
  };
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function scanProjectsInRoot(rootDir, discovered, recentMap, depth = 0, maxDepth = 2) {
  for (const entry of safeReaddir(rootDir)) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (IGNORED_HOME_DIRS.has(entry.name) || entry.name === 'dist' || entry.name === 'build') continue;
    const full = path.join(rootDir, entry.name);
    let real;
    try {
      real = fs.realpathSync(full);
    } catch {
      continue;
    }
    const hasGit = fs.existsSync(path.join(real, '.git'));
    const hasFactory = fs.existsSync(path.join(real, 'docs', 'factory'));
    if (hasGit || hasFactory) {
      if (!discovered.has(real)) {
        discovered.set(real, inspectWorkspace(real, recentMap));
      }
      continue;
    }
    if (depth + 1 < maxDepth) {
      scanProjectsInRoot(real, discovered, recentMap, depth + 1, maxDepth);
    }
  }
}

function discoverWorkspaces() {
  const state = loadWorkspacesState();
  const recentMap = new Map();
  const discovered = new Map();

  for (const item of state.recent) {
    if (!item || typeof item.path !== 'string') continue;
    try {
      const real = resolveExistingDir(item.path);
      recentMap.set(real, item);
      discovered.set(real, inspectWorkspace(real, recentMap));
    } catch {
      // Ignore deleted directories
    }
  }

  const savedConfig = loadFactoryConfig();
  const envRoots = String(process.env.FACTORY_PROJECT_ROOTS || '')
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter(Boolean);

  const candidateRoots = [
    ...savedConfig.projectRoots.map(expandHome).filter(Boolean),
    ...envRoots,
    ...(IS_WIN ? ['C:\\PROYECTOS', 'C:\\Proyectos', 'D:\\PROYECTOS', 'D:\\Proyectos'] : []),
    path.join(HOME_DIR, 'Projects'),
    path.join(HOME_DIR, 'Proyectos'),
    path.join(HOME_DIR, 'source', 'repos'),
    path.join(HOME_DIR, 'Desktop'),
    path.join(HOME_DIR, 'Documents'),
  ];

  const seenRoots = new Set();
  const availableBasePaths = [];
  for (const root of candidateRoots) {
    try {
      if (fs.existsSync(root) && fs.statSync(root).isDirectory()) {
        const realRoot = fs.realpathSync(root);
        const normKey = normalizeFsKey(realRoot);
        if (seenRoots.has(normKey)) continue;
        seenRoots.add(normKey);
        availableBasePaths.push(realRoot);
        scanProjectsInRoot(realRoot, discovered, recentMap, 0, 2);
      }
    } catch {
      // Ignore inaccessible candidate roots
    }
  }
  if (!seenRoots.has(normalizeFsKey(HOME_DIR))) {
    availableBasePaths.push(HOME_DIR);
  }

  // Only include actual Git repositories or Factory-initialized folders directly under HOME_DIR
  for (const entry of safeReaddir(HOME_DIR)) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (IGNORED_HOME_DIRS.has(entry.name) || entry.name.startsWith('OneDrive')) continue;
    const full = path.join(HOME_DIR, entry.name);
    try {
      const real = fs.realpathSync(full);
      const hasGit = fs.existsSync(path.join(real, '.git'));
      const hasFactory = fs.existsSync(path.join(real, 'docs', 'factory'));
      if ((hasGit || hasFactory) && !discovered.has(real)) {
        discovered.set(real, inspectWorkspace(real, recentMap));
      }
    } catch {
      // Skip inaccessible entries
    }
  }

  // Group secondary git worktrees nested inside their parent repository
  const topLevelByKey = new Map();
  const looseWorktrees = [];

  for (const item of discovered.values()) {
    if (item.isWorktree && item.parentRepoPath && fs.existsSync(item.parentRepoPath)) {
      const parentKey = normalizeFsKey(item.parentRepoPath);
      if (!topLevelByKey.has(parentKey)) {
        const parentWs = discovered.get(item.parentRepoPath) || inspectWorkspace(item.parentRepoPath, recentMap);
        topLevelByKey.set(parentKey, parentWs);
      }
      looseWorktrees.push(item);
      continue;
    }
    const key = normalizeFsKey(item.path);
    if (!topLevelByKey.has(key)) {
      topLevelByKey.set(key, item);
    }
  }

  for (const project of topLevelByKey.values()) {
    if (!project.isGit || project.isWorktree) continue;
    const wtMap = new Map();
    for (const child of discoverChildWorktrees(project.path, recentMap)) {
      wtMap.set(normalizeFsKey(child.path), child);
    }
    for (const wt of looseWorktrees) {
      if (wt.parentRepoPath && normalizeFsKey(wt.parentRepoPath) === normalizeFsKey(project.path)) {
        const key = normalizeFsKey(wt.path);
        if (!wtMap.has(key)) {
          wtMap.set(key, wt);
        }
      }
    }
    project.worktrees = Array.from(wtMap.values()).sort((a, b) => {
      if (Boolean(a.activeRun) !== Boolean(b.activeRun)) return a.activeRun ? -1 : 1;
      return (a.branch || a.name).localeCompare(b.branch || b.name);
    });
  }

  let activeWorkspace = state.activeWorkspace;
  if (activeWorkspace && !fs.existsSync(activeWorkspace)) {
    activeWorkspace = null;
  }
  const activeKey = activeWorkspace ? normalizeFsKey(activeWorkspace) : null;

  const projectContainsActive = (proj) => {
    if (!activeKey) return false;
    if (normalizeFsKey(proj.path) === activeKey) return true;
    return Array.isArray(proj.worktrees) && proj.worktrees.some((w) => normalizeFsKey(w.path) === activeKey);
  };

  const projectHasRunning = (proj) =>
    Boolean(proj.activeRun) || (Array.isArray(proj.worktrees) && proj.worktrees.some((w) => Boolean(w.activeRun)));

  const workspaces = Array.from(topLevelByKey.values()).sort((a, b) => {
    if (projectContainsActive(a) !== projectContainsActive(b)) return projectContainsActive(a) ? -1 : 1;
    if (projectHasRunning(a) !== projectHasRunning(b)) return projectHasRunning(a) ? -1 : 1;
    if (a.recent !== b.recent) return a.recent ? -1 : 1;
    if (a.lastOpened && b.lastOpened) return b.lastOpened.localeCompare(a.lastOpened);
    if (a.initialized !== b.initialized) return a.initialized ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    activeWorkspace,
    basePaths: availableBasePaths,
    workspaces,
  };
}

function runFactoryInit(targetDir) {
  const env = buildSanitizedEnv();
  if (IS_WIN || !fs.existsSync(FACTORY_BIN)) {
    execFileSync(process.execPath, [FACTORY_CLI_JS, 'init'], { windowsHide: true,
      cwd: targetDir,
      env,
      encoding: 'utf8',
    });
    return;
  }
  execFileSync(FACTORY_BIN, ['init'], { windowsHide: true,
    cwd: targetDir,
    env,
    encoding: 'utf8',
  });
}

function ensureFactoryInitialized(targetDir) {
  const factoryDir = path.join(targetDir, 'docs', 'factory');
  if (!fs.existsSync(factoryDir)) {
    runFactoryInit(targetDir);
  }
}

function resolveWorkspaceParam(req) {
  const candidate =
    (req.query && req.query.workspace) ||
    (req.body && req.body.workspace) ||
    loadWorkspacesState().activeWorkspace;
  if (!candidate) {
    throw new Error('No hay ningún workspace activo seleccionado.');
  }
  return resolveExistingDir(candidate);
}

function whereWindowsCandidates(cmd, env) {
  try {
    const out = execFileSync('where.exe', [cmd], { windowsHide: true,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return String(out || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((p) => p && fs.existsSync(p));
  } catch {
    return [];
  }
}

function commandExists(cmd, env) {
  if (IS_WIN) {
    return whereWindowsCandidates(cmd, env).length > 0;
  }
  try {
    execFileSync('which', [cmd], { windowsHide: true, env, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function resolveSpawnSpec(cmd, args, env) {
  if (!IS_WIN) {
    return { cmd, args, shell: false };
  }
  if (cmd === process.execPath || /\.(exe|com)$/i.test(cmd)) {
    return { cmd, args, shell: false };
  }

  const candidates = whereWindowsCandidates(cmd, env);
  const exeMatch = candidates.find((c) => /\.(exe|com)$/i.test(c));
  if (exeMatch) {
    return { cmd: exeMatch, args, shell: false };
  }

  const cmdMatch = candidates.find((c) => /\.(cmd|bat)$/i.test(c));
  if (cmdMatch) {
    try {
      const shimText = fs.readFileSync(cmdMatch, 'utf8');
      const m = shimText.match(/["']%(?:~?dp0)%[\\/]([^"']+?\.(?:m|c)?js)["']/i);
      if (m && m[1]) {
        const scriptPath = path.resolve(path.dirname(cmdMatch), m[1]);
        if (fs.existsSync(scriptPath)) {
          return { cmd: process.execPath, args: [scriptPath, ...args], shell: false };
        }
      }
    } catch {
      // Fall back to shell execution below
    }
    return { cmd: cmdMatch, args, shell: true };
  }

  return { cmd, args, shell: true };
}

function terminateChildProcess(child) {
  if (!child) return;
  if (IS_WIN && child.pid) {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      try {
        child.kill();
      } catch {
        // Ignore
      }
    }
    return;
  }
  try {
    child.kill('SIGTERM');
    setTimeout(() => {
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    }, 1500);
  } catch {
    // Ignore
  }
}

function readOptionalFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function runGitCapture(args, cwd, env, allowDiffExit = false) {
  try {
    return execFileSync('git', args, { windowsHide: true,
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    if (allowDiffExit && err && err.status === 1 && typeof err.stdout === 'string') {
      return err.stdout;
    }
    throw err;
  }
}

function getGitBranchInfo(workspaceDir, env) {
  try {
    runGitCapture(['rev-parse', '--is-inside-work-tree'], workspaceDir, env);
  } catch {
    return { workspace: workspaceDir, isGit: false, branch: null, isProtected: false, detached: false };
  }

  let branch = '';
  try {
    branch = runGitCapture(['branch', '--show-current'], workspaceDir, env).trim();
  } catch {
    branch = '';
  }

  if (!branch) {
    try {
      branch = runGitCapture(['symbolic-ref', '--short', '-q', 'HEAD'], workspaceDir, env).trim();
    } catch {
      branch = '';
    }
  }

  if (branch) {
    const isProtected = branch === 'main' || branch === 'master';
    return { workspace: workspaceDir, isGit: true, branch, isProtected, detached: false };
  }

  let sha = '';
  try {
    sha = runGitCapture(['rev-parse', '--short', 'HEAD'], workspaceDir, env).trim();
  } catch {
    sha = '';
  }

  return {
    workspace: workspaceDir,
    isGit: true,
    branch: sha ? `HEAD (${sha})` : 'HEAD',
    isProtected: false,
    detached: true,
  };
}

function collectGitArtifacts(workspaceDir, env) {
  const branchInfo = getGitBranchInfo(workspaceDir, env);
  if (!branchInfo.isGit) {
    return { isGit: false, gitBranch: null, gitProtected: false, gitStatus: '', gitDiff: '' };
  }

  const gitStatus = runGitCapture(['status', '--short'], workspaceDir, env).trim();

  let trackedDiff = '';
  let hasHead = true;
  try {
    runGitCapture(['rev-parse', '--verify', 'HEAD'], workspaceDir, env);
  } catch {
    hasHead = false;
  }

  if (hasHead) {
    trackedDiff = runGitCapture(['diff', 'HEAD'], workspaceDir, env);
  } else {
    const staged = runGitCapture(['diff', '--cached'], workspaceDir, env);
    const unstaged = runGitCapture(['diff'], workspaceDir, env);
    trackedDiff = [staged, unstaged].filter(Boolean).join('\n');
  }

  let untrackedDiff = '';
  const untrackedRaw = runGitCapture(
    ['ls-files', '--others', '--exclude-standard', '-z'],
    workspaceDir,
    env
  );
  if (untrackedRaw) {
    const files = untrackedRaw.split('\0').filter(Boolean);
    for (const relFile of files) {
      try {
        const diff = runGitCapture(
          ['diff', '--no-index', '--', '/dev/null', relFile],
          workspaceDir,
          env,
          true
        );
        if (diff) {
          untrackedDiff += `${diff}\n`;
        }
      } catch {
        // Skip unreadable or binary edge cases
      }
    }
  }

  const gitDiff = [trackedDiff.trimEnd(), untrackedDiff.trimEnd()].filter(Boolean).join('\n\n');
  return {
    isGit: true,
    gitBranch: branchInfo.branch,
    gitProtected: branchInfo.isProtected,
    gitStatus,
    gitDiff,
  };
}

function sanitizeFilename(originalName) {
  const base = path.basename(originalName || 'attachment');
  return base.replace(/[^a-zA-Z0-9._-]/g, '_') || 'attachment';
}

const app = express();
app.use(cors({ origin: [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`] }));
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const uploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    try {
      const workspaceDir = resolveWorkspaceParam(req);
      const attachDir = path.join(workspaceDir, 'docs', 'factory', 'attachments');
      fs.mkdirSync(attachDir, { recursive: true });
      cb(null, attachDir);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    try {
      const workspaceDir = resolveWorkspaceParam(req);
      const attachDir = path.join(workspaceDir, 'docs', 'factory', 'attachments');
      const clean = sanitizeFilename(file.originalname);
      const ext = path.extname(clean);
      const stem = ext ? clean.slice(0, -ext.length) : clean;
      let candidate = clean;
      let counter = 1;
      while (fs.existsSync(path.join(attachDir, candidate))) {
        candidate = `${stem}-${counter}${ext}`;
        counter += 1;
      }
      cb(null, candidate);
    } catch (err) {
      cb(err);
    }
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 50 * 1024 * 1024, files: 20 },
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, port: PORT });
});

app.get('/api/config', (_req, res) => {
  try {
    const config = loadFactoryConfig();
    res.json({
      config,
      presets: Object.values(FACTORY_PRESETS),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/config', (req, res) => {
  try {
    const current = loadFactoryConfig();
    const body = req.body || {};
    const validAgents = new Set(['gemini', 'sonnet', 'opus']);
    const validEfforts = new Set(['low', 'medium', 'high', 'max']);

    let nextPreset = current.preset;
    const nextAgents = { ...current.phaseAgents };
    const nextEfforts = { ...current.phaseEfforts };

    if (typeof body.preset === 'string' && FACTORY_PRESETS[body.preset]) {
      nextPreset = body.preset;
      Object.assign(nextAgents, FACTORY_PRESETS[body.preset].phaseAgents);
      Object.assign(nextEfforts, FACTORY_PRESETS[body.preset].phaseEfforts);
    } else if (body.preset === 'custom') {
      nextPreset = 'custom';
    }

    if (body.phaseAgents && typeof body.phaseAgents === 'object') {
      for (const key of Object.keys(nextAgents)) {
        if (validAgents.has(body.phaseAgents[key])) {
          nextAgents[key] = body.phaseAgents[key];
        }
      }
    }

    if (body.phaseEfforts && typeof body.phaseEfforts === 'object') {
      for (const key of Object.keys(nextEfforts)) {
        if (validEfforts.has(body.phaseEfforts[key])) {
          nextEfforts[key] = body.phaseEfforts[key];
        }
      }
    }

    // Check if the resulting phaseAgents still match a preset
    if (nextPreset !== 'custom' && FACTORY_PRESETS[nextPreset]) {
      const target = FACTORY_PRESETS[nextPreset].phaseAgents;
      const matches = Object.keys(target).every((k) => nextAgents[k] === target[k]);
      if (!matches) nextPreset = 'custom';
    }

    let nextRoots = current.projectRoots;
    if (Array.isArray(body.projectRoots)) {
      const seen = new Set();
      nextRoots = [];
      for (const rawRoot of body.projectRoots) {
        const cleaned = String(rawRoot || '').trim();
        if (!cleaned) continue;
        const expanded = expandHome(cleaned);
        const key = normalizeFsKey(expanded);
        if (seen.has(key)) continue;
        seen.add(key);
        nextRoots.push(expanded);
      }
    }

    const nextAutopilot = {
      ...current.autopilot,
      pauseAfter: Array.isArray(current.autopilot && current.autopilot.pauseAfter)
        ? [...current.autopilot.pauseAfter]
        : [...DEFAULT_AUTOPILOT.pauseAfter],
    };
    if (body.autopilot && typeof body.autopilot === 'object') {
      const validPhases = new Set(['discover', 'spec', 'plan', 'test-gen', 'build', 'qa', 'audit']);
      if (typeof body.autopilot.enabled === 'boolean') nextAutopilot.enabled = body.autopilot.enabled;
      if (typeof body.autopilot.buildAll === 'boolean') nextAutopilot.buildAll = body.autopilot.buildAll;
      if (Array.isArray(body.autopilot.pauseAfter)) {
        nextAutopilot.pauseAfter = [...new Set(body.autopilot.pauseAfter.filter((p) => validPhases.has(p)))];
      }
    }

    const saved = saveFactoryConfig({
      preset: nextPreset,
      phaseAgents: nextAgents,
      phaseEfforts: nextEfforts,
      projectRoots: nextRoots,
      autopilot: nextAutopilot,
    });

    res.json({
      ok: true,
      config: saved,
      presets: Object.values(FACTORY_PRESETS),
      state: discoverWorkspaces(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/system/pick-folder', (_req, res) => {
  const platform = process.platform;
  if (platform === 'darwin') {
    execFile(
      'osascript',
      ['-e', 'POSIX path of (choose folder with prompt "Selecciona una carpeta")'],
      { timeout: 120000 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = `${err.message || ''} ${stderr || ''}`;
          if (msg.includes('User canceled') || msg.includes('-128')) {
            return res.json({ cancelled: true, path: null });
          }
          return res.status(500).json({ error: `No se pudo abrir Finder: ${err.message}` });
        }
        let picked = String(stdout || '').trim();
        if (picked.length > 1 && picked.endsWith('/')) {
          picked = picked.slice(0, -1);
        }
        return res.json({ cancelled: false, path: picked });
      }
    );
    return;
  }

  if (platform === 'win32') {
    const pickerScript = path.join(__dirname, 'pick-folder-win.ps1');
    const preferredInitial = ['C:\\PROYECTOS', 'C:\\Proyectos', path.join(HOME_DIR, 'Projects'), HOME_DIR].find(
      (dir) => fs.existsSync(dir)
    );
    const psArgs = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', pickerScript];
    if (preferredInitial) {
      psArgs.push('-InitialDir', preferredInitial);
    }
    execFile(
      'powershell.exe',
      psArgs,
      { timeout: 120000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          return res.status(500).json({ error: `No se pudo abrir el Explorador de Windows: ${err.message}` });
        }
        const picked = String(stdout || '').trim();
        if (!picked) {
          return res.json({ cancelled: true, path: null });
        }
        return res.json({ cancelled: false, path: picked });
      }
    );
    return;
  }

  if (platform === 'linux') {
    execFile('zenity', ['--file-selection', '--directory', '--title=Selecciona una carpeta'], { timeout: 120000 }, (err, stdout) => {
      if (!err) {
        return res.json({ cancelled: false, path: String(stdout || '').trim() });
      }
      if (err.code === 1) {
        return res.json({ cancelled: true, path: null });
      }
      execFile('kdialog', ['--getexistingdirectory', HOME_DIR], { timeout: 120000 }, (kErr, kStdout) => {
        if (!kErr) {
          return res.json({ cancelled: false, path: String(kStdout || '').trim() });
        }
        if (kErr.code === 1) {
          return res.json({ cancelled: true, path: null });
        }
        return res.status(501).json({ error: 'Selector gráfico no disponible en este sistema Linux. Introduce la ruta manualmente.' });
      });
    });
    return;
  }

  return res.status(501).json({ error: `Selector de carpetas nativo no soportado en ${platform}. Introduce la ruta manualmente.` });
});

app.get('/api/workspaces', (_req, res) => {
  try {
    res.json(discoverWorkspaces());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/workspaces/create', (req, res) => {
  try {
    const { basePath, name, stack } = req.body || {};
    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Debes indicar un nombre para la carpeta del proyecto.' });
    }
    const cleanName = name.trim();
    if (!cleanName || cleanName === '.' || cleanName === '..' || cleanName.includes('/') || cleanName.includes('\\')) {
      return res.status(400).json({ error: 'Nombre de proyecto inválido.' });
    }

    const parentDir = resolveExistingDir(basePath || HOME_DIR);
    const targetDir = path.join(parentDir, cleanName);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const realTarget = fs.realpathSync(targetDir);
    const env = buildSanitizedEnv();

    if (!fs.existsSync(path.join(realTarget, '.git'))) {
      execFileSync('git', ['init'], { windowsHide: true, cwd: realTarget, env, encoding: 'utf8' });
    }

    runFactoryInit(realTarget);

    if (stack && typeof stack === 'string' && stack.trim()) {
      const geminiPath = path.join(realTarget, 'GEMINI.md');
      const existingGemini = readOptionalFile(geminiPath);
      const stackSection = `\n## Stack Inicial Configurado\n- ${stack.trim()}\n`;
      if (!existingGemini.includes('## Stack Inicial Configurado')) {
        fs.writeFileSync(geminiPath, `${existingGemini.trimEnd()}\n${stackSection}`, 'utf8');
      }
    }

    recordRecentWorkspace(realTarget);
    const recentMap = new Map([[realTarget, { lastOpened: new Date().toISOString() }]]);
    res.json({
      workspace: inspectWorkspace(realTarget, recentMap),
      state: discoverWorkspaces(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/workspaces/select', (req, res) => {
  try {
    const targetPath = req.body && req.body.path;
    const realTarget = resolveExistingDir(targetPath);
    ensureFactoryInitialized(realTarget);
    recordRecentWorkspace(realTarget);
    const recentMap = new Map([[realTarget, { lastOpened: new Date().toISOString() }]]);
    res.json({
      workspace: inspectWorkspace(realTarget, recentMap),
      state: discoverWorkspaces(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/upload', upload.array('files', 20), (req, res) => {
  try {
    const files = Array.isArray(req.files) ? req.files : [];
    const attachments = files.map((f) => ({
      name: f.filename,
      originalName: f.originalname,
      relativePath: path.posix.join('docs', 'factory', 'attachments', f.filename),
      size: f.size,
      mimetype: f.mimetype,
    }));
    res.json({ attachments });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/attachments/file', (req, res) => {
  try {
    const workspaceDir = resolveWorkspaceParam(req);
    const rawName = String((req.query && req.query.name) || '').trim();
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName) {
      return res.status(400).json({ error: 'Nombre de archivo adjunto inválido.' });
    }
    const attachDir = path.join(workspaceDir, 'docs', 'factory', 'attachments');
    const fullPath = path.join(attachDir, safeName);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return res.status(404).json({ error: 'Archivo adjunto no encontrado.' });
    }
    return res.sendFile(fullPath);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/git/branch', (req, res) => {
  try {
    const explicitWs = req.query && req.query.workspace;
    const activeWs = loadWorkspacesState().activeWorkspace;
    if (!explicitWs && !activeWs) {
      return res.json({ workspace: null, isGit: false, branch: null, isProtected: false, detached: false });
    }
    const workspaceDir = resolveWorkspaceParam(req);
    const env = buildSanitizedEnv();
    return res.json(getGitBranchInfo(workspaceDir, env));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/git/branch', (req, res) => {
  try {
    const workspaceDir = resolveWorkspaceParam(req);
    const rawBranch = String((req.body && (req.body.branch || req.body.name)) || '').trim();
    if (!rawBranch) {
      return res.status(400).json({ error: 'Debes indicar un nombre para la nueva rama.' });
    }
    if (rawBranch.startsWith('-')) {
      return res.status(400).json({ error: 'Nombre de rama inválido.' });
    }

    const env = buildSanitizedEnv();
    const current = getGitBranchInfo(workspaceDir, env);
    if (!current.isGit) {
      return res.status(400).json({ error: 'El workspace activo no es un repositorio Git.' });
    }

    try {
      runGitCapture(['check-ref-format', '--branch', rawBranch], workspaceDir, env);
    } catch {
      return res.status(400).json({ error: `Nombre de rama Git no válido: "${rawBranch}"` });
    }

    try {
      runGitCapture(['checkout', '-b', rawBranch], workspaceDir, env);
    } catch (gitErr) {
      const stderr = gitErr && gitErr.stderr ? String(gitErr.stderr).trim() : '';
      return res.status(400).json({ error: stderr || gitErr.message || 'No se pudo crear la rama.' });
    }

    return res.json({
      ok: true,
      ...getGitBranchInfo(workspaceDir, env),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

function slugifyWorktreeName(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^feat\//, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function listGitWorktrees(workspaceDir, env) {
  try {
    runGitCapture(['rev-parse', '--is-inside-work-tree'], workspaceDir, env);
  } catch {
    return { isGit: false, worktrees: [] };
  }
  const raw = runGitCapture(['worktree', 'list', '--porcelain'], workspaceDir, env);
  const blocks = raw.trim().split(/\r?\n\r?\n/).filter(Boolean);
  const currentNorm = IS_WIN ? path.resolve(workspaceDir).toLowerCase() : path.resolve(workspaceDir);
  const worktrees = blocks.map((blk, idx) => {
    const entry = {
      path: '',
      head: '',
      branch: null,
      detached: false,
      bare: false,
      isMain: idx === 0,
      isCurrent: false,
    };
    for (const line of blk.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) entry.path = path.resolve(line.slice(9).trim());
      else if (line.startsWith('HEAD ')) entry.head = line.slice(5).trim();
      else if (line.startsWith('branch ')) entry.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
      else if (line === 'detached') entry.detached = true;
      else if (line === 'bare') entry.bare = true;
    }
    const entryNorm = IS_WIN ? entry.path.toLowerCase() : entry.path;
    entry.isCurrent = entryNorm === currentNorm;
    entry.name = path.basename(entry.path) || entry.path;
    entry.activeRun = getActiveRunForWorkspace(entry.path);
    return entry;
  });
  return { isGit: true, worktrees };
}

app.get('/api/git/worktrees', (req, res) => {
  try {
    const workspaceDir = resolveWorkspaceParam(req);
    const env = buildSanitizedEnv();
    return res.json(listGitWorktrees(workspaceDir, env));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/git/worktrees', (req, res) => {
  try {
    const workspaceDir = resolveWorkspaceParam(req);
    const { name = '', baseBranch = '' } = req.body || {};
    const slug = slugifyWorktreeName(name);
    if (!slug) {
      return res.status(400).json({ error: 'Indica un nombre válido para el worktree (ej: pagos-stripe).' });
    }
    const branchName = String(name).trim().includes('/') ? String(name).trim().replace(/\s+/g, '-') : `feat/${slug}`;
    const env = buildSanitizedEnv();

    try {
      runGitCapture(['check-ref-format', '--branch', branchName], workspaceDir, env);
    } catch {
      return res.status(400).json({ error: `Nombre de rama Git no válido: "${branchName}"` });
    }

    const repoTop = path.resolve(runGitCapture(['rev-parse', '--show-toplevel'], workspaceDir, env).trim());
    const mainWorktree = listGitWorktrees(workspaceDir, env).worktrees.find((w) => w.isMain);
    const anchorRepo = mainWorktree ? mainWorktree.path : repoTop;
    const repoName = path.basename(anchorRepo);
    const wtRoot = path.join(path.dirname(anchorRepo), '.factory-worktrees', repoName);
    const wtPath = path.join(wtRoot, slug);
    if (fs.existsSync(wtPath)) {
      return res.status(400).json({ error: `Ya existe un worktree en ${wtPath}` });
    }
    fs.mkdirSync(wtRoot, { recursive: true });

    const gitArgs = ['worktree', 'add', '-b', branchName, wtPath];
    if (String(baseBranch || '').trim()) {
      gitArgs.push(String(baseBranch).trim());
    }
    try {
      runGitCapture(gitArgs, workspaceDir, env);
    } catch (gitErr) {
      const stderr = gitErr && gitErr.stderr ? String(gitErr.stderr).trim() : '';
      return res.status(400).json({ error: stderr || gitErr.message || 'No se pudo crear el worktree.' });
    }

    const realWt = fs.realpathSync(wtPath);
    ensureFactoryInitialized(realWt);

    // Copy current factory docs (intent/spec/plan) into the isolated worktree so Patrón A flows seamlessly
    const srcFactory = path.join(workspaceDir, 'docs', 'factory');
    const dstFactory = path.join(realWt, 'docs', 'factory');
    if (fs.existsSync(srcFactory)) {
      fs.mkdirSync(dstFactory, { recursive: true });
      for (const f of ['intent.md', 'spec.md', 'plan.md']) {
        const srcFile = path.join(srcFactory, f);
        const dstFile = path.join(dstFactory, f);
        if (fs.existsSync(srcFile)) {
          fs.copyFileSync(srcFile, dstFile);
        }
      }
    }

    recordRecentWorkspace(realWt);
    const recentMap = new Map([[realWt, { lastOpened: new Date().toISOString() }]]);
    return res.json({
      ok: true,
      worktree: { path: realWt, branch: branchName, name: path.basename(realWt) },
      workspace: inspectWorkspace(realWt, recentMap),
      worktrees: listGitWorktrees(realWt, env).worktrees,
      state: discoverWorkspaces(),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/git/worktrees/remove', (req, res) => {
  try {
    const workspaceDir = resolveWorkspaceParam(req);
    const { worktreePath = '', force = false } = req.body || {};
    if (!worktreePath) {
      return res.status(400).json({ error: 'Debes indicar la ruta del worktree a eliminar.' });
    }
    const env = buildSanitizedEnv();
    const { isGit, worktrees } = listGitWorktrees(workspaceDir, env);
    if (!isGit) {
      return res.status(400).json({ error: 'El workspace no es un repositorio Git.' });
    }
    const targetNorm = IS_WIN ? path.resolve(worktreePath).toLowerCase() : path.resolve(worktreePath);
    const target = worktrees.find((w) => (IS_WIN ? w.path.toLowerCase() : w.path) === targetNorm);
    if (!target) {
      return res.status(404).json({ error: 'Worktree no encontrado.' });
    }
    if (target.isMain) {
      return res.status(400).json({ error: 'No se puede eliminar el worktree principal del repositorio.' });
    }
    const runningInTarget = getActiveRunForWorkspace(target.path);
    if (runningInTarget && !force) {
      return res.status(409).json({
        error: `Hay un agente ejecutándose en este worktree (${runningInTarget.mode} · ${runningInTarget.agent}). Detén la ejecución antes de eliminarlo.`,
      });
    }
    const mainWt = worktrees.find((w) => w.isMain);
    const execCwd = mainWt ? mainWt.path : workspaceDir;
    const rmArgs = ['worktree', 'remove'];
    if (force) rmArgs.push('--force');
    rmArgs.push(target.path);
    try {
      runGitCapture(rmArgs, execCwd, env);
    } catch (gitErr) {
      const stderr = gitErr && gitErr.stderr ? String(gitErr.stderr).trim() : '';
      return res.status(400).json({ error: stderr || gitErr.message || 'No se pudo eliminar el worktree.' });
    }

    const wsState = loadWorkspacesState();
    wsState.recent = wsState.recent.filter(
      (r) => r && (IS_WIN ? path.resolve(r.path).toLowerCase() : path.resolve(r.path)) !== targetNorm
    );
    if (
      wsState.activeWorkspace &&
      (IS_WIN ? path.resolve(wsState.activeWorkspace).toLowerCase() : path.resolve(wsState.activeWorkspace)) === targetNorm
    ) {
      wsState.activeWorkspace = mainWt ? mainWt.path : null;
    }
    saveWorkspacesState(wsState);

    return res.json({
      ok: true,
      fallbackWorkspace: mainWt ? mainWt.path : null,
      worktrees: listGitWorktrees(execCwd, env).worktrees,
      state: discoverWorkspaces(),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

function computePlanStats(planContent) {
  const lines = String(planContent || '').split('\n');
  let done = 0;
  let pending = 0;
  for (const line of lines) {
    if (/^\s*[-*]\s*\[[xX]\]\s+/.test(line)) done += 1;
    else if (/^\s*[-*]\s*\[\s\]\s+/.test(line)) pending += 1;
  }
  return { done, pending, total: done + pending };
}

const ARTIFACT_FILE_MAP = {
  intent: 'intent.md',
  spec: 'spec.md',
  plan: 'plan.md',
  'qa-report': 'qa-report.md',
};

app.get('/api/artifacts', (req, res) => {
  try {
    const workspaceDir = resolveWorkspaceParam(req);
    const factoryDir = path.join(workspaceDir, 'docs', 'factory');
    const attachDir = path.join(factoryDir, 'attachments');

    const attachments = safeReaddir(attachDir)
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const full = path.join(attachDir, entry.name);
        const stat = fs.statSync(full);
        return {
          name: entry.name,
          relativePath: path.posix.join('docs', 'factory', 'attachments', entry.name),
          size: stat.size,
          mtime: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime));

    const env = buildSanitizedEnv();
    const gitData = collectGitArtifacts(workspaceDir, env);
    const plan = readOptionalFile(path.join(factoryDir, 'plan.md'));

    res.json({
      workspace: workspaceDir,
      initialized: fs.existsSync(factoryDir),
      intent: readOptionalFile(path.join(factoryDir, 'intent.md')),
      spec: readOptionalFile(path.join(factoryDir, 'spec.md')),
      plan,
      planStats: computePlanStats(plan),
      qaReport: readOptionalFile(path.join(factoryDir, 'qa-report.md')),
      attachments,
      ...gitData,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/artifacts/:name', (req, res) => {
  try {
    const fileName = ARTIFACT_FILE_MAP[req.params.name];
    if (!fileName) {
      return res.status(404).json({ error: `Artefacto no editable: ${req.params.name}` });
    }
    const workspaceDir = resolveWorkspaceParam(req);
    const content = req.body && req.body.content;
    if (typeof content !== 'string') {
      return res.status(400).json({ error: 'El campo content debe ser texto.' });
    }
    const factoryDir = path.join(workspaceDir, 'docs', 'factory');
    fs.mkdirSync(factoryDir, { recursive: true });
    fs.writeFileSync(path.join(factoryDir, fileName), content, 'utf8');
    res.json({
      ok: true,
      name: req.params.name,
      planStats: req.params.name === 'plan' ? computePlanStats(content) : undefined,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function sendSse(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function summarizeToolInput(input) {
  if (!input || typeof input !== 'object') return '';
  const target =
    input.file_path ||
    input.path ||
    input.TargetFile ||
    input.AbsolutePath ||
    input.DirectoryPath ||
    input.SearchPath ||
    input.Path;
  if (target) return `(${target})`;
  const cmd = input.command || input.CommandLine;
  if (cmd) return `(${String(cmd).slice(0, 80)})`;
  const pat = input.pattern || input.Query || input.Pattern;
  if (pat) return `(${pat})`;
  return '';
}

function broadcastRunEvent(run, event, data) {
  for (const sub of Array.from(run.subscribers)) {
    if (sub.writableEnded || sub.destroyed) {
      run.subscribers.delete(sub);
      continue;
    }
    try {
      sendSse(sub, event, data);
    } catch {
      run.subscribers.delete(sub);
    }
  }
}

function appendRunChunk(run, stream, text) {
  if (!text) return;
  if (stream === 'assistant') {
    run.assistantText += text;
  } else {
    run.logsText += text;
  }
  broadcastRunEvent(run, 'chunk', { stream, text });
}

function handleClaudeStreamLine(line, state, run) {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const obj = JSON.parse(trimmed);
    if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
      for (const block of obj.message.content) {
        if (block.type === 'text' && block.text) {
          state.emittedAssistantText = true;
          appendRunChunk(run, 'assistant', block.text);
        } else if (block.type === 'tool_use') {
          const detail = summarizeToolInput(block.input);
          appendRunChunk(run, 'log', `[Tool] ${block.name} ${detail}\n`);
        }
      }
      return;
    }
    if (obj.type === 'content_block_delta' && obj.delta && obj.delta.type === 'text_delta' && obj.delta.text) {
      state.emittedAssistantText = true;
      appendRunChunk(run, 'assistant', obj.delta.text);
      return;
    }
    if (obj.type === 'result') {
      if (!state.emittedAssistantText && obj.result) {
        state.emittedAssistantText = true;
        appendRunChunk(run, 'assistant', String(obj.result));
      }
      if (obj.duration_ms) {
        appendRunChunk(run, 'log', `\n[Claude finalizado en ${(obj.duration_ms / 1000).toFixed(1)}s]\n`);
      }
      return;
    }
    if (obj.type === 'system' && obj.subtype) {
      appendRunChunk(run, 'log', `[System] ${obj.subtype}\n`);
    }
  } catch {
    appendRunChunk(run, 'log', `${line}\n`);
  }
}

function handleAgyStreamLine(line, state, run) {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const obj = JSON.parse(trimmed);
    if (obj.event === 'step_update' && obj.step_update) {
      const su = obj.step_update;
      if (su.step_type === 'agent_response' && su.text_delta) {
        state.emittedAssistantText = true;
        appendRunChunk(run, 'assistant', su.text_delta);
        return;
      }
      if (su.step_type === 'tool' && su.state === 'ACTIVE') {
        const toolName = su.tool_name || (su.tool_info && su.tool_info.name) || 'tool';
        const detail = summarizeToolInput(su.tool_info && su.tool_info.parameters);
        appendRunChunk(run, 'log', `[Tool] ${toolName} ${detail}\n`);
        return;
      }
      return;
    }
    if (obj.event === 'result' && obj.result) {
      if (!state.emittedAssistantText && obj.result.response) {
        state.emittedAssistantText = true;
        appendRunChunk(run, 'assistant', String(obj.result.response));
      }
      if (typeof obj.result.duration_seconds === 'number') {
        appendRunChunk(run, 'log', `\n[Gemini finalizado en ${obj.result.duration_seconds.toFixed(1)}s]\n`);
      }
      if (obj.result.status && obj.result.status !== 'SUCCESS' && obj.result.error) {
        appendRunChunk(run, 'log', `\n[Error Gemini] ${obj.result.error}\n`);
      }
      return;
    }
    if (obj.event === 'init' && obj.init) {
      appendRunChunk(run, 'log', `[System] agy (${obj.init.permission_mode || 'active'})\n`);
    }
  } catch {
    appendRunChunk(run, 'log', `${line}\n`);
  }
}

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'max']);

function normalizeEffortParam(raw) {
  const val = String(raw || '').trim().toLowerCase();
  return VALID_EFFORTS.has(val) ? val : '';
}

function buildGeminiPhaseCommand(promptFileName, userText, attachPaths, env, effort, agyMode = 'accept-edits') {
  const basePrompt = readOptionalFile(path.join(PROMPTS_DIR, promptFileName));
  if (!basePrompt) {
    throw new Error(`No se encontró ${path.join(PROMPTS_DIR, promptFileName)}`);
  }
  const attachBlock = attachPaths.length
    ? `\n\n## Archivos Adjuntos en el Workspace\nLee directamente estos archivos adjuntos para contexto adicional:\n${attachPaths
        .map((p) => `- ${p}`)
        .join('\n')}`
    : '';
  const userSection = String(userText || '').trim()
    ? `\n\n---\n\n## Solicitud / Notas del Usuario\n${String(userText).trim()}`
    : '';
  const fullPrompt = `${basePrompt}${userSection}${attachBlock}\n`;

  if (commandExists('agy', env)) {
    const args = ['--dangerously-skip-permissions', '--output-format', 'stream-json'];
    if (agyMode) {
      args.push('--mode', agyMode);
    }
    if (effort) {
      args.push('--effort', effort);
    }
    if (IS_WIN || Buffer.byteLength(fullPrompt, 'utf8') > 150000) {
      args.push('-p');
      return { cmd: 'agy', args, stdinPayload: fullPrompt, streamFormat: 'agy' };
    }
    args.push('-p', fullPrompt);
    return { cmd: 'agy', args, stdinPayload: null, streamFormat: 'agy' };
  }
  if (commandExists('gemini', env)) {
    const depthPrefix = effort ? `Nivel de esfuerzo solicitado: ${effort}.\n\n` : '';
    const payload = `${depthPrefix}${fullPrompt}`;
    if (IS_WIN || Buffer.byteLength(payload, 'utf8') > 30000) {
      return { cmd: 'gemini', args: ['-p'], stdinPayload: payload };
    }
    return { cmd: 'gemini', args: ['-p', payload], stdinPayload: null };
  }
  throw new Error('No se encontró agy ni gemini en el PATH.');
}

function buildClaudePhaseCommand(model, promptFileName, userPrompt, env, effort, options = {}) {
  if (!commandExists('claude', env)) {
    throw new Error('No se encontró el CLI claude en el PATH.');
  }
  const sysPrompt = readOptionalFile(path.join(PROMPTS_DIR, promptFileName));
  if (!sysPrompt) {
    throw new Error(`No se encontró ${path.join(PROMPTS_DIR, promptFileName)}`);
  }
  const readOnly = Boolean(options.readOnly);
  const args = [
    '--model',
    model,
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
  ];
  if (readOnly) {
    args.push('--allowedTools', 'Read,Glob,Grep');
  } else {
    args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Edit,Write,Bash,Glob,Grep');
  }
  if (effort) {
    args.push('--effort', effort);
  }
  args.push('--append-system-prompt', sysPrompt);

  if (IS_WIN || Buffer.byteLength(userPrompt, 'utf8') > 30000) {
    return { cmd: 'claude', args, stdinPayload: userPrompt, streamFormat: 'claude' };
  }
  args.push(userPrompt);
  return { cmd: 'claude', args, stdinPayload: null, streamFormat: 'claude' };
}

app.get('/api/runs', (_req, res) => {
  const list = Array.from(runs.values())
    .map(summarizeRun)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  res.json({ runs: list });
});

app.get('/api/runs/:runId', (req, res) => {
  const run = runs.get(req.params.runId);
  if (!run) {
    return res.status(404).json({ error: 'Ejecución no encontrada.' });
  }
  return res.json({
    ...summarizeRun(run),
    assistantText: run.assistantText,
    logsText: run.logsText,
  });
});

app.get('/api/runs/:runId/stream', (req, res) => {
  const run = runs.get(req.params.runId);
  if (!run) {
    return res.status(404).json({ error: 'Ejecución no encontrada.' });
  }
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sendSse(res, 'snapshot', {
    ...summarizeRun(run),
    assistantText: run.assistantText,
    logsText: run.logsText,
  });

  if (run.status !== 'running') {
    sendSse(res, 'done', { code: run.exitCode, signal: run.signal, status: run.status });
    res.end();
    return;
  }

  run.subscribers.add(res);
  res.on('close', () => {
    run.subscribers.delete(res);
  });
});

app.post('/api/run', (req, res) => {
  let workspaceDir;
  try {
    workspaceDir = resolveWorkspaceParam(req);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const { mode, prompt = '', attachments = [], buildAll = false, effort: rawEffort = '', agent: rawAgent = '' } = req.body || {};
  const validModes = new Set([
    'discover',
    'spec',
    'plan',
    'test-gen',
    'build',
    'build-pro',
    'qa',
    'audit',
  ]);
  if (!validModes.has(mode)) {
    return res.status(400).json({ error: `Modo no válido: ${mode}` });
  }

  const existingActive = getActiveRunForWorkspace(workspaceDir);
  if (existingActive) {
    return res.status(409).json({
      error: `Ya hay una ejecución activa (${existingActive.mode} · ${existingActive.agent}) en este workspace.`,
      activeRun: existingActive,
    });
  }

  const savedConfig = loadFactoryConfig();
  const configEffort =
    savedConfig.phaseEfforts && savedConfig.phaseEfforts[mode] ? savedConfig.phaseEfforts[mode] : '';
  const effort = normalizeEffortParam(rawEffort || configEffort);
  const validAgents = new Set(['gemini', 'sonnet', 'opus']);
  const configAgent =
    savedConfig.phaseAgents && validAgents.has(savedConfig.phaseAgents[mode]) ? savedConfig.phaseAgents[mode] : '';
  const resolvedAgent = validAgents.has(rawAgent)
    ? rawAgent
    : configAgent || DEFAULT_PHASE_AGENT[mode] || 'gemini';

  const env = buildSanitizedEnv();
  const attachPaths = Array.isArray(attachments)
    ? attachments
        .map((a) => (typeof a === 'string' ? a : a && a.relativePath))
        .filter(Boolean)
    : [];

  let cmd = '';
  let args = [];
  let stdinPayload = null;
  let streamFormat = 'raw';

  const specPath = path.join(workspaceDir, 'docs', 'factory', 'spec.md');
  const specText = readOptionalFile(specPath);
  const specExists = Boolean(specText.trim());
  const attachNote = attachPaths.length
    ? `\nArchivos adjuntos relevantes en docs/factory/attachments/: ${attachPaths.join(', ')}.`
    : '';
  const extraNote = String(prompt).trim()
    ? `\nInstrucciones adicionales del usuario: ${String(prompt).trim()}`
    : '';

  try {
    if (mode === 'discover') {
      if (!String(prompt).trim()) {
        return res.status(400).json({ error: 'Describe la idea inicial para ejecutar Discovery.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('discover-gemini.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Explora el repositorio, guarda docs/factory/intent.md y formula 4-6 preguntas técnicas críticas sobre la siguiente idea:\n\n${String(prompt).trim()}${attachNote}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'discover-gemini.md', userPrompt, env, effort));
      }
    } else if (mode === 'spec') {
      const intentExists = Boolean(readOptionalFile(path.join(workspaceDir, 'docs', 'factory', 'intent.md')).trim());
      if (!String(prompt).trim() && !intentExists) {
        return res.status(400).json({ error: 'Escribe una descripción o ejecuta Discover antes de generar la spec.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('triage-gemini.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Analiza el repositorio y docs/factory/intent.md (si existe) para escribir únicamente docs/factory/intent.md y docs/factory/spec.md sin modificar código fuente.${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'triage-gemini.md', userPrompt, env, effort));
      }
    } else if (mode === 'plan') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero la fase Spec.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('plan-atomic.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Lee docs/factory/spec.md y genera docs/factory/plan.md en tareas atómicas numeradas.${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'plan-atomic.md', userPrompt, env, effort));
      }
    } else if (mode === 'test-gen') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero la fase Spec.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('testgen-gemini.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Lee docs/factory/spec.md y docs/factory/plan.md. Genera únicamente los tests TDD en rojo y verifica que el runner los ejecuta sin errores de sintaxis.${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'testgen-gemini.md', userPrompt, env, effort));
      }
    } else if (mode === 'qa') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero las fases previas.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('qa-gemini.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Lee GEMINI.md, docs/factory/spec.md y docs/factory/plan.md. Ejecuta pruebas funcionales reales y guarda el informe en docs/factory/qa-report.md.${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'qa-gemini.md', userPrompt, env, effort));
      }
    } else if (mode === 'build' || mode === 'build-pro') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero la fase Spec.' });
      }
      const taskDirective = buildAll
        ? 'Modo --all: Lee docs/factory/plan.md y docs/factory/spec.md. Implementa secuencialmente todas las tareas pendientes [ ] verificando sus tests y marcando cada una como [x].'
        : 'Lee docs/factory/plan.md y docs/factory/spec.md. Implementa únicamente la primera tarea pendiente [ ], verifica que sus tests pasan y márcala como [x].';
      if (resolvedAgent === 'gemini') {
        const geminiUserText = String(prompt).trim()
          ? `${taskDirective}\n\nInstrucciones adicionales del usuario:\n${String(prompt).trim()}`
          : taskDirective;
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('build-claude.md', geminiUserText, attachPaths, env, effort));
      } else {
        const userPrompt = `${taskDirective}${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'build-claude.md', userPrompt, env, effort));
      }
    } else if (mode === 'audit') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe para auditar.' });
      }
      const gitData = collectGitArtifacts(workspaceDir, env);
      if (!gitData.isGit) {
        return res.status(400).json({ error: 'El workspace activo no es un repositorio Git.' });
      }
      if (!gitData.gitDiff || !gitData.gitDiff.trim()) {
        return res.status(400).json({ error: 'No hay cambios pendientes en git diff para auditar.' });
      }
      const diffPayload = `## docs/factory/spec.md\n\`\`\`markdown\n${specText}\n\`\`\`\n\n---\n\n## Git Diff Completo\n\`\`\`diff\n${gitData.gitDiff}\n\`\`\`${attachNote}${extraNote}\n`;
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload, streamFormat = 'raw' } = buildGeminiPhaseCommand('audit-gemini.md', diffPayload, attachPaths, env, effort, 'plan'));
      } else {
        const userPrompt = `Audita estrictamente el siguiente Git Diff contra docs/factory/spec.md sin modificar ningún archivo:\n\n${diffPayload}`;
        ({ cmd, args, stdinPayload, streamFormat = 'claude' } = buildClaudePhaseCommand(resolvedAgent, 'audit-gemini.md', userPrompt, env, effort, { readOnly: true }));
      }
    }
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const runId = crypto.randomUUID();
  const spawnSpec = resolveSpawnSpec(cmd, args, env);
  const child = spawn(spawnSpec.cmd, spawnSpec.args, {
    cwd: workspaceDir,
    env,
    shell: spawnSpec.shell,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const runRecord = {
    runId,
    workspace: workspaceDir,
    mode,
    agent: resolvedAgent,
    effort: effort || 'medium',
    command: `${path.basename(cmd)} (${mode} · ${resolvedAgent})`,
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    exitCode: null,
    signal: null,
    assistantText: '',
    logsText: `$ ${path.basename(cmd)} (${mode} · ${resolvedAgent})\n`,
    child,
    subscribers: new Set([res]),
  };

  runs.set(runId, runRecord);
  pruneOldRuns();

  sendSse(res, 'start', {
    runId,
    workspace: workspaceDir,
    mode,
    agent: resolvedAgent,
    effort: runRecord.effort,
    command: runRecord.command,
    startedAt: runRecord.startedAt,
  });

  if (stdinPayload !== null) {
    child.stdin.write(stdinPayload);
  }
  child.stdin.end();

  const streamState = { emittedAssistantText: false, lineBuffer: '' };

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    if (streamFormat === 'claude' || streamFormat === 'agy') {
      streamState.lineBuffer += text;
      const lines = streamState.lineBuffer.split('\n');
      streamState.lineBuffer = lines.pop() || '';
      const handler = streamFormat === 'claude' ? handleClaudeStreamLine : handleAgyStreamLine;
      for (const line of lines) {
        handler(line, streamState, runRecord);
      }
    } else {
      appendRunChunk(runRecord, 'assistant', text);
    }
  });

  child.stderr.on('data', (chunk) => {
    appendRunChunk(runRecord, 'stderr', chunk.toString('utf8'));
  });

  child.on('error', (err) => {
    runRecord.status = 'failed';
    runRecord.endedAt = new Date().toISOString();
    runRecord.logsText += `\n[Error] ${err.message}\n`;
    broadcastRunEvent(runRecord, 'error', { message: err.message });
    broadcastRunEvent(runRecord, 'done', { code: 1, signal: null, status: 'failed' });
    for (const sub of Array.from(runRecord.subscribers)) {
      if (!sub.writableEnded) sub.end();
    }
    runRecord.subscribers.clear();
  });

  child.on('close', (code, signal) => {
    if ((streamFormat === 'claude' || streamFormat === 'agy') && streamState.lineBuffer.trim()) {
      const handler = streamFormat === 'claude' ? handleClaudeStreamLine : handleAgyStreamLine;
      handler(streamState.lineBuffer, streamState, runRecord);
    }
    runRecord.exitCode = code;
    runRecord.signal = signal;
    runRecord.endedAt = new Date().toISOString();
    if (runRecord.status === 'running') {
      runRecord.status = code === 0 ? 'completed' : 'failed';
    }
    broadcastRunEvent(runRecord, 'done', { code, signal, status: runRecord.status });
    for (const sub of Array.from(runRecord.subscribers)) {
      if (!sub.writableEnded) sub.end();
    }
    runRecord.subscribers.clear();
  });

  // Closing/refreshing the browser tab or switching workspace ONLY detaches the SSE viewer;
  // use res.on('close') because req.on('close') fires as soon as POST JSON body parsing ends in Node 18+.
  res.on('close', () => {
    runRecord.subscribers.delete(res);
  });
});

app.post('/api/run/stop', (req, res) => {
  const runId = req.body && req.body.runId;
  const run = runId ? runs.get(runId) : null;
  if (!run || run.status !== 'running') {
    return res.json({ stopped: false });
  }
  run.status = 'stopped';
  appendRunChunk(run, 'log', '\n[Proceso detenido manualmente por el usuario]\n');
  try {
    terminateChildProcess(run.child);
    return res.json({ stopped: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.use((err, _req, res, _next) => {
  res.status(400).json({ error: err.message || 'Error en el servidor' });
});

app.listen(PORT, HOST, () => {
  console.log(`AI Software Factory UI escuchando en http://${HOST}:${PORT}`);
});
