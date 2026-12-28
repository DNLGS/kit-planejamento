// Stream leve de atividade de todos os modelos (nuvem e local) em ~/.kit-agentes/atividade.jsonl.
// Nunca lança, nunca entra em prompt e respeita KIT_SEM_REGISTRO: observar não pode atrapalhar nem gastar tokens.
import fs from 'node:fs';
import path from 'node:path';
import { barras } from './caminhos.mjs';
import { INSTALADO } from './config.mjs';
import { mascarar } from './seguranca.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
const MANTER_BYTES = 1024 * 1024;
const SENHA = /(\s-{1,2}(?:pas(?:s(?:word)?)?|pwd)[\s=]+)\S+/gi;
const SENHA_CURTA = /(\s-p[\s=]*)\S+/gi;
const USA_SENHA_CURTA = /\b(sqlcmd|bcp|osql|isql|gbak|gfix|mysql\w*|mariadb[\w-]*|sshpass|plink|pscp|psftp|docker\s+login|7za?|rar|unrar)\b/i;

export const arquivoAtividade = () => path.join(INSTALADO(), 'atividade.jsonl');
export const arquivoProjetos = () => path.join(INSTALADO(), 'projetos.json');
export const arquivoPainel = () => path.join(INSTALADO(), 'painel.json');

export function sanitizar(texto, max = 400, { preservarQuebras = false } = {}) {
  const bruto = String(texto ?? '');
  if (!bruto) return '';
  let limpo = mascarar(bruto).replace(SENHA, '$1[REDACTED]');
  if (USA_SENHA_CURTA.test(limpo)) limpo = limpo.replace(SENHA_CURTA, '$1[REDACTED]');
  if (!preservarQuebras) limpo = limpo.replace(/\s+/g, ' ').trim();
  return limpo.length > max ? limpo.slice(0, max) : limpo;
}

function limparExtra(extra) {
  if (!extra || typeof extra !== 'object') return undefined;
  const r = {};
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'string') r[k] = sanitizar(v, k === 'trecho' ? 1200 : 300, { preservarQuebras: k === 'trecho' });
    else if (typeof v === 'number' || typeof v === 'boolean') r[k] = v;
    else if (Array.isArray(v)) r[k] = v.slice(0, 20).map((x) => (typeof x === 'string' ? sanitizar(x, 160) : x));
  }
  return Object.keys(r).length ? r : undefined;
}

const projetosVistos = new Map();

export function registrarProjeto(cfg) {
  if (process.env.KIT_SEM_REGISTRO) return;
  const raiz = cfg?.principal || cfg?.raiz;
  if (!raiz || !cfg?.ativo) return;
  const agora = Date.now();
  const chave = `${INSTALADO()}|${raiz}`;
  if (agora - (projetosVistos.get(chave) || 0) < 60_000) return;
  projetosVistos.set(chave, agora);
  try {
    const f = arquivoProjetos();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    let mapa = {};
    try { mapa = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch { mapa = {}; }
    const norm = barras(raiz);
    mapa[norm] = { nome: path.basename(raiz), raiz: norm, vistoEm: agora };
    // Limita a 50 projetos mais recentes.
    const entradas = Object.entries(mapa).sort((a, b) => (b[1]?.vistoEm || 0) - (a[1]?.vistoEm || 0)).slice(0, 50);
    fs.writeFileSync(f, JSON.stringify(Object.fromEntries(entradas), null, 2));
  } catch { /* nunca derruba o chamador */ }
}

export function listarProjetos(raizAtual = '') {
  let mapa = {};
  try { mapa = JSON.parse(fs.readFileSync(arquivoProjetos(), 'utf8')) || {}; } catch { mapa = {}; }
  const lista = Object.values(mapa).filter((p) => p?.raiz && fs.existsSync(p.raiz));
  if (raizAtual && fs.existsSync(raizAtual)) {
    const norm = barras(raizAtual);
    if (!lista.some((p) => p.raiz.toLowerCase() === norm.toLowerCase())) {
      lista.unshift({ nome: path.basename(raizAtual), raiz: norm, vistoEm: Date.now() });
    }
  }
  return lista.sort((a, b) => (b.vistoEm || 0) - (a.vistoEm || 0));
}

export function rotacionarAtividade({ maxBytes = MAX_BYTES, manterBytes = MANTER_BYTES, forcar = false } = {}) {
  const f = arquivoAtividade();
  if (!fs.existsSync(f)) return { rotacionado: false, antes: 0, depois: 0 };
  try {
    const st = fs.statSync(f);
    if (!forcar && st.size <= maxBytes) return { rotacionado: false, antes: st.size, depois: st.size };
    if (st.size <= manterBytes) return { rotacionado: false, antes: st.size, depois: st.size };
    const fd = fs.openSync(f, 'r');
    try {
      const inicio = Math.max(0, st.size - manterBytes);
      const buf = Buffer.alloc(st.size - inicio);
      fs.readSync(fd, buf, 0, buf.length, inicio);
      const primeiraQuebra = buf.indexOf(10);
      const corte = primeiraQuebra >= 0 ? buf.subarray(primeiraQuebra + 1) : buf;
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, corte);
      try { fs.renameSync(tmp, f); } catch { fs.writeFileSync(f, corte); fs.rmSync(tmp, { force: true }); }
      return { rotacionado: true, antes: st.size, depois: corte.length };
    } finally {
      fs.closeSync(fd);
    }
  } catch { /* outro processo pode ter rotacionado */ return { rotacionado: false, antes: 0, depois: 0 }; }
}

const rotacionarSeGrande = () => rotacionarAtividade();

let escritas = 0;

// Grava 1 evento no stream global. Nunca lança e nunca espera trava longa.
export function registrarAtividade(cfg, { tipo, ia = '', agente = '', agenteId = '', task = '', detalhe = '', extra = null } = {}) {
  if (process.env.KIT_SEM_REGISTRO || !tipo) return false;
  try {
    const raiz = cfg?.principal || cfg?.raiz || '';
    const projeto = raiz ? path.basename(raiz) : '';
    const item = {
      quando: new Date().toISOString(),
      ts: Date.now(),
      projeto,
      ...(raiz && { raiz: barras(raiz) }),
      ...(ia && { ia }),
      ...(agente && { agente }),
      ...(agenteId && { agenteId }),
      ...(task && { task }),
      tipo,
      ...(detalhe && { detalhe: sanitizar(detalhe, 400) }),
    };
    const limpo = limparExtra(extra);
    if (limpo) item.extra = limpo;
    const f = arquivoAtividade();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, `${JSON.stringify(item)}\n`);
    if (++escritas % 200 === 0) rotacionarSeGrande(f);
    if (cfg?.ativo) registrarProjeto(cfg);
    return true;
  } catch {
    return false;
  }
}

export function lerAtividades({ limite = 300, projeto = '', semStream = false, desdeTs = 0 } = {}) {
  const f = arquivoAtividade();
  if (!fs.existsSync(f)) return [];
  try {
    const st = fs.statSync(f);
    // Lê no máximo os últimos 512 KB para resposta instantânea mesmo com arquivo grande.
    const lerBytes = Math.min(st.size, 512 * 1024);
    const fd = fs.openSync(f, 'r');
    let texto = '';
    try {
      const buf = Buffer.alloc(lerBytes);
      fs.readSync(fd, buf, 0, lerBytes, st.size - lerBytes);
      texto = buf.toString('utf8');
      if (st.size > lerBytes) {
        const i = texto.indexOf('\n');
        if (i >= 0) texto = texto.slice(i + 1);
      }
    } finally {
      fs.closeSync(fd);
    }
    const itens = [];
    for (const linha of texto.split('\n')) {
      if (!linha.trim()) continue;
      try {
        const x = JSON.parse(linha);
        if (projeto && x.projeto !== projeto) continue;
        if (semStream && x.tipo === 'stream') continue;
        if (desdeTs && (x.ts || 0) <= desdeTs) continue;
        itens.push(x);
      } catch { /* linha parcial durante append simultâneo */ }
    }
    return itens.slice(-limite);
  } catch {
    return [];
  }
}

function pidVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export function marcarPainel(porta) {
  const f = arquivoPainel();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ pid: process.pid, porta, desde: Date.now() }));
}

export function desmarcarPainel() {
  try {
    const f = arquivoPainel();
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (d?.pid === process.pid) fs.rmSync(f, { force: true });
  } catch { /* já removido */ }
}

let cachePainel = { em: 0, casa: '', ativo: false };

// True apenas quando o servidor local do painel está aberto nesta máquina (cache de 1s).
export function painelAtivo({ forcar = false } = {}) {
  const agora = Date.now();
  const casa = INSTALADO();
  if (!forcar && cachePainel.casa === casa && agora - cachePainel.em < 1000) return cachePainel.ativo;
  let ativo = false;
  try {
    const d = JSON.parse(fs.readFileSync(arquivoPainel(), 'utf8'));
    ativo = pidVivo(d?.pid);
    if (!ativo) fs.rmSync(arquivoPainel(), { force: true });
  } catch {
    ativo = false;
  }
  cachePainel = { em: agora, casa, ativo };
  return ativo;
}
