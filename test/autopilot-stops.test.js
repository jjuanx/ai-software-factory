'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./fixtures/project');

test('corrige lo que falla en verify y en audit antes de terminar', () => {
  const p = setup((h) => {
    if (h.phase === 'spec') {
      h.spec();
      h.plan(1);
    }
    if (h.phase === 'build') {
      h.completeTask();
      h.write('broken', 'x');
    }
    if (h.phase === 'fix') {
      require('fs').rmSync('broken', { force: true });
      h.write('fixed.txt', String(h.n));
    }
    if (h.phase === 'audit') return h.n === 1 ? 'code.txt:1 falta validar la entrada' : 'APROBADO';
  });
  const r = p.run(['autopilot', 'Issue']);
  assert.equal(r.code, 0, r.out);
  assert.equal(p.phases(), 'spec build fix audit fix audit');
  assert.match(p.calls()[4].prompt, /falta validar la entrada/);
});

test('escala al agotar las rondas de corrección', () => {
  const p = setup((h) => {
    if (h.phase === 'spec') {
      h.spec();
      h.plan(1);
    }
    if (h.phase === 'build') h.completeTask();
    if (h.phase === 'audit') return 'code.txt:1 sigue mal';
  });
  const r = p.run(['autopilot', '--max-rounds', '1', 'Issue']);
  assert.equal(r.code, 2, r.out);
  assert.equal(p.phases(), 'spec build audit fix audit');
  const live = p.live();
  assert.deepEqual([live.status, live.mode, live.blocker.phase], ['blocked', 'autopilot', 'audit']);
});

test('para si la spec tiene preguntas abiertas y sigue con la respuesta', () => {
  const p = setup((h) => {
    if (h.phase === 'spec') {
      h.spec(h.n === 1 ? '\n## Preguntas Críticas Abiertas\n- ¿Euros o dólares?\n' : '');
      h.plan(1);
    }
    if (h.phase === 'build') h.completeTask();
    if (h.phase === 'audit') return 'APROBADO';
  });
  assert.equal(p.run(['autopilot', 'Cobros']).code, 2);
  assert.match(p.live().blocker.detail, /Euros o dólares/);
  const r = p.run(['autopilot', '--resume', 'Euros']);
  assert.equal(r.code, 0, r.out);
  assert.match(p.calls()[1].prompt, /Cobros[\s\S]*Euros/);
  assert.equal(p.phases(), 'spec spec build audit');
});

test('reintenta una tarea atascada una vez y después escala', () => {
  const p = setup((h) => {
    if (h.phase === 'spec') {
      h.spec();
      h.plan(2);
    }
    if (h.phase === 'build' && h.n !== 1) return h.n === 2 ? h.completeTask() : 'No lo consigo';
  });
  const r = p.run(['autopilot', 'Issue']);
  assert.equal(r.code, 2, r.out);
  assert.equal(p.phases(), 'spec build build build build');
  assert.match(p.live().blocker.reason, /Tarea 2/);
});
