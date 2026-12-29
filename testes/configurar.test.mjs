import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projeto } from './apoio.mjs';
import { globais } from '../adaptadores/gerar.mjs';
import { doOpencode, limparCacheOpencode } from '../adaptadores/modelos.mjs';
import { lerConfig, PADRAO } from '../nucleo/config.mjs';
import { aoIniciar } from '../nucleo/eventos.mjs';
import { definirModeloLocal } from '../nucleo/local.mjs';

const CLI = path.resolve('cli.mjs');
// Porta em que ninguém responde: o teste não pode depender do Ollama desta máquina.
const FORA_DO_AR = 'http://127.0.0.1:9';
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function casa(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit casa ação-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const env = { ...process.env, KIT_CASA: dir };
  for (const v of ['CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'ANTIGRAVITY_CONFIG_DIR', 'CLAUDE_PROJECT_DIR', 'KIT_AUTOCORRECAO']) delete env[v];
  // Assíncrono: o Ollama de mentira responde neste mesmo processo.
  const rodar = (cwd, ...a) => new Promise((ok) => {
    execFile(process.execPath, [CLI, ...a], { cwd, env, encoding: 'utf8', windowsHide: true }, (e, out, err) => ok({ status: e ? e.code : 0, tudo: out + err }));
  });
  return { dir, rodar, p: (...x) => path.join(dir, ...x) };
}
const linha = (r, papel) => r.tudo.split('\n').find((l) => l.startsWith(`${papel} · `));

test('configurar local: grava só o que mudou e a tabela mostra quem faz cada papel', async (t) => {
  const c = casa(t);
  const p = projeto({ config: { local: { url: FORA_DO_AR } } });
  t.after(p.fim);
  const conf = (...a) => c.rodar(p.raiz, 'configurar', ...a);
  const gravado = () => json(path.join(p.raiz, '.kit/config.json')).local;

  const r1 = await conf('local', 'programar', 'leve:3b');
  assert.equal(r1.status, 0, r1.tudo);
  assert.deepEqual(gravado(), { url: FORA_DO_AR, modelosPorPapel: { programar: 'leve:3b' } });
  assert.match(r1.tudo, /fora do ar/);
  assert.match(r1.tudo, /Ollama desligado/);
  assert.match(linha(r1, 'programar'), / · -$/);

  const r2 = await conf('local', 'ativo', 'sim');
  assert.match(linha(r2, 'programar'), / · leve:3b$/);
  assert.ok(linha(r2, 'ler').endsWith(` · ${PADRAO.local.modelo}`));
  assert.match(linha(r2, 'revisar'), / · -$/);

  const r3 = await conf('local', 'programar', 'nuvem');
  assert.match(linha(r3, 'programar'), / · -$/);
  assert.deepEqual(gravado(), { url: FORA_DO_AR, ativo: true, papeis: PADRAO.local.papeis.filter((x) => x !== 'programar') });

  const r4 = await conf('local', 'programar', '-');
  assert.ok(linha(r4, 'programar').endsWith(` · ${PADRAO.local.modelo}`));

  const antes = gravado();
  assert.match((await conf('local', 'revisar', 'leve:3b')).tudo, /ERRO: .*revisar/);
  assert.match((await conf('local', 'programar', 'leve:3b#high')).tudo, /ERRO: .*esforço/);
  assert.match((await conf('local', 'modelo', 'nuvem')).tudo, /ERRO/);
  assert.match((await conf('local', 'ativo', 'talvez')).tudo, /ERRO/);
  assert.deepEqual(gravado(), antes);
});

test('configurar local: com o Ollama no ar, recusa modelo que não está instalado', async (t) => {
  const srv = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ models: q.url === '/api/tags' ? [{ name: 'leve:3b' }] : [] })); });
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  t.after(() => srv.close());
  const c = casa(t);
  const p = projeto({ config: { local: { url: `http://127.0.0.1:${srv.address().port}` } } });
  t.after(p.fim);
  assert.match((await c.rodar(p.raiz, 'configurar', 'local', 'modelo', 'outro:7b')).tudo, /ERRO: .*outro:7b.*leve:3b/);
  assert.equal(lerConfig(p.raiz).local.modelo, PADRAO.local.modelo);
  assert.equal((await c.rodar(p.raiz, 'configurar', 'local', 'modelo', 'leve:3b')).status, 0);
  assert.equal(lerConfig(p.raiz).local.modelo, 'leve:3b');
});

test('configurar --maquina: vale fora de projeto, refaz os agentes globais e o projeto vence', async (t) => {
  const c = casa(t);
  const fora = c.p('sem projeto');
  fs.mkdirSync(fora);
  assert.equal((await c.rodar(fora, 'instalar', '--ia', 'claude')).status, 0);
  const agente = () => fs.readFileSync(c.p('.claude/agents/programador.md'), 'utf8');
  const instalado = json(c.p('.kit-agentes/instalado.json')).ias;

  const r = await c.rodar(fora, 'configurar', '--maquina', 'claude', 'programar', 'sonnet#medium');
  assert.equal(r.status, 0, r.tudo);
  assert.deepEqual(json(c.p('.kit-agentes/padrao.json')), { ias: { claude: { programar: 'sonnet#medium' } } });
  assert.match(agente(), /model: sonnet\neffort: medium/);
  assert.deepEqual(json(c.p('.kit-agentes/instalado.json')).ias, instalado);

  await c.rodar(fora, 'configurar', '--maquina', 'local', 'ativo', 'sim');
  assert.match(linha(await c.rodar(fora, 'configurar'), 'programar'), /sonnet#medium/);

  const p = projeto();
  t.after(p.fim);
  const doProjeto = await c.rodar(p.raiz, 'configurar', 'claude', 'programar', 'opus');
  assert.match(linha(doProjeto, 'programar'), /^programar · opus · .* · qwen/);
  assert.match(agente(), /model: sonnet/);

  await c.rodar(fora, 'configurar', '--maquina', 'claude', 'programar', '-');
  assert.match(agente(), /model: inherit/);
  assert.match((await c.rodar(fora, 'configurar', 'claude', 'programar', 'opus')).tudo, /ERRO: este projeto ainda não usa o kit/);
});

test('local modelo: não congela no arquivo as opções que o usuário não escolheu', (t) => {
  const p = projeto();
  t.after(p.fim);
  const r = definirModeloLocal({ raiz: p.raiz, projeto: true, modelo: 'leve:3b' });
  assert.deepEqual(json(path.join(p.raiz, '.kit/config.json')).local, { ativo: true, modelo: 'leve:3b' });
  assert.equal(r.local.fallback, PADRAO.local.fallback);
});

test('regras do Ollama: só no início da sessão de quem usa o agente local', async (t) => {
  const c = casa(t);
  const ligado = projeto({ config: { local: { ativo: true, papeis: ['ler', 'programar'] } } });
  const desligado = projeto();
  t.after(() => { ligado.fim(); desligado.fim(); });

  const inicio = aoIniciar(lerConfig(ligado.raiz));
  assert.match(inicio, /delegue ler, programar/);
  assert.match(inicio, /CONFERIDO PELO KIT/);
  assert.doesNotMatch(inicio, /\{\{\w+\}\}/);
  // O Claude Code corta o contexto de hook acima de 10 mil caracteres.
  assert.ok(inicio.length < 9000, `${inicio.length} caracteres`);
  assert.doesNotMatch(aoIniciar(lerConfig(desligado.raiz)), /Ollama|CONFERIDO PELO KIT/);

  for (const ia of ['claude', 'opencode', 'antigravity']) {
    assert.doesNotMatch(Object.values(globais(ia)).join('\n'), /Pedido ao agente local|CONFERIDO PELO KIT/, ia);
  }
  // Ligado no meio da sessão: o início já passou, então as regras saem por comando.
  assert.match((await c.rodar(ligado.raiz, 'local', 'regras')).tudo, /CONFERIDO PELO KIT/);
  assert.match((await c.rodar(desligado.raiz, 'local', 'regras')).tudo, /desativado/);
});

test('doOpencode: faz retry quando vem vazio e reaproveita cache em disco entre processos', (t) => {
  const c = casa(t);
  const antes = process.env.KIT_CASA;
  process.env.KIT_CASA = c.dir;
  limparCacheOpencode();
  t.after(() => {
    limparCacheOpencode();
    if (antes === undefined) delete process.env.KIT_CASA;
    else process.env.KIT_CASA = antes;
  });

  // Lista vazia não é cacheada e dispara retry até vir preenchida.
  let chamadas = 0;
  const fake = () => {
    chamadas++;
    if (chamadas === 1) return JSON.stringify({ data: [] });
    return JSON.stringify({ data: [{ providerID: 'openai', id: 'gpt-5', family: 'gpt-5', cost: { input: 1, output: 2 }, variants: [{ id: 'medium' }] }] });
  };
  const r1 = doOpencode({ executar: fake, pausaMs: 0, tentativas: 3 });
  assert.equal(chamadas, 2);
  assert.equal(r1[0].id, 'openai/gpt-5');

  // Novo processo (cache em memória limpo): lê do cache em disco sem consultar o OpenCode de novo.
  limparCacheOpencode();
  const r2 = doOpencode({ executar: () => { throw new Error('não deveria chamar o OpenCode com cache em disco válido'); }, pausaMs: 0 });
  assert.equal(r2[0].id, 'openai/gpt-5');
});
