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
const FACTORY_HOME = process.env.FACTORY_HOME || path.join(HOME_DIR, '.ai-factory');
const FACTORY_BIN = path.join(FACTORY_HOME, 'bin', 'factory');
const FACTORY_CLI_JS = path.join(FACTORY_HOME, 'bin', 'factory-cli.js');
const PROMPTS_DIR = path.join(FACTORY_HOME, 'prompts');
const WORKSPACES_FILE = path.join(FACTORY_HOME, 'workspaces.json');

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

const activeRuns = new Map();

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

function inspectWorkspace(dirPath, recentMap) {
  const initialized = fs.existsSync(path.join(dirPath, 'docs', 'factory'));
  const isGit = fs.existsSync(path.join(dirPath, '.git'));
  const recentEntry = recentMap.get(dirPath);
  return {
    path: dirPath,
    name: path.basename(dirPath) || dirPath,
    initialized,
    isGit,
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

  const candidateRoots = [
    path.join(HOME_DIR, 'Projects'),
    path.join(HOME_DIR, 'Proyectos'),
    path.join(HOME_DIR, 'source', 'repos'),
    path.join(HOME_DIR, 'Desktop'),
    path.join(HOME_DIR, 'Documents'),
  ];

  const availableBasePaths = [HOME_DIR];
  for (const root of candidateRoots) {
    try {
      if (fs.existsSync(root) && fs.statSync(root).isDirectory()) {
        availableBasePaths.push(root);
        for (const entry of safeReaddir(root)) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
          const full = path.join(root, entry.name);
          try {
            const real = fs.realpathSync(full);
            if (!discovered.has(real)) {
              discovered.set(real, inspectWorkspace(real, recentMap));
            }
          } catch {
            // Skip inaccessible entries
          }
        }
      }
    } catch {
      // Ignore inaccessible candidate roots
    }
  }

  // Also include project-like folders directly under HOME_DIR
  for (const entry of safeReaddir(HOME_DIR)) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (IGNORED_HOME_DIRS.has(entry.name) || entry.name.startsWith('OneDrive')) continue;
    const full = path.join(HOME_DIR, entry.name);
    try {
      const real = fs.realpathSync(full);
      if (!discovered.has(real)) {
        discovered.set(real, inspectWorkspace(real, recentMap));
      }
    } catch {
      // Skip inaccessible entries
    }
  }

  const workspaces = Array.from(discovered.values()).sort((a, b) => {
    if (a.path === state.activeWorkspace) return -1;
    if (b.path === state.activeWorkspace) return 1;
    if (a.recent && !b.recent) return -1;
    if (!a.recent && b.recent) return 1;
    if (a.lastOpened && b.lastOpened) return b.lastOpened.localeCompare(a.lastOpened);
    if (a.initialized !== b.initialized) return a.initialized ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  let activeWorkspace = state.activeWorkspace;
  if (activeWorkspace && !fs.existsSync(activeWorkspace)) {
    activeWorkspace = null;
  }

  return {
    activeWorkspace,
    basePaths: availableBasePaths,
    workspaces,
  };
}

function runFactoryInit(targetDir) {
  const env = buildSanitizedEnv();
  if (IS_WIN || !fs.existsSync(FACTORY_BIN)) {
    execFileSync(process.execPath, [FACTORY_CLI_JS, 'init'], {
      cwd: targetDir,
      env,
      encoding: 'utf8',
    });
    return;
  }
  execFileSync(FACTORY_BIN, ['init'], {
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
    const out = execFileSync('where.exe', [cmd], {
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
    execFileSync('which', [cmd], { env, stdio: 'ignore' });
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
    return execFileSync('git', args, {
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
    const psScript = [
      'Add-Type -AssemblyName System.Windows.Forms;',
      '$f = New-Object System.Windows.Forms.FolderBrowserDialog;',
      '$f.Description = "Selecciona la carpeta del proyecto";',
      '$f.ShowNewFolderButton = $true;',
      '$top = New-Object System.Windows.Forms.Form;',
      '$top.TopMost = $true;',
      'if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }',
    ].join(' ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psScript],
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
      execFileSync('git', ['init'], { cwd: realTarget, env, encoding: 'utf8' });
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
  if (input.file_path) return `(${input.file_path})`;
  if (input.path) return `(${input.path})`;
  if (input.command) return `(${String(input.command).slice(0, 80)})`;
  if (input.pattern) return `(${input.pattern})`;
  return '';
}

function handleClaudeStreamLine(line, state, res) {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const obj = JSON.parse(trimmed);
    if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
      for (const block of obj.message.content) {
        if (block.type === 'text' && block.text) {
          state.emittedAssistantText = true;
          sendSse(res, 'chunk', { stream: 'assistant', text: block.text });
        } else if (block.type === 'tool_use') {
          const detail = summarizeToolInput(block.input);
          sendSse(res, 'chunk', {
            stream: 'log',
            text: `[Tool] ${block.name} ${detail}\n`,
          });
        }
      }
      return;
    }
    if (obj.type === 'content_block_delta' && obj.delta && obj.delta.type === 'text_delta' && obj.delta.text) {
      state.emittedAssistantText = true;
      sendSse(res, 'chunk', { stream: 'assistant', text: obj.delta.text });
      return;
    }
    if (obj.type === 'result') {
      if (!state.emittedAssistantText && obj.result) {
        state.emittedAssistantText = true;
        sendSse(res, 'chunk', { stream: 'assistant', text: String(obj.result) });
      }
      if (obj.duration_ms) {
        sendSse(res, 'chunk', {
          stream: 'log',
          text: `\n[Claude finalizado en ${(obj.duration_ms / 1000).toFixed(1)}s]\n`,
        });
      }
      return;
    }
    if (obj.type === 'system' && obj.subtype) {
      sendSse(res, 'chunk', { stream: 'log', text: `[System] ${obj.subtype}\n` });
    }
  } catch {
    sendSse(res, 'chunk', { stream: 'log', text: `${line}\n` });
  }
}

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'max']);

function normalizeEffortParam(raw) {
  const val = String(raw || '').trim().toLowerCase();
  return VALID_EFFORTS.has(val) ? val : '';
}

function buildGeminiPhaseCommand(promptFileName, userText, attachPaths, env, effort) {
  const basePrompt = readOptionalFile(path.join(PROMPTS_DIR, promptFileName));
  if (!basePrompt) {
    throw new Error(`No se encontró ~/.ai-factory/prompts/${promptFileName}`);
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
    const args = ['--mode', 'accept-edits'];
    if (effort) {
      args.push('--effort', effort);
    }
    if (Buffer.byteLength(fullPrompt, 'utf8') > 150000) {
      args.push('-p');
      return { cmd: 'agy', args, stdinPayload: fullPrompt };
    }
    args.push('-p', fullPrompt);
    return { cmd: 'agy', args, stdinPayload: null };
  }
  if (commandExists('gemini', env)) {
    const depthPrefix = effort ? `Nivel de esfuerzo solicitado: ${effort}.\n\n` : '';
    return { cmd: 'gemini', args: ['-p', `${depthPrefix}${fullPrompt}`], stdinPayload: null };
  }
  throw new Error('No se encontró agy ni gemini en el PATH.');
}

function buildClaudePhaseCommand(model, promptFileName, userPrompt, env, effort) {
  if (!commandExists('claude', env)) {
    throw new Error('No se encontró el CLI claude en el PATH.');
  }
  const sysPrompt = readOptionalFile(path.join(PROMPTS_DIR, promptFileName));
  if (!sysPrompt) {
    throw new Error(`No se encontró ~/.ai-factory/prompts/${promptFileName}`);
  }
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
  if (effort) {
    args.push('--effort', effort);
  }
  args.push('--append-system-prompt', sysPrompt, userPrompt);
  return { cmd: 'claude', args, stdinPayload: null, isClaudeStream: true };
}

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

  const effort = normalizeEffortParam(rawEffort);
  const validAgents = new Set(['gemini', 'sonnet', 'opus']);
  let resolvedAgent = 'gemini';
  if (mode === 'build') {
    resolvedAgent = validAgents.has(rawAgent) ? rawAgent : 'sonnet';
  } else if (mode === 'build-pro') {
    resolvedAgent = validAgents.has(rawAgent) ? rawAgent : 'opus';
  } else if (mode === 'plan' || mode === 'qa') {
    resolvedAgent = validAgents.has(rawAgent) ? rawAgent : 'gemini';
  }

  const env = buildSanitizedEnv();
  const attachPaths = Array.isArray(attachments)
    ? attachments
        .map((a) => (typeof a === 'string' ? a : a && a.relativePath))
        .filter(Boolean)
    : [];

  let cmd = '';
  let args = [];
  let stdinPayload = null;
  let isClaudeStream = false;

  const specPath = path.join(workspaceDir, 'docs', 'factory', 'spec.md');
  const specExists = Boolean(readOptionalFile(specPath).trim());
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
      ({ cmd, args, stdinPayload } = buildGeminiPhaseCommand('discover-gemini.md', prompt, attachPaths, env, effort));
    } else if (mode === 'spec') {
      const intentExists = Boolean(readOptionalFile(path.join(workspaceDir, 'docs', 'factory', 'intent.md')).trim());
      if (!String(prompt).trim() && !intentExists) {
        return res.status(400).json({ error: 'Escribe una descripción o ejecuta Discover antes de generar la spec.' });
      }
      ({ cmd, args, stdinPayload } = buildGeminiPhaseCommand('triage-gemini.md', prompt, attachPaths, env, effort));
    } else if (mode === 'plan') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero la fase Spec.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload } = buildGeminiPhaseCommand('plan-atomic.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Lee docs/factory/spec.md y genera docs/factory/plan.md en tareas atómicas numeradas.${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, isClaudeStream } = buildClaudePhaseCommand(resolvedAgent, 'plan-atomic.md', userPrompt, env, effort));
      }
    } else if (mode === 'test-gen') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero la fase Spec.' });
      }
      ({ cmd, args, stdinPayload } = buildGeminiPhaseCommand('testgen-gemini.md', prompt, attachPaths, env, effort));
    } else if (mode === 'qa') {
      if (!specExists) {
        return res.status(400).json({ error: 'docs/factory/spec.md está vacío o no existe. Ejecuta primero las fases previas.' });
      }
      if (resolvedAgent === 'gemini') {
        ({ cmd, args, stdinPayload } = buildGeminiPhaseCommand('qa-gemini.md', prompt, attachPaths, env, effort));
      } else {
        const userPrompt = `Lee GEMINI.md, docs/factory/spec.md y docs/factory/plan.md. Ejecuta pruebas funcionales reales y guarda el informe en docs/factory/qa-report.md.${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, isClaudeStream } = buildClaudePhaseCommand(resolvedAgent, 'qa-gemini.md', userPrompt, env, effort));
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
        ({ cmd, args, stdinPayload } = buildGeminiPhaseCommand('build-claude.md', geminiUserText, attachPaths, env, effort));
      } else {
        const userPrompt = `${taskDirective}${attachNote}${extraNote}`;
        ({ cmd, args, stdinPayload, isClaudeStream } = buildClaudePhaseCommand(resolvedAgent, 'build-claude.md', userPrompt, env, effort));
      }
    } else if (mode === 'audit') {
      if (IS_WIN || !fs.existsSync(FACTORY_BIN)) {
        cmd = process.execPath;
        args = effort ? [FACTORY_CLI_JS, '--effort', effort, 'audit'] : [FACTORY_CLI_JS, 'audit'];
      } else {
        cmd = FACTORY_BIN;
        args = effort ? ['--effort', effort, 'audit'] : ['audit'];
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

  activeRuns.set(runId, child);
  sendSse(res, 'start', {
    runId,
    mode,
    agent: resolvedAgent,
    effort: effort || 'medium',
    command: `${path.basename(cmd)} (${mode} · ${resolvedAgent})`,
  });

  if (stdinPayload !== null) {
    child.stdin.write(stdinPayload);
  }
  child.stdin.end();

  const streamState = { emittedAssistantText: false, lineBuffer: '' };

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    if (isClaudeStream) {
      streamState.lineBuffer += text;
      const lines = streamState.lineBuffer.split('\n');
      streamState.lineBuffer = lines.pop() || '';
      for (const line of lines) {
        handleClaudeStreamLine(line, streamState, res);
      }
    } else {
      sendSse(res, 'chunk', { stream: 'assistant', text });
    }
  });

  child.stderr.on('data', (chunk) => {
    sendSse(res, 'chunk', { stream: 'stderr', text: chunk.toString('utf8') });
  });

  child.on('error', (err) => {
    activeRuns.delete(runId);
    sendSse(res, 'error', { message: err.message });
    if (!res.writableEnded) res.end();
  });

  child.on('close', (code, signal) => {
    activeRuns.delete(runId);
    if (isClaudeStream && streamState.lineBuffer.trim()) {
      handleClaudeStreamLine(streamState.lineBuffer, streamState, res);
    }
    sendSse(res, 'done', { code, signal });
    if (!res.writableEnded) res.end();
  });

  req.on('close', () => {
    if (activeRuns.has(runId)) {
      const running = activeRuns.get(runId);
      activeRuns.delete(runId);
      terminateChildProcess(running);
    }
  });
});

app.post('/api/run/stop', (req, res) => {
  const runId = req.body && req.body.runId;
  if (!runId || !activeRuns.has(runId)) {
    return res.json({ stopped: false });
  }
  const child = activeRuns.get(runId);
  activeRuns.delete(runId);
  try {
    terminateChildProcess(child);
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
