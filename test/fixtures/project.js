'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', '..', 'bin', 'factory-cli.js');
const FAKE = path.join(__dirname, 'fake-agent.js');
const IS_WIN = process.platform === 'win32';

// Proyecto y HOME temporales, con un PATH que no contiene los agentes de verdad.
function setup(scenario, { agent = 'opus', verify = 'node check.js' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-cli-'));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo');
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(home, '.ai-factory'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'docs', 'factory'), { recursive: true });
  const phases = ['discover', 'spec', 'plan', 'test-gen', 'build', 'qa', 'audit'];
  fs.writeFileSync(
    path.join(home, '.ai-factory', 'config.json'),
    JSON.stringify({ phaseAgents: Object.fromEntries(phases.map((p) => [p, agent])) })
  );
  for (const name of ['claude', 'agy']) {
    fs.writeFileSync(path.join(bin, `${name}-fake.js`), `process.argv.splice(2, 0, '${name}');\nrequire(${JSON.stringify(FAKE)});\n`);
    if (IS_WIN) fs.writeFileSync(path.join(bin, `${name}.cmd`), `@node "%dp0%\\${name}-fake.js" %*\r\n`);
    else fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec node "$(dirname "$0")/${name}-fake.js" "$@"\n`, { mode: 0o755 });
  }
  const scenarioFile = path.join(root, 'scenario.js');
  fs.writeFileSync(scenarioFile, `module.exports = ${scenario.toString()};\n`);

  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  fs.writeFileSync(path.join(repo, 'check.js'), `process.exit(require('fs').existsSync('broken') ? 1 : 0);\n`);
  git('init', '-b', 'main');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-m', 'base');
  if (verify) fs.writeFileSync(path.join(repo, 'docs', 'factory', 'verify.json'), JSON.stringify({ commands: [verify] }));

  const lookup = IS_WIN ? 'where.exe' : 'which';
  const gitDir = path.dirname(spawnSync(lookup, ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]);
  const system = IS_WIN ? [path.join(process.env.SystemRoot, 'System32')] : ['/usr/bin', '/bin'];
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(path|FACTORY_.*)$/i.test(k)) env[k] = v;
  Object.assign(env, {
    PATH: [bin, path.dirname(process.execPath), gitDir, ...system].join(path.delimiter),
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, 'appdata'),
    LOCALAPPDATA: path.join(home, 'localappdata'),
    FAKE_LOG: path.join(root, 'calls.jsonl'),
    FAKE_SCENARIO: scenarioFile,
  });

  const file = (f) => path.join(repo, 'docs', 'factory', f);
  const p = {
    repo,
    git,
    file,
    run: (args, extraEnv = {}, cwd = repo) => {
      const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 90000 });
      return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
    },
    start: (args) => spawn(process.execPath, [CLI, ...args], { cwd: repo, env, stdio: 'ignore' }),
    calls: () => (fs.existsSync(env.FAKE_LOG) ? fs.readFileSync(env.FAKE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
    phases: () => p.calls().map((c) => c.phase).join(' '),
    live: () => JSON.parse(fs.readFileSync(file('.factory-live.json'), 'utf8')),
    runs: () => fs.readFileSync(path.join(home, '.ai-factory', 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    seed: (spec, plan) => {
      fs.writeFileSync(file('spec.md'), spec);
      fs.writeFileSync(file('plan.md'), plan);
    },
  };
  return p;
}

const happy = (h) => {
  if (h.phase === 'spec') {
    h.spec();
    h.plan(3);
  }
  if (h.phase === 'build') h.completeTask();
  return h.phase === 'audit' ? 'APROBADO' : 'Hecho.';
};

module.exports = { setup, happy, IS_WIN };
