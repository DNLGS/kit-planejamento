import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { estimarCustoUsd } from '../nucleo/custo.mjs';
import { custoSessoes } from '../nucleo/custo-sessao.mjs';
import { projeto } from './apoio.mjs';

const MODELO = 'claude-opus-5-6';
const linha = (id, { saida = 100, cache = 50000, modelo = MODELO, quando = '2027-01-01T10:00:00.000Z' } = {}) => JSON.stringify({
  type: 'assistant', timestamp: quando, message: { id, model: modelo, usage: { input_tokens: 10, output_tokens: saida, cache_read_input_tokens: cache } },
});

function montar(t) {
  const p = projeto();
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-claude-'));
  const antes = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = claude;
  t.after(() => {
    if (antes === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = antes;
    fs.rmSync(claude, { recursive: true, force: true, maxRetries: 3 });
    p.fim();
  });
  const nome = path.resolve(p.cfg.principal).replace(/[^a-z0-9]/gi, '-');
  const gravar = (sufixo, arquivo, ...linhas) => {
    const f = path.join(claude, 'projects', nome + sufixo, arquivo);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${linhas.join('\n')}\n`);
  };
  return { p, gravar, medir: () => custoSessoes([p.cfg.principal]) };
}

test('custo da sessao: resposta repetida na conversa e em conversa retomada conta uma vez', (t) => {
  const { gravar, medir } = montar(t);
  gravar('', 'a.jsonl', linha('m1', { saida: 5 }), linha('m1', { saida: 200 }), linha('m2', { cache: 150000, quando: '2026-12-30T10:00:00.000Z' }));
  gravar('', 'b.jsonl', linha('m1', { saida: 200 }), linha('m3', { modelo: 'claude-sonnet-5-6' }));
  const r = medir();
  assert.equal(r.conversas, 2);
  assert.equal(r.respostas, 3);
  assert.equal(r.desde, '2026-12-30T10:00:00.000Z');
  const m1 = estimarCustoUsd(MODELO, { entrada: 10, saida: 200, cache: 50000 }, 'claude');
  const m2 = estimarCustoUsd(MODELO, { entrada: 10, saida: 100, cache: 150000 }, 'claude');
  const opus = r.modelos.find((m) => m.modelo === MODELO);
  assert.ok(Math.abs(opus.custoUsd - m1 - m2) < 1e-9);
  assert.equal(opus.contextoMedio, 100010);
  assert.equal(r.altas.respostas, 1);
  assert.ok(Math.abs(r.altas.custoUsd - m2) < 1e-9);
});

test('custo da sessao: worktree do projeto entra; vizinho, subagente e linha invalida ficam fora', (t) => {
  const { gravar, medir } = montar(t);
  gravar('', 'a.jsonl', linha('m1'), '{"usage" quebrada', linha('m9', { modelo: '<synthetic>' }), JSON.stringify({ type: 'user', message: { content: '"usage"' } }));
  gravar('--worktrees-T-012', 'w.jsonl', linha('m2'));
  gravar('--claude-worktrees-x', 'w.jsonl', linha('m3'));
  gravar('-2', 'v.jsonl', linha('m4'));
  gravar('', path.join('a', 'subagents', 'agent-1.jsonl'), linha('m5'));
  assert.equal(medir().respostas, 3);
});

test('custo da sessao: sem transcricao devolve null', (t) => {
  const { gravar, medir } = montar(t);
  assert.equal(medir(), null);
  gravar('', 'a.jsonl', '{}');
  assert.equal(medir(), null);
});

test('custo no CLI: mostra a sessao principal sem agente registrado, e nao com task', (t) => {
  const { p, gravar } = montar(t);
  gravar('', 'a.jsonl', linha('m1', { cache: 120000 }));
  const rodar = (...a) => spawnSync(process.execPath, [path.resolve('cli.mjs'), 'custo', ...a], { cwd: p.raiz, env: process.env, encoding: 'utf8', windowsHide: true }).stdout;
  assert.match(rodar(), /SESSÃO PRINCIPAL[\s\S]*1 conversa[\s\S]*claude-opus-5-6 · 1 resposta\(s\) · contexto médio 120k · ~\$[\s\S]*100k ou mais/);
  assert.doesNotMatch(rodar('T-012'), /SESSÃO PRINCIPAL/);
  const lista = path.join(process.env.KIT_CASA, '.kit-agentes', 'projetos.json');
  fs.mkdirSync(path.dirname(lista), { recursive: true });
  const antes = fs.existsSync(lista) ? fs.readFileSync(lista) : null;
  t.after(() => (antes ? fs.writeFileSync(lista, antes) : fs.rmSync(lista, { force: true })));
  fs.writeFileSync(lista, JSON.stringify({ x: { nome: 'x', raiz: p.raiz } }));
  assert.match(rodar('--todos'), /SESSÃO PRINCIPAL[\s\S]*claude-opus-5-6 · 1 resposta/);
});
