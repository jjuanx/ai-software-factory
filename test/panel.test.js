'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// El mod es ESM sin package.json propio: se importa por contenido para no depender de la versión de Node.
const source = fs.readFileSync(path.join(__dirname, '..', 'herdr-mod', 'factory', 'state.js'), 'utf8');
const load = () => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const base = { live: null, specReady: false, planTotal: 0, planPending: 0, hasText: false };
const ids = (r) => r.actions.map((a) => a.id).join(' ');

test('botones principales según el estado', async () => {
  const { mainActions } = await load();
  const at = (o) => ids(mainActions({ ...base, ...o }));
  const auto = (status, extra = {}) => ({ mode: 'autopilot', active: status === 'running', status, ...extra });
  const mid = { specReady: true, planTotal: 3, planPending: 2 };
  const done = { specReady: true, planTotal: 3, planPending: 0 };

  assert.equal(at({}), 'start');
  assert.equal(at({ live: auto('running') }), 'pause stop');
  assert.equal(at({ live: auto('running', { pauseRequested: true }) }), 'unpause stop');
  assert.equal(at({ live: { mode: 'build', active: true } }), 'stop');
  for (const st of ['paused', 'stopped', 'blocked', 'failed']) {
    assert.equal(at({ live: auto(st), ...mid }), 'resume');
    assert.equal(at({ live: auto(st), ...mid, hasText: true }), 'resume start');
  }
  assert.equal(at({ live: auto('blocked'), ...done }), 'resume');
  assert.equal(at({ live: auto('done'), ...done }), 'start');
  assert.equal(at({ live: auto('done'), ...done, hasText: true }), 'start resume');
});

test('pausar o detener no cuenta como fallo; perder el latido sí', async () => {
  const { isLiveFailed, markInterrupted } = await load();
  assert.equal(isLiveFailed({ status: 'paused', exitCode: 4 }), false);
  assert.equal(isLiveFailed({ status: 'stopped', exitCode: 130 }), false);
  assert.equal(isLiveFailed({ status: 'failed', exitCode: 1 }), true);
  const old = { active: true, status: 'running', heartbeatAt: new Date(Date.now() - 60000).toISOString() };
  assert.equal(isLiveFailed(markInterrupted(old, 60000)), true);
  assert.equal(markInterrupted(old, 1000).active, true);
});
