'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, happy } = require('./fixtures/project');

for (const agent of ['opus', 'gemini']) {
  test(`autopilot lleva una issue hasta el audit, tarea a tarea (${agent})`, () => {
    const p = setup(happy, { agent });
    const r = p.run(['autopilot', 'Añadir filtro']);
    assert.equal(r.code, 0, r.out);
    assert.equal(p.phases(), 'spec build build build audit');
    const live = p.live();
    assert.deepEqual([live.active, live.status, live.blocker], [false, 'done', null]);
    assert.ok(!fs.existsSync(p.file('.factory.lock')));
    assert.equal(p.git('status', '--porcelain').includes('.factory'), false);
  });
}

test('una issue nueva archiva la spec anterior; repetirla o usar --resume continúa', () => {
  const p = setup(happy);
  p.seed('# Spec antigua\ncontenido', '- [x] Tarea 1: vieja');
  assert.equal(p.run(['autopilot', 'Issue nueva']).code, 0);
  assert.match(p.calls()[0].prompt, /Issue nueva/);
  const [stamp] = fs.readdirSync(p.file('archive'));
  assert.match(fs.readFileSync(path.join(p.file('archive'), stamp, 'spec.md'), 'utf8'), /antigua/);

  p.run(['autopilot', 'Issue nueva']);
  p.run(['autopilot', '--resume', 'Cambia el color']);
  assert.equal(p.phases(), 'spec build build build audit audit fix audit');
  assert.equal(fs.readdirSync(p.file('archive')).length, 1);
});
