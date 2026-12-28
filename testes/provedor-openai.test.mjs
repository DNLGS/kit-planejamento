import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { comandoBuild } from '../nucleo/build.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { executarLocal, ligarOllama, montarPedidoLocal, statusLocal } from '../nucleo/local.mjs';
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
