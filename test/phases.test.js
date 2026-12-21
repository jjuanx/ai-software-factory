'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { setup, happy, IS_WIN } = require('./fixtures/project');

test('build de una tarea termina bien aunque queden otras', () => {
  const p = setup(happy);
  p.seed('# Spec\ncontenido', '- [ ] a\n- [ ] b');
  const r = p.run(['build']);
  assert.equal(r.code, 0, r.out);
  assert.equal(p.live().status, 'done');
});

test('un audit con hallazgos no termina en OK', () => {
  const p = setup((h) => (h.phase === 'audit' ? 'code.txt:1 mal' : ''));
  p.seed('# Spec\ncontenido', '- [x] a');
  fs.writeFileSync(path.join(p.repo, 'code.txt'), 'x');
  assert.equal(p.run(['audit']).code, 2);
  assert.match(fs.readFileSync(p.file('audit-report.md'), 'utf8'), /code\.txt:1/);
});

test('un agente colgado se corta, se registra y libera la carpeta', () => {
  const p = setup((h) => h.hang());
  p.seed('# Spec\ncontenido', '- [ ] a');
  const r = p.run(['build'], { FACTORY_IDLE_TIMEOUT_MS: '1500' });
  assert.equal(r.code, 124, r.out);
  assert.match(p.live().blocker.reason, /sin dar señales/);
  assert.equal(p.runs().at(-1).exitCode, 124);
  assert.ok(!fs.existsSync(p.file('.factory.lock')));
});

test('un agente que sale con error queda registrado', () => {
  const p = setup(() => ({ text: 'límite de uso', exit: 1 }));
  p.seed('# Spec\ncontenido', '- [ ] a');
  assert.equal(p.run(['build']).code, 1);
  assert.equal(p.runs().at(-1).exitCode, 1);
  assert.equal(p.live().status, 'failed');
});

test('no permite dos ejecuciones a la vez y se recupera si la primera muere', async () => {
  const p = setup((h) => (h.n === 1 ? h.hang() : h.completeTask()));
  p.seed('# Spec\ncontenido', '- [ ] a');
  const first = p.start(['build']);
  try {
    for (let i = 0; i < 100 && !p.calls().length; i += 1) await new Promise((r) => setTimeout(r, 100));
    const runId = p.live().runId;
    const r = p.run(['build']);
    assert.equal(r.code, 3, r.out);
    assert.equal(p.live().runId, runId, 'la segunda no pisa el estado de la primera');
  } finally {
    const exited = new Promise((r) => first.on('exit', r));
    if (IS_WIN) spawnSync('taskkill', ['/PID', String(first.pid), '/T', '/F'], { stdio: 'ignore' });
    else first.kill('SIGKILL');
    await exited;
  }
  assert.equal(p.run(['build']).code, 0);
});
