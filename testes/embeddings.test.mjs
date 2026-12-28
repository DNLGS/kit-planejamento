import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buscarHibrido, similaridadeCosseno } from '../nucleo/embeddings.mjs';
import { ativarConhecimentoLocal, pastaConhecimentoLocal, vault } from '../nucleo/obsidian.mjs';

test('obsidian: fallbackLocal ativa pasta ~/.kit-agentes/conhecimento sem exigir Obsidian', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-obs-local-'));
  const antes = process.env.KIT_CASA;
  process.env.KIT_CASA = casa;
  t.after(() => {
    if (antes === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antes;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });

  // Sem fallbackLocal, segue avisando ausente.
  assert.equal(vault({ obsidian: { vault: '', fallbackLocal: false } }).ausente, true);

  // Com ativarConhecimentoLocal(), cria pasta e grava padrao.json.
  const pasta = ativarConhecimentoLocal();
  assert.equal(pasta, path.resolve(pastaConhecimentoLocal()));
  assert.equal(fs.existsSync(pasta), true);

  const v = vault({ obsidian: { vault: '', fallbackLocal: true } });
  assert.equal(v.raiz, pasta);
  assert.equal(v.local, true);
});

test('embeddings: busca híbrida encontra sinônimo via cosseno, usa cache e cai para BM25 se offline', async (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-emb-'));
  const antes = process.env.KIT_CASA;
  process.env.KIT_CASA = casa;
  t.after(() => {
    if (antes === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antes;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });

  assert.equal(Math.round(similaridadeCosseno([1, 0], [1, 0]) * 100), 100);
  assert.equal(similaridadeCosseno([1, 0], [0, 1]), 0);

  const blocos = [
    { arquivo: 'a.md', texto: '## Tributacao interestadual\nRegras de aliquota ICMS entre estados.', termos: ['tribut', 'intere', 'regras', 'aliquo', 'icms', 'estado'] },
    { arquivo: 'b.md', texto: '## Layout do botao\nCor primaria do tema escuro.', termos: ['layout', 'botao', 'cor', 'primar', 'tema', 'escuro'] },
  ];

  // Consulta sem palavras lexicais em comum ("imposto estadual" vs "aliquota ICMS").
  let chamadas = 0;
  const fetchFn = async (_url, init) => {
    chamadas++;
    const { input } = JSON.parse(init.body);
    const vetores = input.map((txt) => (/imposto|icms|tribut/i.test(txt) ? [0.95, 0.05] : [0.05, 0.95]));
    return { ok: true, async json() { return { embeddings: vetores }; } };
  };

  const cfg = {
    local: { url: 'http://127.0.0.1:11434', provedor: 'ollama' },
    conhecimento: { buscaSemantica: true, modeloEmbedding: 'nomic-embed-text', timeoutMs: 2000 },
  };

  const r1 = await buscarHibrido(cfg, 'imposto estadual', blocos, 2, { fetchFn });
  assert.equal(r1.length, 1);
  assert.equal(r1[0].arquivo, 'a.md');
  assert.equal(chamadas, 1);

  // Segunda consulta deve reutilizar vetores dos blocos do cache (pede só o vetor da consulta!).
  let qtdSegunda = 0;
  const r2 = await buscarHibrido(cfg, 'imposto estadual', blocos, 2, {
    fetchFn: async (_url, init) => {
      const { input } = JSON.parse(init.body);
      qtdSegunda = input.length;
      return { ok: true, async json() { return { embeddings: [[0.95, 0.05]] }; } };
    },
  });
  assert.equal(qtdSegunda, 1);
  assert.equal(r2[0].arquivo, 'a.md');

  // Offline: cai silenciosamente para BM25 sem lançar erro.
  const rOff = await buscarHibrido(cfg, 'botao tema escuro', blocos, 2, {
    fetchFn: async () => { throw new Error('ECONNREFUSED'); },
  });
  assert.equal(rOff.length, 1);
  assert.equal(rOff[0].arquivo, 'b.md');
});
