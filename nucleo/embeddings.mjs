// Busca semântica opcional (opt-in) com embeddings locais (Ollama /api/embed ou OpenAI /v1/embeddings) e cache em disco.
// Combina com BM25 via Reciprocal Rank Fusion (RRF). Se o servidor estiver offline, cai silenciosamente para BM25 puro.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buscar } from './aprendizados.mjs';
import { INSTALADO } from './config.mjs';

const MAX_CACHE = 2000;
const arquivoCache = () => path.join(INSTALADO(), 'embeddings.json');

function lerCache() {
  try {
    const v = JSON.parse(fs.readFileSync(arquivoCache(), 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function gravarCache(mapa) {
  try {
    const entradas = Object.entries(mapa);
    const cortado = entradas.length > MAX_CACHE ? Object.fromEntries(entradas.slice(-MAX_CACHE)) : mapa;
    const f = arquivoCache();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(cortado));
  } catch { /* cache não pode derrubar busca */ }
}

const chaveDe = (modelo, texto) => createHash('sha1').update(`${modelo}|${texto}`).digest('hex').slice(0, 16);

export function similaridadeCosseno(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

async function pedirVetores(cfg, textos, fetchFn) {
  const modelo = cfg.conhecimento?.modeloEmbedding || 'nomic-embed-text';
  const timeoutMs = Number(cfg.conhecimento?.timeoutMs) || 2500;
  const base = String(cfg.local?.url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const provedor = String(cfg.local?.provedor || 'ollama').toLowerCase();
  const headers = { 'content-type': 'application/json' };
  const envChave = cfg.local?.apiKeyEnv ? process.env[cfg.local.apiKeyEnv] : '';
  if (envChave) headers.authorization = `Bearer ${envChave}`;

  if (provedor === 'openai') {
    const r = await fetchFn(`${base}/v1/embeddings`, {
      method: 'POST', headers,
      body: JSON.stringify({ model: modelo, input: textos }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const dados = Array.isArray(j?.data) ? j.data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding) : null;
    return dados && dados.length === textos.length ? dados : null;
  }

  const r = await fetchFn(`${base}/api/embed`, {
    method: 'POST', headers,
    body: JSON.stringify({ model: modelo, input: textos }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) return null;
  const j = await r.json();
  if (Array.isArray(j?.embeddings) && j.embeddings.length === textos.length) return j.embeddings;
  if (Array.isArray(j?.embedding) && textos.length === 1) return [j.embedding];
  return null;
}

export async function buscarHibrido(cfg, consulta, blocos, k = 3, { amplo = false, fetchFn = fetch } = {}) {
  const bm25 = buscar(consulta, blocos, Math.max(k * 3, 10), { amplo });
  if (!cfg?.conhecimento?.buscaSemantica || !blocos?.length) return bm25.slice(0, k);

  try {
    const modelo = cfg.conhecimento.modeloEmbedding || 'nomic-embed-text';
    const cache = lerCache();
    let mudouCache = false;

    const textosBloco = blocos.map((b) => String(b.texto || '').slice(0, 1500));
    const chaves = textosBloco.map((t) => chaveDe(modelo, t));
    const faltamIdx = [];
    for (let i = 0; i < chaves.length; i++) if (!Array.isArray(cache[chaves[i]])) faltamIdx.push(i);

    const textosPedir = [String(consulta || '').slice(0, 1500), ...faltamIdx.map((i) => textosBloco[i])];
    const vetores = await pedirVetores(cfg, textosPedir, fetchFn);
    if (!vetores || !Array.isArray(vetores[0])) return bm25.slice(0, k);

    const vConsulta = vetores[0];
    for (let j = 0; j < faltamIdx.length; j++) {
      const idx = faltamIdx[j];
      const v = vetores[j + 1];
      if (Array.isArray(v)) {
        cache[chaves[idx]] = v;
        mudouCache = true;
      }
    }
    if (mudouCache) gravarCache(cache);

    const sem = blocos.map((b, i) => ({ bloco: b, cos: similaridadeCosseno(vConsulta, cache[chaves[i]]) }))
      .filter((x) => x.cos >= 0.45)
      .sort((a, b) => b.cos - a.cos);

    // Reciprocal Rank Fusion (RRF): combina ranking lexical (BM25) + semântico (cosseno).
    const rrf = new Map();
    const somar = (bloco, peso) => rrf.set(bloco, (rrf.get(bloco) || 0) + peso);
    bm25.forEach((b, rank) => somar(b, 1 / (60 + rank + 1)));
    sem.forEach((x, rank) => somar(x.bloco, 1 / (60 + rank + 1)));

    return [...rrf.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, k)
      .map(([bloco, score]) => ({ ...bloco, score }));
  } catch {
    return bm25.slice(0, k);
  }
}
