import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mockOllama } from './apoio.mjs';
import { CASOS_BENCHMARK, formatarBenchmark, resumoFalha, rodarBenchmark } from '../nucleo/benchmark.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { acharTask, impeditivos, validar } from '../nucleo/tarefas.mjs';

const chamar = (...cs) => ({ message: { role: 'assistant', content: '', tool_calls: cs.map(([name, args]) => ({ function: { name, arguments: args } })) } });

test('benchmark: todos os casos têm estrutura válida e verificador rejeita estado inicial', () => {
  assert.equal(CASOS_BENCHMARK.length, 5);
  for (const caso of CASOS_BENCHMARK) {
    assert.ok(caso.id && caso.titulo && caso.agente && caso.instrucao);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kit-bench-check-${caso.id}-`));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      fs.mkdirSync(path.join(dir, '.kit'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.kit/config.json'), JSON.stringify({ docsDir: 'docs', comandos: { test: 'npm test' } }));
      for (const [rel, txt] of Object.entries(caso.arquivos)) {
        const abs = path.join(dir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, txt, 'utf8');
      }
      if (caso.taskId) {
        const cfg = lerConfig(dir);
        const task = acharTask(cfg, caso.taskId);
        assert.ok(task, `caso ${caso.id} deveria ter task ${caso.taskId}`);
        assert.deepEqual(impeditivos(validar(cfg, task)), [], `task do caso ${caso.id} deve passar no validador do kit`);
      }
      const ver = caso.verificar(dir, 'NÃO ACHEI');
      assert.equal(ver.passou, false, `caso ${caso.id} não deveria passar sem implementação`);
      assert.ok(ver.motivo, `caso ${caso.id} deveria explicar o motivo da falha`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('benchmark: roda comparação entre dois modelos offline, calcula resumo e isola KIT_CASA', async () => {
  const casaOriginal = process.env.KIT_CASA;
  const codigoCorreto = `export function aplicarDesconto(subtotal, cupom = '', clienteVip = false) {
    if (typeof subtotal !== 'number' || !Number.isFinite(subtotal) || subtotal < 0) {
        throw new Error('Subtotal inválido');
    }
    const c = String(cupom || '').trim().toUpperCase();
    let pct = 0;
    if (c === 'DESC10') pct += 0.1;
    if (c === 'DESC25') pct += 0.25;
    if (clienteVip) pct += 0.1;
    pct = Math.min(0.3, pct);
    return Math.round(subtotal * (1 - pct) * 100) / 100;
}`;

  const { fetchFn } = mockOllama([
    // Modelo A - edicao-cirurgica: acerta de primeira
    {
      eval_count: 80,
      eval_duration: 1_000_000_000,
      prompt_eval_count: 900,
      ...chamar(['editar_arquivo', {
        caminho: 'src/desconto.mjs',
        antigo: `export function aplicarDesconto(subtotal, cupom = '', clienteVip = false) {\n    let pct = 0;\n    if (cupom === 'DESC10') {\n        pct += 0.1;\n    }\n    if (cupom === 'DESC25') {\n        pct += 0.25;\n    }\n    if (clienteVip) {\n        pct += 0.1;\n    }\n    return subtotal * (1 - pct);\n}`,
        novo: codigoCorreto,
      }]),
    },
    { eval_count: 20, eval_duration: 250_000_000, message: { role: 'assistant', content: 'FEITO: corrigido aplicarDesconto' } },
    // Modelo B - edicao-cirurgica: falha sem corrigir (desiste)
    { eval_count: 20, eval_duration: 500_000_000, message: { role: 'assistant', content: 'FALTA: não consegui editar' } },
  ]);

  const rel = await rodarBenchmark({
    modelos: ['modelo-bom:9b', 'modelo-fraco:9b'],
    casos: ['edicao-cirurgica'],
    rodadas: 1,
    pensar: false,
    fetchFn,
  });

  assert.equal(process.env.KIT_CASA, casaOriginal);
  assert.equal(rel.resumoModelos.length, 2);
  assert.equal(rel.resumoModelos[0].acertos, 1);
  assert.equal(rel.resumoModelos[0].taxa, 100);
  assert.equal(rel.resumoModelos[0].tokPorSegMedio, 80);
  assert.equal(rel.resumoModelos[1].acertos, 0);
  assert.equal(rel.resumoModelos[1].taxa, 0);

  const texto = formatarBenchmark(rel);
  assert.match(texto, /modelo-bom:9b: 1\/1 \(100%\)/);
  assert.match(texto, /modelo-fraco:9b: 0\/1 \(0%\)/);
  assert.match(texto, /edicao-cirurgica: modelo-bom:9b=OK/);
});

test('benchmark: CLI lista os casos de prova com --listar', () => {
  const saida = execFileSync(process.execPath, [path.resolve('cli.mjs'), 'local', 'benchmark', '--listar'], { encoding: 'utf8', windowsHide: true });
  assert.match(saida, /validacao-cfop/);
  assert.match(saida, /edicao-cirurgica/);
  assert.match(saida, /cache-lru/);
  assert.match(saida, /parser-faixas/);
  assert.match(saida, /leitor-localizacao/);
});

test('benchmark: resumoFalha extrai nome do teste e AssertionError real em vez de "fail 1"', () => {
  const tap = `TAP version 13\nok 1 - ok\nnot ok 2 - parsearFaixas rejeita entradas inválidas\n  ---\n  failureType: 'testCodeFailure'\n  error: |-\n    Missing expected exception (Error). esperava erro para "2.5"\n  code: 'ERR_ASSERTION'\n  ...\n# fail 1\n`;
  assert.equal(resumoFalha(tap), 'parsearFaixas rejeita entradas inválidas: Missing expected exception (Error). esperava erro para "2.5"');

  const spec = `✔ primeiro (1.2ms)\n✖ CacheLru expira itens por TTL (2.1ms)\nℹ tests 2\nℹ fail 1\n✖ failing tests:\n  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: 'ok' !== undefined\n`;
  assert.equal(resumoFalha(spec), "CacheLru expira itens por TTL: AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: 'ok' !== undefined");

  const esm = `not ok 1 - tests\\cache.test.mjs\n  ---\n  error: |-\n    node:internal/modules/esm/load:191\n      return new ERR_MODULE_NOT_FOUND(url);\n    Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'src/cache.mjs'\n  ...\n`;
  assert.equal(resumoFalha(esm), "tests\\cache.test.mjs: Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'src/cache.mjs'");
});
