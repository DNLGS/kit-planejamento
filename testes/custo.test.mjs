import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { custoDesde, custos, estimarCustoUsd, registrarExecucao, rotacionarCusto } from '../nucleo/custo.mjs';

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
