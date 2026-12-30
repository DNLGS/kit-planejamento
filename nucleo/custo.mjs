// Tempo, tokens, custo estimado e reprovações de cada execução de subagente, de todos os projetos, em ~/.kit-agentes/custo.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { INSTALADO } from './config.mjs';
import { travar } from './estado.mjs';
import { anexar } from './melhorias.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const MANTER_BYTES = 2 * 1024 * 1024;
const arquivo = () => path.join(INSTALADO(), 'custo.jsonl');

// Claude, por versão, da mais específica para a mais nova: platform.claude.com/docs/en/about-claude/pricing (29/12/2026).
// Nome sem versão conhecida ("opus") vale a mais nova. "-d(?!d)" separa a versão (5-6) da data (5-20260115).
const PRECOS_CLAUDE = [
  [/(fable|mythos)-5-1/, [10, 50, 0.25]],
  [/(fable|mythos)-5(?!-\d(?!\d))/, [10, 50, 1]],
  [/fable|mythos/, [8, 40, 0.2]],
  [/opus-4(?!-\d)|opus-4-([01](?!\d)|20\d{6})|3-opus/, [15, 75, 1.5]],
  [/opus-4|opus-5(?!-\d(?!\d))/, [5, 25, 0.5]],
  [/opus/, [4, 20, 0.2]],
  [/sonnet-[34]|3-\d-sonnet|3-sonnet/, [3, 15, 0.3]],
  [/sonnet-5(?!-\d(?!\d))/, [2, 10, 0.2]],
  [/sonnet/, [2, 10, 0.1]],
  [/haiku-4/, [1, 5, 0.1]],
  [/haiku-3|3-\d-haiku|3-haiku/, [0.8, 4, 0.08]],
];
// Haiku 5.5: o preço depende do tamanho do pedido inteiro, com o cache.
const precoHaiku = (pedido) => (pedido > 100_000 ? [0.5, 2.5, 0.05] : [0.1, 0.5, 0.01]);
// Gravar cache custa mais que a entrada: 1,25x por 5 minutos, 2x por 1 hora.
const GRAVACAO_5M = 1.25;
const GRAVACAO_1H = 2;

function precoClaude(modelo, pedido) {
  const nome = String(modelo || '').toLowerCase().replace(/\./g, '-');
  if (!/opus|sonnet|haiku|fable|mythos/.test(nome)) return null;
  return PRECOS_CLAUDE.find(([re]) => re.test(nome))?.[1] || precoHaiku(pedido);
}

// Preços de referência por 1 milhão de tokens (USD): [entrada, saída, cacheLeitura].
const PRECOS = [
  [/gemini.*(neon|carbon|pro)|(?:^|[\s()._-])(neon|carbon|argon|orchestrator|pro)(?:$|[\s()._-])/i, [1.25, 10, 0.31]],
  [/flash[_-]?lite|(?:^|[\s()._-])lite(?:$|[\s()._-])/i, [0.075, 0.3, 0.02]],
  [/gemini.*(helium|hydrogen|flash)|(?:^|[\s()._-])(helium|hydrogen|flash)(?:$|[\s()._-])/i, [0.3, 2.5, 0.075]],
  [/gpt-5|o3/i, [2, 8, 0.5]],
  [/gpt-4o/i, [2.5, 10, 1.25]],
  [/deepseek[-_]?flash/i, [0.22, 0.90, 0.005]],
  [/deepseek[-_]?reasoner/i, [0.55, 2.19, 0.14]],
  [/deepseek/i, [0.27, 1.10, 0.07]],
];

// tokens de UM pedido, porque o preço pode depender do tamanho dele; vários → somarUso.
// gravacao: total gravado em cache; gravacao1h: quanto dele é de 1 hora.
export function estimarCustoUsd(modelo, tokens = {}, ia = '') {
  if (ia === 'ollama' || ia === 'local') return 0;
  const entrada = Number(tokens?.entrada || 0);
  const saida = Number(tokens?.saida || 0);
  const cache = Number(tokens?.cache || 0);
  const gravacao = Number(tokens?.gravacao || 0);
  if (!entrada && !saida && !cache && !gravacao) return 0;
  const claude = precoClaude(modelo, entrada + cache + gravacao);
  const preco = claude || PRECOS.find(([re]) => re.test(String(modelo || '')))?.[1];
  if (!preco) return 0;
  const [pIn, pOut, pCache] = preco;
  const hora = Math.min(Number(tokens?.gravacao1h || 0), gravacao);
  const pGravacao = claude ? ((gravacao - hora) * GRAVACAO_5M) + (hora * GRAVACAO_1H) : gravacao;
  return Number((((entrada * pIn) + (saida * pOut) + (cache * pCache) + (pGravacao * pIn)) / 1e6).toFixed(6));
}

// Soma o uso das respostas de um agente: [{ id, modelo, entrada, saida, cache, gravacao, gravacao1h }].
// O mesmo id é a mesma resposta, gravada em mais de uma linha: vale a de maior saída, que é a completa.
export function somarUso(respostas, ia = '') {
  const unicas = new Map();
  for (const [i, r] of respostas.entries()) {
    const chave = r.id || `#${i}`;
    if (!unicas.has(chave) || r.saida >= unicas.get(chave).saida) unicas.set(chave, r);
  }
  const uso = { modelo: respostas.at(-1)?.modelo || '', entrada: 0, saida: 0, cache: 0, gravacao: 0, custoUsd: 0 };
  for (const r of unicas.values()) {
    for (const k of ['entrada', 'saida', 'cache', 'gravacao']) uso[k] += r[k];
    uso.custoUsd += estimarCustoUsd(r.modelo, r, ia);
  }
  uso.custoUsd = Number(uso.custoUsd.toFixed(6));
  return uso.entrada || uso.saida || uso.cache || uso.gravacao ? uso : null;
}

export function rotacionarCusto({ maxBytes = MAX_BYTES, manterBytes = MANTER_BYTES, forcar = false } = {}) {
  const f = arquivo();
  if (!fs.existsSync(f)) return { rotacionado: false, antes: 0, depois: 0, removidas: 0 };
  const antes = fs.statSync(f).size;
  if ((!forcar && antes <= maxBytes) || antes <= manterBytes) return { rotacionado: false, antes, depois: antes, removidas: 0 };
  const soltar = travar(`${f}.lock`, { espera: 1000 });
  if (!soltar) return { rotacionado: false, antes, depois: antes, removidas: 0 };
  try {
    const bruto = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const mantidos = [];
    let bytes = 0;
    for (let i = bruto.length - 1; i >= 0; i--) {
      const tam = Buffer.byteLength(bruto[i], 'utf8') + 1;
      if (mantidos.length && bytes + tam > manterBytes) break;
      mantidos.push(bruto[i]);
      bytes += tam;
    }
    mantidos.reverse();
    const conteudo = mantidos.length ? `${mantidos.join('\n')}\n` : '';
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, conteudo);
    try { fs.renameSync(tmp, f); } catch { fs.writeFileSync(f, conteudo); fs.rmSync(tmp, { force: true }); }
    const depois = Buffer.byteLength(conteudo, 'utf8');
    return { rotacionado: true, antes, depois, removidas: Math.max(0, bruto.length - mantidos.length) };
  } finally {
    soltar();
  }
}

function normalizarTokens(local, uso) {
  const src = uso || local?.tokens;
  if (!src || typeof src !== 'object') return null;
  const entrada = Number(src.entrada ?? src.input ?? src.prompt ?? 0) || 0;
  const saida = Number(src.saida ?? src.output ?? src.completion ?? 0) || 0;
  const cache = Number(src.cache ?? src.cacheRead ?? 0) || 0;
  const gravacao = Number(src.gravacao ?? 0) || 0;
  if (!entrada && !saida && !cache && !gravacao) return null;
  return { entrada, saida, ...(cache ? { cache } : {}), ...(gravacao ? { gravacao } : {}) };
}

// v: agente do estado. Nunca lança: medir não pode atrapalhar o encerramento.
export function registrarExecucao(cfg, v, { veredito, ambiente, local, uso } = {}) {
  if (process.env.KIT_SEM_REGISTRO) return;
  try {
    if (fs.existsSync(arquivo()) && fs.statSync(arquivo()).size > MAX_BYTES) rotacionarCusto();
    const tokens = normalizarTokens(local, uso);
    const modelo = uso?.modelo || local?.modelo || '';
    const iaCusto = uso?.provedor || v.ia;
    const custoUsd = uso?.custoUsd !== undefined ? Number(uso.custoUsd) : (tokens ? estimarCustoUsd(modelo, tokens, iaCusto) : 0);
    const reg = {
      id: v.id, quando: new Date().toISOString(), projeto: path.basename(cfg.principal),
      task: v.task, agente: v.agente, ia: v.ia, ms: Date.now() - v.inicio, veredito, ambiente,
      ...(modelo && { modelo }),
      ...(tokens && { tokens }),
      ...(custoUsd > 0 && { custoUsd }),
    };
    if (local && typeof local === 'object') reg.local = local;
    anexar(arquivo(), reg);
  } catch { /* sem onde registrar */ }
}

// O fim do mesmo agente pode chegar mais de uma vez: vale o último tempo e o último veredito informado.
export function lerExecucoes() {
  const porId = new Map();
  for (const linha of fs.existsSync(arquivo()) ? fs.readFileSync(arquivo(), 'utf8').split('\n') : []) {
    try {
      const x = JSON.parse(linha);
      const antes = porId.get(x.id);
      const mesclado = x.veredito || !antes
        ? { ...x, modelo: x.modelo || antes?.modelo, tokens: x.tokens || antes?.tokens, custoUsd: x.custoUsd ?? antes?.custoUsd }
        : { ...x, veredito: antes.veredito, ambiente: antes.ambiente, modelo: x.modelo || antes.modelo, tokens: x.tokens || antes.tokens, custoUsd: x.custoUsd ?? antes.custoUsd };
      porId.set(x.id, mesclado);
    } catch { /* linha vazia ou cortada */ }
  }
  return [...porId.values()].sort((a, b) => a.quando.localeCompare(b.quando));
}

function somar(mapa, chave, base, x) {
  if (!mapa.has(chave)) mapa.set(chave, { ...base, vezes: 0, ms: 0, reprovacoes: 0, tokensEntrada: 0, tokensSaida: 0, tokensCache: 0, tokensGravacao: 0, custoUsd: 0 });
  const g = mapa.get(chave);
  g.vezes++;
  g.ms += x.ms;
  if (x.tokens) {
    g.tokensEntrada += Number(x.tokens.entrada || 0);
    g.tokensSaida += Number(x.tokens.saida || 0);
    g.tokensCache += Number(x.tokens.cache || 0);
    g.tokensGravacao += Number(x.tokens.gravacao || 0);
  }
  if (Number(x.custoUsd || 0) > 0) g.custoUsd = Number((g.custoUsd + Number(x.custoUsd)).toFixed(6));
  return g;
}

// A reprovação conta para o último programador da task antes dela; falha de ambiente não é culpa de ninguém.
export function custos({ projeto = null, task = '', desde = '' } = {}) {
  const tasks = new Map();
  const agentes = new Map();
  const modelosLocais = new Map();
  const autor = new Map();
  const total = { vezes: 0, ms: 0, reprovacoes: 0, tokensEntrada: 0, tokensSaida: 0, tokensCache: 0, tokensGravacao: 0, custoUsd: 0 };
  const filtradas = lerExecucoes().filter((e) => (!projeto || e.projeto === projeto) && (!task || e.task === task) && (!desde || e.quando >= desde));
  for (const x of filtradas) {
    total.vezes++;
    total.ms += x.ms;
    total.tokensEntrada += Number(x.tokens?.entrada || 0);
    total.tokensSaida += Number(x.tokens?.saida || 0);
    total.tokensCache += Number(x.tokens?.cache || 0);
    total.tokensGravacao += Number(x.tokens?.gravacao || 0);
    if (Number(x.custoUsd || 0) > 0) total.custoUsd = Number((total.custoUsd + Number(x.custoUsd)).toFixed(6));

    const a = somar(agentes, `${x.agente}|${x.ia}`, { agente: x.agente, ia: x.ia }, x);
    if (x.local?.modelo) {
      const ml = somar(modelosLocais, `${x.local.modelo}|${x.agente}`, { modelo: x.local.modelo, agente: x.agente, fallbacks: 0, passos: 0, picoContexto: 0 }, x);
      if (x.local.usouFallback) ml.fallbacks++;
      ml.passos += Number(x.local.passos || 0);
      if (Number(x.local.picoContexto || 0) > ml.picoContexto) ml.picoContexto = Number(x.local.picoContexto);
    }
    if (!x.task) continue;
    const k = `${x.projeto}|${x.task}`;
    const t = somar(tasks, k, { projeto: x.projeto, task: x.task, agentes: new Map() }, x);
    somar(t.agentes, x.agente, { agente: x.agente }, x);
    if (!['leitor', 'testador', 'revisor', 'verificador', 'construtor', 'planejador', 'escriba'].includes(x.agente)) autor.set(k, a);
    if (x.veredito !== 'REPROVADO' || x.ambiente) continue;
    t.reprovacoes++;
    total.reprovacoes++;
    if (autor.has(k)) autor.get(k).reprovacoes++;
  }
  const pior = (a, b) => b.reprovacoes - a.reprovacoes || b.ms - a.ms;
  return {
    total,
    tasks: [...tasks.values()].map((t) => ({ ...t, agentes: [...t.agentes.values()] })).sort(pior),
    agentes: [...agentes.values()].sort(pior),
    locais: [...modelosLocais.values()].sort(pior),
  };
}

export const custoDesde = (projeto, desde) => custos({ projeto, desde }).total.custoUsd;
