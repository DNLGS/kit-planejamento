import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { lerConfig } from '../nucleo/config.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { chamarOpenAI } from '../nucleo/provedor-local.mjs';
import { projeto } from './apoio.mjs';

const OK = (content = 'FEITO: ok', extra = {}) => ({ status: 200, body: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content, ...extra } }], usage: { prompt_tokens: 1, completion_tokens: 1 } } });

// Servidor que responde pela fila de cada prefixo (/or, /res); guarda os pedidos recebidos.
async function servidor(t, filas) {
  const recebidos = {};
  const srv = http.createServer(async (req, res) => {
    const partes = [];
    for await (const c of req) partes.push(c);
    const pref = req.url.split('/')[1];
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"data":[]}'); }
    const corpo = JSON.parse(Buffer.concat(partes).toString('utf8'));
    (recebidos[pref] ||= []).push({ corpo, auth: req.headers.authorization || '' });
    const fila = filas[pref] || [];
    const r = typeof fila === 'function' ? fila(recebidos[pref].length) : fila[Math.min(recebidos[pref].length, fila.length) - 1];
    if (r.sse) { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.end(r.sse); }
    res.writeHead(r.status, { 'content-type': 'application/json', ...(r.headers || {}) });
    res.end(JSON.stringify(r.body));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => srv.close(ok)));
  return { porta: srv.address().port, recebidos };
}

const chamar = (porta, extra = {}) => chamarOpenAI({
  url: `http://127.0.0.1:${porta}/or/v1`, modelo: 'm/x', messages: [{ role: 'user', content: 'oi' }], timeoutMs: 20000, fetchFn: fetch,
  localCfg: { nomeProvedor: 'openrouter', apiKeyEnv: 'KIT_TEST_OR_KEY' }, ...extra,
});

test('openrouter: erro escondido em HTTP 200 vira exceção com status 502', async (t) => {
  const s = await servidor(t, { or: [{ status: 200, body: { error: { code: 502, message: 'provider caiu', metadata: { error_type: 'provider_error' } }, choices: [{ message: { content: 'parcial' } }] } }] });
  await assert.rejects(chamar(s.porta), (e) => e.status === 502 && e.tipo === 'provider_error' && !/parcial/.test(e.message));
  assert.equal(s.recebidos.or.length, 1);
});

test('openrouter: streaming com texto parcial e depois error lança', async (t) => {
  const sse = [
    { choices: [{ delta: { content: 'texto parcial' } }] },
    { error: { message: 'cortou', code: 502 } },
  ].map((d) => `data: ${JSON.stringify(d)}\n\n`).join('') + 'data: [DONE]\n\n';
  const s = await servidor(t, { or: [{ sse }] });
  const trechos = [];
  await assert.rejects(chamarOpenAI({
    url: `http://127.0.0.1:${s.porta}/or/v1`, modelo: 'm', messages: [{ role: 'user', content: 'oi' }], timeoutMs: 20000,
    localCfg: { nomeProvedor: 'openrouter' }, onStream: (x) => trechos.push(x.trecho),
  }), (e) => e.status === 502);
});

test('openrouter: 429 com Retry-After espera e tenta de novo', async (t) => {
  const s = await servidor(t, { or: [{ status: 429, headers: { 'retry-after': '1' }, body: { error: { message: 'limite' } } }, OK('certo')] });
  const antes = Date.now();
  const r = await chamar(s.porta);
  assert.equal(r.message.content, 'certo');
  assert.equal(s.recebidos.or.length, 2);
  assert.ok(Date.now() - antes >= 900);
});

test('openrouter: 429 que libera daqui a 1 h não espera e diz a hora', async (t) => {
  const reset = Date.now() + 3600e3;
  const s = await servidor(t, { or: [{ status: 429, headers: { 'x-ratelimit-reset': String(reset) }, body: { error: { message: 'limite' } } }] });
  await assert.rejects(chamar(s.porta), (e) => e.status === 429 && e.tipo === 'rate_limit_exceeded' && e.message.includes(new Date(reset).toISOString().slice(0, 13)));
  assert.equal(s.recebidos.or.length, 1);
});

test('openrouter: 401 para na hora e cita só o nome da variável', async (t) => {
  process.env.KIT_TEST_OR_KEY = 'segredo-xyz-123';
  t.after(() => { delete process.env.KIT_TEST_OR_KEY; });
  const s = await servidor(t, { or: [{ status: 401, body: { error: { message: 'bad key segredo-xyz-123' } } }] });
  await assert.rejects(chamar(s.porta), (e) => e.status === 401 && /KIT_TEST_OR_KEY/.test(e.message) && !e.message.includes('segredo-xyz-123'));
  assert.equal(s.recebidos.or.length, 1);
});

test('openrouter: corpo do provedor entra, mas não troca model; reasoning só com pensar próprio', async (t) => {
  const s = await servidor(t, { or: [OK()] });
  await chamar(s.porta, { pensar: true, localCfg: { nomeProvedor: 'openrouter', corpo: { provider: { data_collection: 'deny' }, model: 'outro', stream: true } } });
  const c = s.recebidos.or[0].corpo;
  assert.deepEqual(c.provider, { data_collection: 'deny' });
  assert.equal(c.model, 'm/x');
  assert.equal(c.stream, false);
  assert.deepEqual(c.reasoning, { enabled: true });
  await chamar(s.porta, { pensar: false });
  assert.equal(s.recebidos.or[1].corpo.reasoning, undefined);
  // Provedor comum (host e nome sem openrouter) nunca recebe reasoning.
  await chamarOpenAI({ url: `http://127.0.0.1:${s.porta}/or/v1`, modelo: 'm', messages: [], timeoutMs: 20000, fetchFn: fetch, pensar: true, localCfg: { nomeProvedor: 'deepseek' } });
  assert.equal(s.recebidos.or[2].corpo.reasoning, undefined);
});

function config(porta, extra = {}) {
  return {
    local: {
      ativo: true, leitorPorMapa: false, papeis: ['ler'],
      provedores: {
        openrouter: { provedor: 'openai', url: `http://127.0.0.1:${porta}/or/v1`, apiKeyEnv: 'KIT_TEST_OR_KEY', contexto: 65536, porPartes: false, pensar: ['ler'], corpo: { provider: { data_collection: 'deny' } } },
        reserva: { provedor: 'openai', url: `http://127.0.0.1:${porta}/res/v1`, contexto: 65536, porPartes: false },
        comum: { provedor: 'openai', url: `http://127.0.0.1:${porta}/com/v1`, contexto: 65536, porPartes: false, pensar: ['ler'] },
      },
      modelosPorPapel: { ler: 'openrouter/m/x' },
      ...extra,
    },
  };
}

const rodar = async (t, porta, extra) => {
  const p = projeto({ config: config(porta, extra) });
  t.after(p.fim);
  return executarLocal({ cfg: lerConfig(p.raiz), agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Veja cte' }) });
};

test('openrouter: 503 três vezes com reserva responde o reserva; 402 sem reserva cita crédito', async (t) => {
  const e503 = { status: 503, headers: { 'retry-after': '0' }, body: { error: { message: 'fora' } } };
  const s = await servidor(t, { or: [e503], res: [OK('do reserva')] });
  const r = await rodar(t, s.porta, { fallback: 'reserva/m' });
  assert.match(r.resposta, /do reserva/);
  assert.equal(s.recebidos.or.length, 3);

  const s2 = await servidor(t, { or: [{ status: 402, body: { error: { message: 'x' } } }], res: [OK('reserva 402')] });
  assert.match((await rodar(t, s2.porta, { fallback: 'reserva/m' })).resposta, /reserva 402/);
  const s3 = await servidor(t, { or: [{ status: 402, body: { error: { message: 'x' } } }] });
  await assert.rejects(rodar(t, s3.porta, { fallback: '' }), /falta de crédito/);
});

test('openrouter: reasoning_details volta idêntico no pedido seguinte; provedor comum não recebe reasoning', async (t) => {
  const det = [{ type: 'reasoning.encrypted', data: 'abc', index: 0 }];
  const call = { id: 'c1', type: 'function', function: { name: 'ler_arquivo', arguments: '{"caminho":"src/cte.mjs","inicio":1,"fim":2}' } };
  const fila = (n) => (n === 1
    ? { status: 200, body: { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [call], reasoning_details: det } }], usage: {} } }
    : OK('ACHADO: ok'));
  const s = await servidor(t, { or: fila, com: fila });
  await rodar(t, s.porta);
  const [a, b] = s.recebidos.or;
  assert.deepEqual(a.corpo.reasoning, { enabled: true });
  assert.deepEqual(a.corpo.provider, { data_collection: 'deny' });
  assert.deepEqual(b.corpo.messages.find((m) => m.role === 'assistant' && m.tool_calls).reasoning_details, det);

  const s2 = await servidor(t, { com: fila });
  await rodar(t, s2.porta, { modelosPorPapel: { ler: 'comum/m' } });
  for (const x of s2.recebidos.com) {
    assert.equal(x.corpo.reasoning, undefined);
    assert.equal(x.corpo.messages.some((m) => m.reasoning_details), false);
  }
});
