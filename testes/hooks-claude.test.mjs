import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const CLI = path.resolve('cli.mjs');
const EVENTOS = ['PreToolUse', 'PostToolUse', 'SubagentStop', 'SessionStart', 'UserPromptSubmit', 'Stop'];

// Casa temporária com acento: nada é lido nem escrito nas pastas reais.
function casa(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit casa ação-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const env = {
    ...process.env,
    KIT_CASA: dir,
    CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
    XDG_CONFIG_HOME: path.join(dir, '.config'),
    ANTIGRAVITY_CONFIG_DIR: path.join(dir, '.gemini', 'config'),
  };
  delete env.CLAUDE_PROJECT_DIR;
  const rodar = (...a) => {
    const r = spawnSync(process.execPath, [CLI, ...a], { cwd: dir, env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  const settings = () => JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'));
  return { dir, env, rodar, settings, arq: path.join(dir, '.claude', 'settings.json') };
}
const casaMatcher = (m, tool) => new RegExp(`^(?:${m})$`).test(tool);

test('instalar: os seis eventos chamam node direto por args, PreToolUse sem matcher', (t) => {
  const c = casa(t);
  c.rodar('instalar');
  const h = c.settings().hooks;
  assert.deepEqual(Object.keys(h).sort(), [...EVENTOS].sort());
  for (const ev of EVENTOS) {
    const e = h[ev][0].hooks[0];
    assert.equal(e.command, 'node');
    assert.equal(fs.existsSync(e.args[0]), true, e.args[0]);
    assert.ok(!e.args[0].includes('\\'));
  }
  assert.equal(h.PreToolUse[0].matcher, undefined);
  const m = h.PostToolUse[0].matcher;
  for (const ok of ['Bash', 'PowerShell', 'Edit', 'Write', 'Agent', 'Task']) assert.equal(casaMatcher(m, ok), true, ok);
  for (const no of ['Read', 'Grep', 'Glob']) assert.equal(casaMatcher(m, no), false, no);
});

test('instalar: entrada antiga em string é trocada sem duplicar e o hook do usuário fica', (t) => {
  const c = casa(t);
  fs.mkdirSync(path.dirname(c.arq), { recursive: true });
  const usuario = { hooks: [{ type: 'command', command: 'rtk hook claude' }], matcher: 'Bash' };
  const antigo = { hooks: [{ type: 'command', command: `node "${c.dir.replaceAll('\\', '/')}/.kit-agentes/adaptadores/claude/hook.mjs"`, timeout: 30 }] };
  const original = { model: 'opus', hooks: { PreToolUse: [usuario, antigo], Stop: [antigo] } };
  fs.writeFileSync(c.arq, JSON.stringify(original));
  c.rodar('instalar');
  const h = c.settings().hooks;
  assert.deepEqual(h.PreToolUse[0], usuario);
  for (const ev of EVENTOS) {
    const doKit = h[ev].flatMap((g) => g.hooks).filter((x) => /\.kit-agentes[\\/]/.test(JSON.stringify(x)));
    assert.equal(doKit.length, 1, ev);
    assert.equal(doKit[0].command, 'node');
  }
  c.rodar('instalar');
  assert.equal(c.settings().hooks.Stop.length, 1);
});

test('hook roda por command + args, sem shell, e nega rm -rf', (t) => {
  const c = casa(t);
  c.rodar('instalar');
  const e = c.settings().hooks.PreToolUse[0].hooks[0];
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'semkit-'));
  t.after(() => fs.rmSync(fora, { recursive: true, force: true }));
  const entrada = { cwd: fora, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf x' } };
  const r = spawnSync(e.command, e.args, { env: c.env, input: JSON.stringify(entrada), encoding: 'utf8', windowsHide: true, shell: false });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
});

test('instalar: limita a saida de comando, mas o valor do usuario vence e fica ao remover', (t) => {
  const c = casa(t);
  c.rodar('instalar');
  assert.equal(c.settings().bashOutputMaxChars, 12000);
  fs.writeFileSync(c.arq, JSON.stringify({ ...c.settings(), bashOutputMaxChars: 50000 }));
  c.rodar('instalar');
  assert.equal(c.settings().bashOutputMaxChars, 50000);
  c.rodar('instalar', '--remover');
  assert.deepEqual(c.settings(), { bashOutputMaxChars: 50000 });
});

test('remover: settings volta ao original', (t) => {
  const c = casa(t);
  fs.mkdirSync(path.dirname(c.arq), { recursive: true });
  const original = { model: 'opus', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }] } };
  fs.writeFileSync(c.arq, JSON.stringify(original));
  c.rodar('instalar');
  c.rodar('instalar', '--remover');
  assert.deepEqual(c.settings(), original);
});
