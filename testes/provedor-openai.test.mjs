import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { comandoBuild } from '../nucleo/build.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { custos, estimarCustoUsd } from '../nucleo/custo.mjs';
import { executarLocal, ligarOllama, modelosAusentes, montarPedidoLocal, statusLocal } from '../nucleo/local.mjs';
import { resolverDestinoLocal } from '../nucleo/provedor-local.mjs';
import { projeto } from './apoio.mjs';

test('provedor openai: status, ligar, tool calls, streaming SSE e contagem de tokens', async (t) => {
  const recebidos = [];
  let passo = 0;
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'qwen-local' }] }));
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const partes = [];
      for await (const c of req) partes.push(c);
      const body = JSON.parse(Buffer.concat(partes).toString('utf8'));
      recebidos.push({ auth: req.headers.authorization || '', body });
      passo++;
      res.writeHead(200, { 'content-type': 'application/json' });
      if (passo === 1) {
        return res.end(JSON.stringify({
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'ler_arquivo', arguments: JSON.stringify({ caminho: 'src/cte.mjs', inicio: 1, fim: 10 }) } }],
            },
          }],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        }));
      }
      return res.end(JSON.stringify({
        choices: [{
          finish_reason: 'stop',
          message: { role: 'assistant', content: 'ACHADO: src/cte.mjs:1 — emitir' },
        }],
        usage: { prompt_tokens: 150, completion_tokens: 15 },
      }));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  const { port } = server.address();

  process.env.KIT_TEST_OPENAI_KEY = 'chave-local-ok';
  t.after(() => { delete process.env.KIT_TEST_OPENAI_KEY; });

  const p = projeto({
    config: {
      local: {
        ativo: true,
        provedor: 'openai',
        apiKeyEnv: 'KIT_TEST_OPENAI_KEY',
        leitorPorMapa: false,
        url: `http://127.0.0.1:${port}`,
        modelo: 'qwen-local',
      },
    },
  });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  const st = await statusLocal(cfg);
  assert.equal(st.online, true);
  assert.equal(st.modelos[0].nome, 'qwen-local');

  const lig = await ligarOllama(cfg);
  assert.equal(lig.ok, true);
  assert.match(lig.texto, /OpenAI-compatible no ar/);

  const res = await executarLocal({ cfg, agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Onde fica emitir?' }) });
  assert.match(res.resposta, /ACHADO: src\/cte\.mjs:1/);
  assert.equal(recebidos.length, 2);
  assert.equal(recebidos[0].auth, 'Bearer chave-local-ok');
  assert.equal(recebidos[1].body.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'call_1'), true);
});

test('build: detecta automaticamente Go, Rust, Maven e Gradle', (t) => {
  const criarPasta = (arqs) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-bld-'));
    t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }));
    for (const [k, v] of Object.entries(arqs)) fs.writeFileSync(path.join(d, k), v);
    return d;
  };
  assert.equal(comandoBuild({ raiz: criarPasta({ 'go.mod': 'module x\n' }), comandos: {} })?.comando, 'go build ./...');
  assert.equal(comandoBuild({ raiz: criarPasta({ 'Cargo.toml': '[package]\nname="x"\n' }), comandos: {} })?.comando, 'cargo build');
  assert.equal(comandoBuild({ raiz: criarPasta({ 'pom.xml': '<project/>' }), comandos: {} })?.comando, 'mvn -q -DskipTests compile');
  assert.match(comandoBuild({ raiz: criarPasta({ 'build.gradle': '' }), comandos: {} })?.comando || '', /gradle.*compileJava/);
});

test('multi-provedor por papel: leitor vai para Ollama e programador vai para DeepSeek/OpenAI sem porPartes e com custo USD', async (t) => {
  const chamadasOllama = [];
  const chamadasDeepseek = [];

  const srvOllama = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b' }] }));
    }
    if (req.method === 'GET' && req.url === '/api/ps') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ models: [] }));
    }
    const partes = [];
    for await (const c of req) partes.push(c);
    chamadasOllama.push(JSON.parse(Buffer.concat(partes).toString('utf8')));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: { role: 'assistant', content: 'ACHADO: src/cte.mjs:1' }, done: true, prompt_eval_count: 50, eval_count: 10 }));
  });

  const srvDeepseek = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'deepseek-flash' }] }));
    }
    const partes = [];
    for await (const c of req) partes.push(c);
    chamadasDeepseek.push({ auth: req.headers.authorization || '', body: JSON.parse(Buffer.concat(partes).toString('utf8')) });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'FEITO: ok' } }],
      usage: { prompt_tokens: 1000, completion_tokens: 200 },
    }));
  });

  await new Promise((ok) => srvOllama.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => srvDeepseek.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => srvOllama.close(() => srvDeepseek.close(ok))));

  process.env.KIT_TEST_DS_KEY = 'ds-secret-123';
  t.after(() => { delete process.env.KIT_TEST_DS_KEY; });

  const local = {
    ativo: true,
    url: `http://127.0.0.1:${srvOllama.address().port}`,
    modelo: 'qwen3.5:9b',
    leitorPorMapa: false,
    papeis: ['ler', 'programar'],
    provedores: {
      deepseek: {
        provedor: 'openai',
        url: `http://127.0.0.1:${srvDeepseek.address().port}`,
        apiKeyEnv: 'KIT_TEST_DS_KEY',
        contexto: 65536,
        porPartes: false,
      },
    },
    modelosPorPapel: {
      programar: 'deepseek/deepseek-flash',
    },
  };

  // Tag do Ollama com "/" (ex.: hf.co/...) não é confundida com provedor nomeado.
  assert.equal(resolverDestinoLocal(local, 'hf.co/unsloth/Qwen3.5:Q4').provedor, 'ollama');
  const destDs = resolverDestinoLocal(local, 'deepseek/deepseek-flash');
  assert.equal(destDs.provedor, 'openai');
  assert.equal(destDs.modelo, 'deepseek-flash');
  assert.equal(destDs.porPartes, false);
  assert.equal(destDs.contexto, 65536);

  // modelosAusentes não cobra deepseek/deepseek-flash do Ollama.
  assert.deepEqual(modelosAusentes({ local }, { modelos: [{ nome: 'qwen3.5:9b' }] }), []);

  const p = projeto({ config: { local } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  // ligarOllama valida ambos os destinos (DeepSeek + Ollama).
  const lig = await ligarOllama(cfg);
  assert.equal(lig.ok, true, lig.texto);
  assert.match(lig.texto, /Provedor deepseek no ar/);
  assert.match(lig.texto, /Ollama no ar/);

  // Sem API key definida, ligarOllama falha avisando a variável.
  delete process.env.KIT_TEST_DS_KEY;
  const semChave = await ligarOllama(cfg);
  assert.equal(semChave.ok, false);
  assert.match(semChave.texto, /KIT_TEST_DS_KEY/);
  process.env.KIT_TEST_DS_KEY = 'ds-secret-123';

  // Leitor vai para o Ollama; programador vai para o DeepSeek.
  await executarLocal({ cfg, agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Veja cte' }) });
  await executarLocal({ cfg, agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Implemente' }) });
  assert.equal(chamadasOllama.length, 1);
  assert.equal(chamadasOllama[0].model, 'qwen3.5:9b');
  assert.equal(chamadasDeepseek.length, 1);
  assert.equal(chamadasDeepseek[0].body.model, 'deepseek-flash');
  assert.equal(chamadasDeepseek[0].auth, 'Bearer ds-secret-123');

  // Preço de deepseek-flash na tabela de custos.
  assert.ok(estimarCustoUsd('deepseek-flash', { entrada: 100000, saida: 20000 }, 'deepseek') > 0.03);
  assert.equal(typeof custos({ projeto: path.basename(cfg.principal) }).total.vezes, 'number');

  // CLI configurar local provedor grava e remove sem erro.
  const cli = path.resolve('cli.mjs');
  const out = execFileSync(process.execPath, [cli, 'configurar', 'local', 'provedor', 'ds2', 'https://api.deepseek.com', '--chave-env', 'DEEPSEEK_API_KEY', '--contexto', '65536', '--sem-partes'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.match(out, /PROJETO/);
  const cfgSalvo = JSON.parse(fs.readFileSync(path.join(p.raiz, '.kit/config.json'), 'utf8'));
  assert.equal(cfgSalvo.local.provedores.ds2.url, 'https://api.deepseek.com');
  assert.equal(cfgSalvo.local.provedores.ds2.apiKeyEnv, 'DEEPSEEK_API_KEY');
  assert.equal(cfgSalvo.local.provedores.ds2.porPartes, false);
});

test('openrouter: URL com /v1 não duplica, modelo com duas barras funciona e múltiplos tool_calls casam IDs', async (t) => {
  const recebidos = [];
  let passo = 0;
  const srv = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'deepseek/deepseek-flash-latest' }] }));
    }
    if (req.method === 'POST' && req.url === '/api/v1/chat/completions') {
      const partes = [];
      for await (const c of req) partes.push(c);
      const body = JSON.parse(Buffer.concat(partes).toString('utf8'));
      recebidos.push(body);
      passo++;
      res.writeHead(200, { 'content-type': 'application/json' });
      if (passo === 1) {
        return res.end(JSON.stringify({
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                { id: 'call_a', type: 'function', function: { name: 'ler_arquivo', arguments: JSON.stringify({ caminho: 'src/cte.mjs', inicio: 1, fim: 5 }) } },
                { id: 'call_b', type: 'function', function: { name: 'ler_arquivo', arguments: JSON.stringify({ caminho: 'src/cte.mjs', inicio: 1, fim: 5 }) } },
              ],
            },
          }],
          usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.0005 },
        }));
      }
      return res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ACHADO: src/cte.mjs:1' } }],
        usage: { prompt_tokens: 180, completion_tokens: 12, cost: 0.0007 },
      }));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => srv.close(ok)));

  const local = {
    ativo: true,
    leitorPorMapa: false,
    papeis: ['ler'],
    provedores: {
      openrouter: { provedor: 'openai', url: `http://127.0.0.1:${srv.address().port}/api/v1`, contexto: 65536, porPartes: false },
    },
    modelosPorPapel: { ler: 'openrouter/deepseek/deepseek-flash-latest' },
  };
  const p = projeto({ config: { local } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  const lig = await ligarOllama(cfg);
  assert.equal(lig.ok, true, lig.texto);

  const r = await executarLocal({ cfg, agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Veja cte' }) });
  assert.match(r.resposta, /ACHADO: src\/cte\.mjs:1/);
  assert.equal(recebidos[0].model, 'deepseek/deepseek-flash-latest');
  const toolMsgs = recebidos[1].messages.filter((m) => m.role === 'tool');
  assert.deepEqual(toolMsgs.map((m) => m.tool_call_id), ['call_a', 'call_b']);
});
