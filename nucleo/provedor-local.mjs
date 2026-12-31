// Adaptador OpenAI-compatible (/v1/chat/completions e /v1/models) para llama.cpp, LM Studio, vLLM e afins.
// Normaliza requisição e resposta para o mesmo contrato usado por nucleo/local.mjs.
import http from 'node:http';
import https from 'node:https';

export const ehProvedorOpenAI = (localCfg) => String(localCfg?.provedor || 'ollama').toLowerCase() === 'openai';

export const ehUrlLocal = (url) => {
  try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; }
};

// Resolve "provedor/modelo" quando "provedor" existe em local.provedores; caso contrário usa o provedor padrão de local.
// Assim tags do Ollama com "/" (ex.: hf.co/unsloth/...) nunca são confundidas com provedor nomeado.
export function resolverDestinoLocal(localCfg = {}, espec = '') {
  const texto = String(espec || localCfg.modelo || '').trim();
  const provedores = localCfg.provedores && typeof localCfg.provedores === 'object' ? localCfg.provedores : {};
  const barra = texto.indexOf('/');
  const pref = barra > 0 ? texto.slice(0, barra) : '';
  const extra = pref && Object.hasOwn(provedores, pref) && provedores[pref] && typeof provedores[pref] === 'object' ? provedores[pref] : null;
  const modelo = extra ? texto.slice(barra + 1).trim() : texto;
  const provedor = String(extra?.provedor || (extra ? 'openai' : localCfg.provedor) || 'ollama').toLowerCase();
  const url = String(extra?.url || localCfg.url || (provedor === 'openai' ? 'http://127.0.0.1:8080' : 'http://127.0.0.1:11434'));
  const apiKeyEnv = String(extra?.apiKeyEnv ?? (extra ? '' : localCfg.apiKeyEnv) ?? '').trim();
  const contexto = Number(extra?.contexto || localCfg.contexto) || 16384;
  const timeoutMs = Number(extra?.timeoutMs || localCfg.timeoutMs) || 600000;
  const porPartes = extra?.porPartes !== undefined ? Boolean(extra.porPartes) : localCfg.porPartes !== false;
  const pensar = extra?.pensar !== undefined ? extra.pensar : localCfg.pensar;
  const opcoes = { ...(localCfg.opcoes || {}), ...(extra?.opcoes || {}) };
  const manterCarregado = extra?.manterCarregado ?? localCfg.manterCarregado;
  const corpo = extra?.corpo && typeof extra.corpo === 'object' ? extra.corpo : undefined;
  return {
    corpo,
    pensarProprio: extra?.pensar !== undefined,
    nomeProvedor: extra ? pref : '',
    provedor,
    url,
    apiKeyEnv,
    modelo,
    especOriginal: texto,
    remoto: !ehUrlLocal(url),
    contexto,
    timeoutMs,
    porPartes,
    pensar,
    opcoes,
    manterCarregado,
  };
}

export function urlOpenAI(url = 'http://127.0.0.1:8080', caminho = '') {
  const base = String(url || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const c = String(caminho || '').replace(/^\/+/, '');
  return /\/v\d+$/i.test(base) ? `${base}/${c}` : `${base}/v1/${c}`;
}

export function cabecalhosOpenAI(localCfg = {}, url = '') {
  const h = { 'content-type': 'application/json' };
  const nomeEnv = String(localCfg.apiKeyEnv || '').trim();
  const chave = nomeEnv ? process.env[nomeEnv] : '';
  if (chave) h.authorization = `Bearer ${chave}`;
  if (/openrouter\.ai/i.test(String(url || localCfg.url || ''))) h['x-title'] = 'kit-agentes';
  return h;
}

export async function statusOpenAI(url = 'http://127.0.0.1:8080', { fetchFn = fetch, timeoutMs = 5000, localCfg = {} } = {}) {
  const base = String(url || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  try {
    const res = await fetchFn(urlOpenAI(base, 'models'), { headers: cabecalhosOpenAI(localCfg, base), signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`servidor OpenAI-compatible respondeu HTTP ${res.status}`);
    const dados = await res.json();
    const lista = Array.isArray(dados?.data) ? dados.data : (Array.isArray(dados?.models) ? dados.models : []);
    const modelos = lista.map((m) => ({
      nome: String(m.id || m.name || ''),
      tamanhoGb: null,
      parametros: '',
      quantizacao: '',
    })).filter((m) => m.nome);
    return { online: true, url: base, modelos, carregados: [] };
  } catch (e) {
    return { online: false, url: base, erro: e.message, modelos: [], carregados: [] };
  }
}

// Converte histórico do formato Ollama para o formato OpenAI Chat Completions (suporta múltiplos tool_calls no mesmo turno).
function paraMensagensOpenAI(messages, { comDetalhes = false } = {}) {
  const out = [];
  const filaIds = [];
  let seq = 0;
  for (const m of messages || []) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      filaIds.length = 0;
      const calls = m.tool_calls.map((tc) => {
        const id = tc.id || `call_${++seq}`;
        filaIds.push(id);
        const args = typeof tc.function?.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments || {});
        return { id, type: 'function', function: { name: tc.function?.name || '', arguments: args } };
      });
      out.push({ role: 'assistant', content: m.content ?? null, tool_calls: calls, ...(comDetalhes && m.reasoning_details ? { reasoning_details: m.reasoning_details } : {}) });
      continue;
    }
    if (m.role === 'tool') {
      const id = m.tool_call_id || filaIds.shift() || `call_${++seq}`;
      out.push({
        role: 'tool',
        tool_call_id: id,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
      });
      continue;
    }
    out.push({ role: m.role, content: String(m.content ?? '') });
  }
  return out;
}

// JSON pela metade não vira argumento vazio: executada assim, a chamada gravaria arquivo em branco ou só devolveria "informe caminho".
function normalizarToolCalls(calls, { noLimite = false } = {}) {
  if (!Array.isArray(calls) || !calls.length) return { calls: undefined, cortada: false };
  let cortada = false;
  const prontas = calls.map((tc) => {
    let args = tc.function?.arguments;
    if (typeof args === 'string') {
      if (noLimite && !args.trim()) cortada = true;
      try { args = JSON.parse(args || '{}'); } catch { args = {}; cortada = true; }
    }
    return { id: tc.id, function: { name: tc.function?.name || '', arguments: args || {} } };
  });
  return { calls: prontas, cortada };
}

function postarSseOpenAI(url, { headers = {}, body = '', signal, onEvento }) {
  return new Promise((ok, falha) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: 'POST',
      headers: { ...headers, 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      if ((res.statusCode || 0) >= 400) {
        const partes = [];
        res.on('data', (c) => partes.push(c));
        res.on('end', () => ok({ ok: false, status: res.statusCode, headers: { get: (k) => res.headers[String(k).toLowerCase()] ?? null }, text: async () => Buffer.concat(partes).toString('utf8') }));
        return;
      }
      let buf = '';
      let content = '';
      let thinking = '';
      let doneReason = '';
      let usage = null;
      let erro;
      const detalhes = [];
      const callsPorIdx = new Map();
      const processar = (linha) => {
        const l = linha.trim();
        if (!l.startsWith('data:')) return;
        const payload = l.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        let d;
        try { d = JSON.parse(payload); } catch { return; }
        if (d.usage) usage = d.usage;
        if (d.error) erro = d.error;
        const ch = d.choices?.[0];
        if (!ch) return;
        if (ch.error) erro = ch.error;
        if (Array.isArray(ch.delta?.reasoning_details)) detalhes.push(...ch.delta.reasoning_details);
        if (ch.finish_reason) doneReason = ch.finish_reason;
        const delta = ch.delta || {};
        const pens = delta.reasoning_content ?? delta.reasoning;
        if (pens) { thinking += pens; onEvento?.({ canal: 'pensamento', trecho: pens }); }
        if (delta.content) { content += delta.content; onEvento?.({ canal: 'texto', trecho: delta.content }); }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const cur = callsPorIdx.get(idx) || { id: tc.id || '', function: { name: '', arguments: '' } };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.function.name += tc.function.name;
            if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
            callsPorIdx.set(idx, cur);
          }
        }
      };
      res.on('data', (c) => {
        buf += c.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          processar(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      });
      res.on('end', () => {
        if (buf.trim()) processar(buf);
        // Os argumentos seguem em texto: quem interpreta, e percebe o corte, é chamarOpenAI.
        const toolCalls = [...callsPorIdx.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
        const final = {
          choices: [{ finish_reason: doneReason || 'stop', message: { role: 'assistant', content, reasoning_content: thinking, ...(detalhes.length ? { reasoning_details: detalhes } : {}), ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }],
          usage: usage || {},
          ...(erro ? { error: erro } : {}),
        };
        ok({ ok: true, status: res.statusCode, json: async () => final, text: async () => JSON.stringify(final) });
      });
      res.on('error', falha);
    });
    req.on('error', falha);
    if (signal) {
      if (signal.aborted) { req.destroy(signal.reason || new Error('timeout')); return; }
      signal.addEventListener('abort', () => req.destroy(signal.reason || new Error('timeout')), { once: true });
    }
    req.end(body);
  });
}

const ehOpenRouter = (base, localCfg) => localCfg?.nomeProvedor === 'openrouter' || /(^|\.)openrouter\.ai$/i.test((() => { try { return new URL(base).hostname; } catch { return ''; } })());

const RETENTAVEIS = new Set([408, 429, 502, 503]);
const ESPERA_MAX_MS = 60000;

function erroOpenAI(status, mensagem, tipo) {
  const e = new Error(mensagem);
  e.status = status;
  if (tipo) e.tipo = tipo;
  return e;
}

// Erro em HTTP não-2xx. Em 401/403 o corpo não entra na mensagem; só o NOME da variável da chave.
function erroDeHttp(status, txt, localCfg) {
  let tipo = '';
  let msg = '';
  try { const j = JSON.parse(txt); tipo = j?.error?.metadata?.error_type || ''; msg = j?.error?.message || ''; } catch { /* corpo não é JSON */ }
  if (!tipo && status === 429) tipo = 'rate_limit_exceeded';
  if (status === 401 || status === 403) {
    const nome = String(localCfg?.apiKeyEnv || '').trim();
    return erroOpenAI(status, `OpenAI-compatible HTTP ${status}: chave recusada; ${nome ? `confira a variável ${nome}` : 'nenhuma variável de chave (apiKeyEnv) configurada'}`, tipo);
  }
  const prefixo = status === 402 ? 'falta de crédito na conta do provedor (' : '';
  return erroOpenAI(status, `OpenAI-compatible HTTP ${status}: ${prefixo}${(msg || txt).slice(0, 300)}${prefixo ? ')' : ''}`, tipo);
}

// Retry-After (segundos) > X-RateLimit-Reset (ms desde 1970) > null.
function esperaDoServidor(res) {
  const h = (k) => res.headers?.get?.(k);
  const ra = h('retry-after');
  if (ra !== null && ra !== undefined && ra !== '' && Number.isFinite(Number(ra))) return Math.max(0, Number(ra) * 1000);
  const reset = h('x-ratelimit-reset');
  if (reset !== null && reset !== undefined && reset !== '' && Number.isFinite(Number(reset))) return Math.max(0, Number(reset) - Date.now());
  return null;
}

export async function chamarOpenAI({ url, modelo, messages, tools, timeoutMs, fetchFn, opcoes = {}, formato, localCfg = {}, onStream = null, pensar = false }) {
  const base = String(url || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const usarStream = Boolean(onStream) && (!fetchFn || fetchFn.name === 'postarSemTeto');
  const openrouter = ehOpenRouter(base, localCfg);
  // O corpo do provedor entra, mas nunca troca model, messages, tools nem stream.
  const { model: _m, messages: _ms, tools: _t, stream: _s, ...corpoExtra } = localCfg.corpo && typeof localCfg.corpo === 'object' ? localCfg.corpo : {};
  const corpo = {
    ...corpoExtra,
    model: modelo,
    messages: paraMensagensOpenAI(messages, { comDetalhes: openrouter }),
    ...(openrouter && pensar && !formato ? { reasoning: { enabled: true } } : {}),
    stream: usarStream,
    ...(usarStream ? { stream_options: { include_usage: true } } : {}),
    ...(tools?.length ? { tools } : {}),
    ...(opcoes.temperature !== undefined ? { temperature: opcoes.temperature } : {}),
    ...(opcoes.top_p !== undefined ? { top_p: opcoes.top_p } : {}),
    ...(opcoes.num_predict !== undefined ? { max_tokens: opcoes.num_predict } : {}),
    ...(opcoes.presence_penalty !== undefined ? { presence_penalty: opcoes.presence_penalty } : {}),
    ...(formato ? { response_format: { type: 'json_object' } } : {}),
  };

  const endpoint = urlOpenAI(base, 'chat/completions');
  const headers = cabecalhosOpenAI(localCfg, base);
  const inicio = Date.now();
  const prazo = inicio + timeoutMs;
  const pedir = () => {
    const signal = AbortSignal.timeout(Math.max(1, prazo - Date.now()));
    const body = JSON.stringify(corpo);
    return usarStream
      ? postarSseOpenAI(endpoint, { headers, body, signal, onEvento: onStream })
      : fetchFn(endpoint, { method: 'POST', headers, body, signal });
  };
  let res;
  for (let tentativa = 0; ; tentativa++) {
    res = await pedir();
    if (res.ok) break;
    const erro = erroDeHttp(res.status, await res.text().catch(() => ''), localCfg);
    if (!RETENTAVEIS.has(res.status) || tentativa >= 2) throw erro;
    const espera = esperaDoServidor(res) ?? [2000, 8000][tentativa];
    if (espera > ESPERA_MAX_MS) { erro.message += ` (limite de uso só libera às ${new Date(Date.now() + espera).toISOString()})`; throw erro; }
    if (espera >= prazo - Date.now()) throw erro;
    await new Promise((ok) => setTimeout(ok, espera));
  }
  const dados = await res.json();
  const choice = dados?.choices?.[0] || {};
  // Erro escondido em HTTP 200: nunca devolve o texto parcial.
  const escondido = dados?.error || choice.error || (choice.finish_reason === 'error' ? { message: 'finish_reason error' } : null);
  if (escondido) throw erroOpenAI(502, `OpenAI-compatible erro em HTTP 200: ${String(escondido.message || JSON.stringify(escondido)).slice(0, 300)}`, escondido.metadata?.error_type);
  const msg = choice.message || {};
  const { calls: toolCalls, cortada } = normalizarToolCalls(msg.tool_calls, { noLimite: choice.finish_reason === 'length' });
  const usage = dados?.usage || {};
  const durNs = Math.max(1, (Date.now() - inicio) * 1e6);
  return {
    message: {
      role: 'assistant',
      content: String(msg.content || ''),
      ...(msg.reasoning_content || msg.reasoning ? { thinking: String(msg.reasoning_content || msg.reasoning) } : {}),
      ...(toolCalls ? { tool_calls: toolCalls } : {}),
      ...(openrouter && Array.isArray(msg.reasoning_details) && msg.reasoning_details.length ? { reasoning_details: msg.reasoning_details } : {}),
    },
    done_reason: choice.finish_reason || 'stop',
    ...(cortada ? { chamadaCortada: true } : {}),
    prompt_eval_count: Number(usage.prompt_tokens || 0),
    eval_count: Number(usage.completion_tokens || 0),
    ...(Number(usage.cost) > 0 ? { custoUsd: Number(usage.cost) } : {}),
    eval_duration: durNs,
  };
}
