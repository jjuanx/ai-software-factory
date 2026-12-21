'use strict';

// Sustituto de `claude` y `agy`: registra la llamada y responde lo que diga el escenario del test.
const fs = require('fs');
const path = require('path');

const engine = process.argv[2];
const args = process.argv.slice(3);
const flag = (name) => args[args.indexOf(name) + 1] || '';
const stdin = engine === 'claude' ? fs.readFileSync(0, 'utf8') : '';
const prompt = engine === 'claude' ? `${flag('--append-system-prompt')}\n${stdin}` : flag('-p');

const phase = /Rol: Auditor/.test(prompt)
  ? 'audit'
  : /Corrección puntual/.test(prompt)
  ? 'fix'
  : /Rol: Arquitecto de Software/.test(prompt)
  ? 'spec'
  : /Rol: Arquitecto de Planificación/.test(prompt)
  ? 'plan'
  : 'build';

const log = process.env.FAKE_LOG;
const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
const n = calls.filter((c) => c.phase === phase).length + 1;
fs.appendFileSync(log, `${JSON.stringify({ phase, engine, prompt })}\n`);

const factory = (f) => path.join('docs', 'factory', f);
const helpers = {
  phase,
  n,
  prompt,
  write: (f, text) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  },
  spec: (extra = '') => helpers.write(factory('spec.md'), `# Spec\n\nDetalle de la spec.\n${extra}`),
  plan: (tasks) => helpers.write(factory('plan.md'), Array.from({ length: tasks }, (_, i) => `- [ ] Tarea ${i + 1}: paso ${i + 1}`).join('\n')),
  completeTask: () => {
    const p = factory('plan.md');
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('- [ ]', '- [x]'));
    fs.appendFileSync('code.txt', 'línea\n');
  },
  hang: () => {
    setInterval(() => {}, 1000);
    return null;
  },
};

const reply = require(process.env.FAKE_SCENARIO)(helpers);
if (reply !== null) {
  const { text = 'Hecho.', exit = 0 } = typeof reply === 'string' ? { text: reply } : reply || {};
  if (engine === 'claude') {
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
    console.log(JSON.stringify({ type: 'result', result: text, is_error: exit !== 0, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } }));
  } else {
    console.log(JSON.stringify({ event: 'result', result: { response: text, num_turns: 1 } }));
  }
  process.exitCode = exit;
}
