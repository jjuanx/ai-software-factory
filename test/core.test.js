'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../bin/factory-core');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'factory-core-'));
const node = (code) => ({ cmd: process.execPath, args: ['-e', code] });

test('una tarea completada no es un bloqueo aunque queden más', () => {
  const before = core.parsePlan('- [x] a\n- [ ] b\n- [ ] c');
  const after = core.parsePlan('- [x] a\n- [x] b\n- [ ] c');
  assert.equal(core.planBlocker(before, after, false), null);
  assert.equal(core.planBlocker(before, before, false).kind, 'no-progress');
  assert.equal(core.planBlocker(before, after, true).kind, 'incomplete');
});

test('las pistas sueltas no bloquean una fase que avanzó', () => {
  const text = 'Tenía un Permission denied y lo arreglé.';
  assert.equal(core.findTextBlocker(text, false), null);
  assert.ok(core.findTextBlocker(text, true));
  assert.ok(core.findTextBlocker('**BLOQUEADO** — falta Docker', false));
  assert.ok(core.findTextBlocker('⚠️ BLOQUEADO: falta Docker', false));
  assert.equal(core.findTextBlocker('El usuario bloqueado: ahora recibe un 403', false), null);
});

test('el audit solo se aprueba con un APROBADO inequívoco', () => {
  for (const ok of ['APROBADO', '**APROBADO**', 'APROBADO.\n']) assert.equal(core.isAuditApproved(ok), true, ok);
  for (const ko of ['', 'NO APROBADO', 'No puede quedar APROBADO', 'src/a.js:12 falta validar\nAPROBADO']) {
    assert.equal(core.isAuditApproved(ko), false, ko);
  }
});

test('verify ejecuta build y tests, y respeta verify.json', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'b', test: 't' } }));
  assert.deepEqual(core.detectVerifySteps(dir).map((s) => s.label), ['npm run build', 'npm test']);
  fs.mkdirSync(path.join(dir, 'docs', 'factory'), { recursive: true });
  const custom = path.join(dir, 'docs', 'factory', 'verify.json');
  fs.writeFileSync(custom, '{"commands":["make check"]}');
  assert.deepEqual(core.detectVerifySteps(dir).map((s) => s.label), ['make check']);
  fs.writeFileSync(custom, '{');
  assert.throws(() => core.detectVerifySteps(dir), /verify\.json/);
});

test('el bloqueo rechaza a un segundo proceso y se recupera de uno muerto', () => {
  const file = path.join(tmp(), 'lock');
  assert.equal(core.acquireLock(file, { pid: process.pid, runId: 'a' }).ok, true);
  const second = core.acquireLock(file, { pid: process.pid, runId: 'b' });
  assert.equal(second.ok, false);
  assert.equal(second.owner.runId, 'a');
  core.releaseLock(file, 'b');
  assert.ok(fs.existsSync(file), 'solo lo libera su dueño');
  core.releaseLock(file, 'a');
  assert.ok(!fs.existsSync(file));

  fs.writeFileSync(file, JSON.stringify({ pid: 2 ** 30, runId: 'muerto' }));
  assert.equal(core.acquireLock(file, { pid: process.pid, runId: 'c' }).ok, true);

  const old = new Date(Date.now() - 10 * 60000);
  fs.utimesSync(file, old, old);
  assert.equal(core.acquireLock(file, { pid: process.pid, runId: 'd' }).ok, true, 'PID reutilizado, sin latido');
});

test('un proceso callado se corta por inactividad y uno activo no', async () => {
  const silent = await core.runProcess(node('setInterval(()=>{},1000)'), { idleMs: 500, exitGraceMs: 500 });
  assert.equal(silent.timedOut, 'idle');
  assert.equal(silent.code, core.EXIT_TIMEOUT);

  const chatty = await core.runProcess(node('let i=0;const t=setInterval(()=>{console.log(i);if(++i>12)clearInterval(t)},150)'), { idleMs: 1200 });
  assert.deepEqual([chatty.timedOut, chatty.code], [null, 0]);
});

test('no espera a un proceso en segundo plano que retiene la salida', async () => {
  const code = `require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},15000)'],{stdio:'inherit',detached:true}).unref();console.log('fin')`;
  const t0 = Date.now();
  const res = await core.runProcess(node(code), { exitGraceMs: 300 });
  assert.equal(res.code, 0);
  assert.ok(Date.now() - t0 < 10000);
});

test('un agente que ya respondió pero no cierra se da por terminado', async () => {
  const res = await core.runProcess(node(`console.log('listo');setInterval(()=>{},1000)`), {
    doneGraceMs: 300,
    onStdout: (_t, done) => done(),
  });
  assert.deepEqual([res.code, res.timedOut], [0, null]);
});
