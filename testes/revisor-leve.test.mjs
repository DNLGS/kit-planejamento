import assert from 'node:assert/strict';
import test from 'node:test';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { conferirModelo } from '../adaptadores/modelos.mjs';
import { preparar } from '../nucleo/despacho.mjs';
import { atualizar } from '../nucleo/estado.mjs';
import { projeto, TASK } from './apoio.mjs';

const LEVE = 'claude-sonnet-5-6#high';
const plano = (...riscos) => `# Plano\n\n## Sprint 1\n\n${riscos.map((r, i) => TASK.replace('T-012', `T-0${12 + i}`).replace('RISCO: fiscal', `RISCO: ${r}`).replaceAll('cfop.', `cfop${i}.`)).join('\n')}`;
const montar = (t, riscos, leve = LEVE) => {
  const p = projeto({
    config: { ias: { claude: { revisar: 'opus#high', ...(leve && { 'revisar.leve': leve }) }, antigravity: { revisar: 'pro', 'revisar.leve': 'flash' } } },
    arquivos: { 'docs/planos/cfop.md': plano(...riscos) },
  });
  t.after(p.fim);
  return p;
};
const pedir = (p, prompt = 'TASK: T-012', agente = 'revisor') => preparar({ cfg: p.cfg, agente, prompt, ia: 'claude' });
const revisada = (p, id) => atualizar(p.cfg.principal, (e) => { e.vereditos[id] = { revisor: { veredito: 'REPROVADO', quando: Date.now() } }; });

test('revisor leve: risco dados usa o leve; fiscal, dinheiro e seguranca ficam no forte', (t) => {
  for (const [risco, esperado] of [['dados', LEVE], ['fiscal', undefined], ['dinheiro', undefined], ['seguranca', undefined]]) {
    const r = pedir(montar(t, [risco]));
    assert.equal(r.negar, undefined, risco);
    assert.equal(r.modelo, esperado, risco);
  }
});

test('revisor leve: task fiscal ja revisada usa o leve na segunda rodada', (t) => {
  const p = montar(t, ['fiscal']);
  revisada(p, 'T-012');
  assert.equal(pedir(p).modelo, LEVE);
});

test('revisor leve: lote com uma task fiscal nova fica no forte', (t) => {
  const p = montar(t, ['dados', 'fiscal']);
  const r = pedir(p, 'TASK: T-012, T-013');
  assert.equal(r.negar, undefined);
  assert.equal(r.modelo, undefined);
  revisada(p, 'T-013');
  assert.equal(pedir(p, 'TASK: T-012, T-013').modelo, LEVE);
});

test('revisor leve: sem task, sem o papel na config ou outro agente, nada muda', (t) => {
  const p = montar(t, ['dados']);
  assert.equal(pedir(p, 'LER: src/cte.mjs\nrevise').modelo, undefined);
  const programador = pedir(p, 'TASK: T-012', 'programador');
  assert.equal(programador.negar, undefined);
  assert.equal(programador.modelo, undefined);
  assert.equal(pedir(montar(t, ['dados'], '')).modelo, undefined);
});

test('revisor leve: hook do Claude troca modelo e esforco, e o do Antigravity troca o modelo', (t) => {
  const claude = (p) => tratarClaude({ hook_event_name: 'PreToolUse', cwd: p.raiz, session_id: 's', tool_name: 'Agent', tool_input: { subagent_type: 'revisor', description: 'x', prompt: 'TASK: T-012' } }, { projeto: p.raiz }).hookSpecificOutput.updatedInput;
  const leve = claude(montar(t, ['dados']));
  assert.equal(leve.model, 'sonnet');
  assert.equal(leve.effort, 'high');
  assert.equal(leve.description, 'x');
  assert.equal('model' in claude(montar(t, ['fiscal'])), false);

  const agy = (p) => tratarAgy({ hookEventName: 'PreToolUse', cwd: p.raiz, conversationId: 'c', toolCall: { name: 'invoke_subagent', args: { TypeName: 'revisor', Prompt: 'TASK: T-012' } } }).overwrite.Model;
  assert.equal(agy(montar(t, ['dados'])), 'flash');
  assert.equal(agy(montar(t, ['fiscal'])), 'pro');
});

test('revisor leve: configurar aceita no Claude e recusa no OpenCode', () => {
  assert.equal(conferirModelo('claude', 'revisar.leve', 'sonnet#high').erro, undefined);
  for (const ia of ['claude', 'antigravity']) assert.match(conferirModelo(ia, 'revisar.leve', 'inherit').erro, /precisa de um modelo/);
  assert.match(conferirModelo('opencode', 'revisar.leve', 'x/y').erro, /só vale em claude e antigravity/);
});
