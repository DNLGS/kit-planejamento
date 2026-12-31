import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tratar } from '../adaptadores/antigravity/hook.mjs';
import { lerEstado } from '../nucleo/estado.mjs';
import { projeto } from './apoio.mjs';

const usar = (t, op) => {
  const p = projeto(op);
  t.after(p.fim);
  return p;
};

const post = (p, result, extra = {}) => tratar({
  hookEventName: 'PostToolUse',
  conversationId: 'sessao-t013',
  workspacePaths: [p.raiz],
  toolCall: { id: 'c1', name: 'run_command', args: { CommandLine: 'npm test' } },
  stepIdx: 1,
  result,
  error: '',
  ...extra,
});

const temProva = (p) => Object.keys(lerEstado(p.raiz).provas).length > 0;

test('PostToolUse run_command: result "Command exited with code 0" com o comando de teste grava prova', (t) => {
  const p = usar(t);
  post(p, 'Command exited with code 0.\n\nCommand output:\nok');
  assert.equal(temProva(p), true);
});

test('PostToolUse run_command: código 1 com error vazio não grava prova', (t) => {
  const p = usar(t);
  post(p, 'Command exited with code 1.\n\nCommand output:\nfalhou');
  assert.equal(temProva(p), false);
});

test('PostToolUse run_command: código 1 cuja saída contém "exited with code 0" não grava prova', (t) => {
  const p = usar(t);
  post(p, 'Command exited with code 1.\n\nCommand output:\nfilho exited with code 0');
  assert.equal(temProva(p), false);
});

test('PostToolUse run_command: result vazio não grava prova', (t) => {
  const p = usar(t);
  post(p, '');
  assert.equal(temProva(p), false);
});

test('PostToolUse run_command: result só texto sem código não grava prova', (t) => {
  const p = usar(t);
  post(p, 'tudo certo, passou');
  assert.equal(temProva(p), false);
});

test('PostToolUse run_command: "exited with code 0" fora do começo do texto não grava prova', (t) => {
  const p = usar(t);
  post(p, 'saída antes\nCommand exited with code 0.');
  assert.equal(temProva(p), false);
});

test('PostToolUse: documento de 410 linhas devolve overwriteResult com result original + aviso, sem injectSteps', (t) => {
  const p = usar(t);
  const doc = path.join(p.raiz, 'docs', 'grande.md');
  fs.writeFileSync(doc, `${Array.from({ length: 410 }, (_, i) => `linha ${i}`).join('\n')}\n`);
  const original = 'Edited file ok';
  const r = post(p, original, { toolCall: { id: 'c2', name: 'edit_file', args: { Path: doc } } });
  assert.equal(r.injectSteps, undefined);
  assert.equal(r.overwriteResult.startsWith(`${original}\n\n[kit] `), true);
  assert.match(r.overwriteResult, /410 linhas/);
});

test('PostToolUse: sem aviso devolve {}', (t) => {
  const p = usar(t);
  assert.deepEqual(post(p, 'ok', { toolCall: { id: 'c3', name: 'read_file', args: { Path: 'x' } } }), {});
});

test('hooksAntigravity: matcher do PostToolUse gerado contém run_command', async () => {
  const { globais } = await import('../adaptadores/gerar.mjs');
  const hooks = JSON.parse(globais('antigravity')['hooks.json'])['kit-agentes'];
  assert.match(hooks.PostToolUse[0].matcher, /\brun_command\b/);
});

test('PreToolUse: subagente chamando call_mcp_tool é negado; orquestrador passa', (t) => {
  const p = usar(t);
  const base = { cwd: p.raiz, workspacePaths: [p.raiz], hookEventName: 'PreToolUse', toolCall: { name: 'call_mcp_tool', args: {} } };
  const d = tratar({ ...base, conversationId: 'orq', toolCall: { name: 'invoke_subagent', args: { TypeName: 'programador', Role: 'Code Implementer', Prompt: 'TASK: T-012' } } });
  const marcado = d.overwrite?.Prompt || '';
  const sub = tratar({ ...base, conversationId: 'sub-1', lastUserInput: marcado });
  assert.equal(sub.decision, 'deny');
  assert.deepEqual(tratar({ ...base, conversationId: 'orq' }), {});
});
