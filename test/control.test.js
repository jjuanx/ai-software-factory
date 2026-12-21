'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { setup, happy } = require('./fixtures/project');

const until = async (what, cond) => {
  for (let i = 0; i < 200; i += 1) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`no llegó a ocurrir: ${what}`);
};
const exitOf = (child) => new Promise((r) => child.on('exit', r));

test('pausa al terminar la tarea en curso y continúa donde estaba', async () => {
  const p = setup((h) => {
    if (h.phase === 'spec') {
      h.spec();
      h.plan(2);
    }
    if (h.phase === 'build') {
      const t = Date.now();
      while (h.n === 1 && !require('fs').existsSync('seguir') && Date.now() - t < 20000);
      h.completeTask();
    }
    return h.phase === 'audit' ? 'APROBADO' : 'Hecho.';
  });
  const child = p.start(['autopilot', 'Issue']);
  const exited = exitOf(child);
  await until('primer build', () => p.phases() === 'spec build');

  assert.equal(p.run(['pause']).code, 0);
  await until('pausa', () => p.live().pauseRequested);
  assert.equal(p.run(['resume']).code, 0);
  await until('pausa cancelada', () => !p.live().pauseRequested);
  assert.equal(p.run(['pause']).code, 0);
  await until('pausa', () => p.live().pauseRequested);
  fs.writeFileSync(`${p.repo}/seguir`, '');

  assert.equal(await exited, 4);
  assert.equal(p.phases(), 'spec build');
  assert.deepEqual([p.live().status, p.live().blocker], ['paused', null]);
  assert.ok(!fs.existsSync(p.file('.factory.lock')) && !fs.existsSync(p.file('.factory-control.json')));

  const r = p.run(['resume']);
  assert.equal(r.code, 0, r.out);
  assert.equal(p.phases(), 'spec build build audit');
});

test('stop corta el agente y, al continuar, no se pierde la corrección a medias', async () => {
  const p = setup((h) => {
    if (h.phase === 'spec') {
      h.spec();
      h.plan(1);
    }
    if (h.phase === 'build') h.completeTask();
    if (h.phase === 'fix' && h.n === 1) return h.hang();
    if (h.phase === 'audit') return h.n === 1 ? 'code.txt:1 falta validar' : 'APROBADO';
  });
  const child = p.start(['autopilot', 'Issue']);
  const exited = exitOf(child);
  await until('corrección', () => p.phases() === 'spec build audit fix');
  assert.equal(p.run(['stop']).code, 0);
  assert.equal(await exited, 130);
  assert.deepEqual([p.live().status, p.live().active, p.live().nodes.build.status], ['stopped', false, 'stopped']);

  const r = p.run(['resume']);
  assert.equal(r.code, 0, r.out);
  assert.equal(p.phases(), 'spec build audit fix fix audit');
  assert.match(p.calls()[4].prompt, /falta validar/);
});

test('pause y stop avisan si no hay nada en marcha', () => {
  const p = setup(happy);
  for (const cmd of ['pause', 'stop']) {
    const r = p.run([cmd]);
    assert.equal(r.code, 1);
    assert.match(r.out, /No hay ninguna ejecución/);
  }
});

test('el audit recibe el resultado de verify', () => {
  const p = setup(happy, { verify: 'echo 7 pruebas bien' });
  assert.equal(p.run(['autopilot', 'Issue']).code, 0);
  assert.match(p.calls().at(-1).prompt, /Resultado de Verify[\s\S]*código 0[\s\S]*7 pruebas bien/);
});
