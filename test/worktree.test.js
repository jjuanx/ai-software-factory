'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, happy } = require('./fixtures/project');

test('worktree add empieza limpio y admite un autopilot; --with-plan hereda la spec y el plan', () => {
  const p = setup(happy);
  p.seed('# Spec\n\nIssue anterior, con texto suficiente para contar como spec lista.\n', '- [x] Tarea 1: a\n- [ ] Tarea 2: b\n');
  const wt = (name) => path.join(path.dirname(p.repo), '.factory-worktrees', path.basename(p.repo), name);
  const doc = (name, f) => path.join(wt(name), 'docs', 'factory', f);

  assert.equal(p.run(['worktree', 'add', 'limpia', '--base', 'main']).code, 0);
  assert.equal(fs.existsSync(doc('limpia', 'spec.md')), false);
  assert.equal(fs.existsSync(doc('limpia', 'plan.md')), false);

  assert.equal(p.run(['worktree', 'add', 'hereda', '--with-plan']).code, 0);
  assert.equal(fs.existsSync(doc('hereda', 'plan.md')), true);

  // La copia no tiene docs/factory: el autopilot debe poder arrancar igualmente
  const r = p.run(['autopilot', 'issue nueva'], {}, wt('limpia'));
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.existsSync(doc('limpia', 'plan.md')), true);
  assert.match(fs.readFileSync(p.file('plan.md'), 'utf8'), /Tarea 2: b/);
});
