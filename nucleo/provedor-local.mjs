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
  return {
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

export function cabecalhosOpenAI(localCfg = {}) {
  const h = { 'content-type': 'application/json' };
  const nomeEnv = String(localCfg.apiKeyEnv || '').trim();
  const chave = nomeEnv ? process.env[nomeEnv] : '';
  if (chave) h.authorization = `Bearer ${chave}`;
  return h;
}

export async function statusOpenAI(url = 'http://127.0.0.1:8080', { fetchFn = fetch, timeoutMs = 5000, localCfg = {} } = {}) {
  const base = String(url || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  try {
    const res = await fetchFn(`${base}/v1/models`, { headers: cabecalhosOpenAI(localCfg), signal: AbortSignal.timeout(timeoutMs) });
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

// Converte histórico do formato Ollama para o formato OpenAI Chat Completions.
function paraMensagensOpenAI(messages) {
  const out = [];
  let ultimoCallId = '';
  let seq = 0;
  for (const m of messages || []) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const calls = m.tool_calls.map((tc) => {
        const id = tc.id || `call_${++seq}`;
        ultimoCallId = id;
        const args = typeof tc.function?.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments || {});
        return { id, type: 'function', function: { name: tc.function?.name || '', arguments: args } };
      });
      out.push({ role: 'assistant', content: m.content ?? null, tool_calls: calls });
      continue;
    }
    if (m.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: m.tool_call_id || ultimoCallId || `call_${++seq}`,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
      });
      continue;
    }
    out.push({ role: m.role, content: String(m.content ?? '') });
  }
  return out;
}

function normalizarToolCalls(calls) {
  if (!Array.isArray(calls) || !calls.length) return undefined;
  return calls.map((tc) => {
    let args = tc.function?.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args || '{}'); } catch { args = {}; }
    }
    return { id: tc.id, function: { name: tc.function?.name || '', arguments: args || {} } };
  });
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
        res.on('end', () => ok({ ok: false, status: res.statusCode, text: async () => Buffer.concat(partes).toString('utf8') }));
        return;
      }
      let buf = '';
      let content = '';
      let thinking = '';
      let doneReason = '';
      let usage = null;
      const callsPorIdx = new Map();
      const processar = (linha) => {
        const l = linha.trim();
        if (!l.startsWith('data:')) return;
        const payload = l.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        let d;
        try { d = JSON.parse(payload); } catch { return; }
        if (d.usage) usage = d.usage;
        const ch = d.choices?.[0];
        if (!ch) return;
        if (ch.finish_reason) doneReason = ch.finish_reason;
        const delta = ch.delta || {};
        const pens = delta.reasoning_content ?? delta.reasoning;
        if (pens) { thinking += pens; onEvento?.('pensamento', pens); }
        if (delta.content) { content += delta.content; onEvento?.('texto', delta.content); }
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
        const toolCalls = normalizarToolCalls([...callsPorIdx.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v));
        const final = {
          choices: [{ finish_reason: doneReason || 'stop', message: { role: 'assistant', content, reasoning_content: thinking, ...(toolCalls ? { tool_calls: toolCalls } : {}) } }],
          usage: usage || {},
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

export async function chamarOpenAI({ url, modelo, messages, tools, timeoutMs, fetchFn, opcoes = {}, formato, localCfg = {}, onStream = null }) {
  const base = String(url || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const usarStream = Boolean(onStream) && (!fetchFn || fetchFn.name === 'postarSemTeto');
  const corpo = {
    model: modelo,
    messages: paraMensagensOpenAI(messages),
    stream: usarStream,
    ...(usarStream ? { stream_options: { include_usage: true } } : {}),
    ...(tools?.length ? { tools } : {}),
    ...(opcoes.temperature !== undefined ? { temperature: opcoes.temperature } : {}),
    ...(opcoes.top_p !== undefined ? { top_p: opcoes.top_p } : {}),
    ...(opcoes.num_predict !== undefined ? { max_tokens: opcoes.num_predict } : {}),
    ...(opcoes.presence_penalty !== undefined ? { presence_penalty: opcoes.presence_penalty } : {}),
    ...(formato ? { response_format: { type: 'json_object' } } : {}),
  };

  const inicio = Date.now();
  const res = usarStream
    ? await postarSseOpenAI(`${base}/v1/chat/completions`, {
      headers: cabecalhosOpenAI(localCfg),
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(timeoutMs),
      onEvento: onStream,
    })
    : await fetchFn(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: cabecalhosOpenAI(localCfg),
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(timeoutMs),
    });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`OpenAI-compatible HTTP ${res.status}: ${txt.slice(0, 300)}`);
  }
  const dados = await res.json();
  const choice = dados?.choices?.[0] || {};
  const msg = choice.message || {};
  const toolCalls = normalizarToolCalls(msg.tool_calls);
  const usage = dados?.usage || {};
  const durNs = Math.max(1, (Date.now() - inicio) * 1e6);
  return {
    message: {
      role: 'assistant',
      content: String(msg.content || ''),
      ...(msg.reasoning_content || msg.reasoning ? { thinking: String(msg.reasoning_content || msg.reasoning) } : {}),
      ...(toolCalls ? { tool_calls: toolCalls } : {}),
    },
    done_reason: choice.finish_reason || 'stop',
    prompt_eval_count: Number(usage.prompt_tokens || 0),
    eval_count: Number(usage.completion_tokens || 0),
    eval_duration: durNs,
  };
}
