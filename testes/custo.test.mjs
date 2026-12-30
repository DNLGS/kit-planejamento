import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { analisarMetricas, formatarAnalise } from '../nucleo/analisar.mjs';
import { custoDesde, custos, estimarCustoUsd, registrarExecucao, rotacionarCusto } from '../nucleo/custo.mjs';
import { projeto } from './apoio.mjs';

test('custo: estima USD por modelo, acumula tokens em nuvem/local e rotaciona arquivo grande', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-custo-'));
  const antesCasa = process.env.KIT_CASA;
  const antesSem = process.env.KIT_SEM_REGISTRO;
  process.env.KIT_CASA = casa;
  delete process.env.KIT_SEM_REGISTRO;
  t.after(() => {
    if (antesCasa === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antesCasa;
    if (antesSem !== undefined) process.env.KIT_SEM_REGISTRO = antesSem;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });

  assert.equal(estimarCustoUsd('qwen3.5:9b', { entrada: 10000, saida: 5000 }, 'ollama'), 0);
  assert.ok(estimarCustoUsd('claude-sonnet-4-5', { entrada: 100000, saida: 10000 }, 'claude') > 0.4);

  const cfg = { principal: path.join(casa, 'loja') };
  const antesIso = new Date(Date.now() - 1000).toISOString();
  registrarExecucao(cfg, { id: 'e1', task: 'T-012', agente: 'programador', ia: 'claude', inicio: Date.now() - 2000 }, {
    veredito: null,
    uso: { modelo: 'claude-sonnet-4-5', entrada: 50000, saida: 5000, cache: 10000 },
  });
  registrarExecucao(cfg, { id: 'e2', task: 'T-012', agente: 'programador', ia: 'ollama', inicio: Date.now() - 1000 }, {
    veredito: null,
    local: { modelo: 'qwen3.5:9b', passos: 4, picoContexto: 8000, tokens: { entrada: 12000, saida: 1500 } },
  });

  const c = custos({ projeto: 'loja' });
  assert.equal(c.total.vezes, 2);
  assert.equal(c.total.tokensEntrada, 62000);
  assert.equal(c.total.tokensSaida, 6500);
  assert.ok(c.total.custoUsd > 0.2);
  assert.equal(custoDesde('loja', antesIso), c.total.custoUsd);
  assert.equal(c.locais[0].tokensEntrada, 12000);
  assert.equal(c.locais[0].custoUsd, 0);

  // Enche um pouco e valida rotação.
  for (let i = 0; i < 60; i++) {
    registrarExecucao(cfg, { id: `x${i}`, task: 'T-012', agente: 'leitor', ia: 'claude', inicio: Date.now() - 10 }, {});
  }
  const rot = rotacionarCusto({ maxBytes: 1000, manterBytes: 1500, forcar: true });
  assert.equal(rot.rotacionado, true);
  assert.ok(rot.depois < rot.antes);
});

const MI = 1_000_000;

// Preços oficiais por versão: platform.claude.com/docs/en/about-claude/pricing (29/12/2026).
test('custo: preço do Claude sai da versão do modelo, com leitura de cache própria', () => {
  const casos = [
    ['claude-opus-5-6', 4, 20, 0.2],
    ['claude-opus-5-5', 4, 20, 0.2],
    ['claude-opus-5', 5, 25, 0.5],
    ['claude-opus-4-8', 5, 25, 0.5],
    ['claude-opus-4-5-20251101', 5, 25, 0.5],
    ['claude-opus-4-1-20250805', 15, 75, 1.5],
    ['claude-opus-4-20250514', 15, 75, 1.5],
    ['claude-sonnet-5-6', 2, 10, 0.1],
    ['claude-sonnet-5', 2, 10, 0.2],
    ['claude-sonnet-5-20260115', 2, 10, 0.2],
    ['claude-sonnet-4-6', 3, 15, 0.3],
    ['claude-sonnet-4-20250514', 3, 15, 0.3],
    ['claude-haiku-4-5-20251001', 1, 5, 0.1],
    ['claude-fable-5-2', 8, 40, 0.2],
    ['claude-fable-5-1', 10, 50, 0.25],
    ['claude-fable-5', 10, 50, 1],
    ['claude-mythos-5-2', 8, 40, 0.2],
    // apelido sem versão vale a mais nova; ponto e sufixo de contexto não mudam o preço
    ['opus', 4, 20, 0.2],
    ['sonnet', 2, 10, 0.1],
    ['anthropic/claude-opus-5.6', 4, 20, 0.2],
    ['claude-opus-5-6[1m]', 4, 20, 0.2],
  ];
  for (const [modelo, entrada, saida, cache] of casos) {
    assert.equal(estimarCustoUsd(modelo, { entrada: MI }, 'claude'), entrada, `${modelo}: entrada`);
    assert.equal(estimarCustoUsd(modelo, { saida: MI }, 'claude'), saida, `${modelo}: saída`);
    assert.equal(estimarCustoUsd(modelo, { cache: MI }, 'claude'), cache, `${modelo}: leitura de cache`);
  }
});

test('custo: Haiku 5.5 muda de preço quando o pedido passa de 100 mil tokens', () => {
  assert.equal(estimarCustoUsd('claude-haiku-5-5', { entrada: 100_000, saida: 10_000 }, 'claude'), 0.015);
  assert.equal(estimarCustoUsd('claude-haiku-5-5', { entrada: 1000, cache: 100_000, saida: 10_000 }, 'claude'), 0.0305);
});

test('custo: gravação de cache custa 1,25x a entrada, e 2x a de 1 hora', () => {
  assert.equal(estimarCustoUsd('claude-opus-5-6', { gravacao: MI }, 'claude'), 5);
  assert.equal(estimarCustoUsd('claude-sonnet-5-6', { gravacao: MI }, 'claude'), 2.5);
  // gravacao é o total; gravacao1h diz quanto dele é de 1 hora
  assert.equal(estimarCustoUsd('claude-opus-5-6', { gravacao: MI, gravacao1h: MI }, 'claude'), 8);
  assert.equal(estimarCustoUsd('claude-opus-5-6', { gravacao: 2 * MI, gravacao1h: MI }, 'claude'), 13);
});

test('claude: resposta repetida em várias linhas da transcrição conta uma vez, com a gravação de cache', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-custo-'));
  const antes = { KIT_CASA: process.env.KIT_CASA, KIT_SEM_REGISTRO: process.env.KIT_SEM_REGISTRO };
  process.env.KIT_CASA = casa;
  delete process.env.KIT_SEM_REGISTRO;
  const p = projeto();
  t.after(() => {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    p.fim();
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });
  const base = { cwd: p.raiz, session_id: 's1', transcript_path: path.join(p.raiz, 's1.jsonl') };
  const del = tratarClaude({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'revisor', description: 'x', prompt: 'TASK: T-012' } });
  const pedido = del?.hookSpecificOutput?.updatedInput?.prompt;
  assert.ok(pedido, 'a delegação passa e leva a marca do kit');

  // Como o Claude Code grava: uma linha por bloco, todas com o mesmo message.id; a saída só fecha na última.
  const linha = (id, output_tokens, resto = {}) => JSON.stringify({ type: 'assistant', message: { id, model: 'claude-opus-5-6', content: [], usage: { input_tokens: 10, output_tokens, ...resto } } });
  const u1 = { cache_read_input_tokens: 0, cache_creation_input_tokens: 40_000, cache_creation: { ephemeral_5m_input_tokens: 40_000, ephemeral_1h_input_tokens: 0 } };
  const u2 = { cache_read_input_tokens: 40_000, cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 10_000 } };
  const tr = path.join(p.raiz, 'agente.jsonl');
  fs.writeFileSync(tr, [
    JSON.stringify({ type: 'user', message: { role: 'user', content: pedido } }),
    linha('m1', 5, u1), linha('m1', 1000, u1), linha('m1', 1000, u1),
    linha('m2', 2000, u2), linha('m2', 2000, u2),
  ].join('\n'));
  tratarClaude({ ...base, hook_event_name: 'SubagentStop', agent_id: 'r1', agent_type: 'revisor', agent_transcript_path: tr, last_assistant_message: 'Conferi.\nVEREDITO: APROVADO' });

  const { total } = custos({ projeto: path.basename(p.raiz) });
  assert.equal(total.vezes, 1);
  assert.equal(total.tokensEntrada, 20);
  assert.equal(total.tokensSaida, 3000);
  assert.equal(total.tokensCache, 40_000);
  assert.equal(total.tokensGravacao, 50_000);
  // 20 x 4 + 3.000 x 20 + 40.000 x 0,20 + 40.000 x 5 + 10.000 x 8, por milhão
  assert.equal(total.custoUsd, 0.34808);

  const m = analisarMetricas({ projeto: path.basename(p.raiz) });
  assert.equal(m.resumo.tokensGravacao, 50_000);
  assert.equal(m.resumo.taxaCacheHit, 44.4);
  assert.match(formatarAnalise(m), /cache 40\.0k · gravação 50\.0k/);
});
