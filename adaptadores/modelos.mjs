// Modelos que cada IA aceita de verdade, para não gravar combinação que não existe.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { INSTALADO, lerModelo } from '../nucleo/config.mjs';

const CLAUDE = /^(haiku|sonnet|opus|fable|inherit|claude-[\w.-]+)$/;
export const ESFORCOS_CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
export const ESFORCOS_ANTIGRAVITY = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
export const ANTIGRAVITY_PRESET = /^(inherit|flash_lite|flash|pro)$/;
export const ANTIGRAVITY_EXPLICITO = /^(?:(?:Gemini|Claude)\s+[\w.-]+(?:\s+[\w.-]+)*\s+\((?:Low|Medium|High|XHigh)\)|Orchestrator\s+\([\w.-]+\))$/;
const ANTIGRAVITY_CLI = /^(?:gemini|claude)-[\w.-]+$/;

const PRESET_LITE = /(?:^|[\s()._-])(lite|haiku)(?:$|[\s()._-])/i;
const PRESET_FLASH = /(?:^|[\s()._-])(helium|hydrogen|sonnet|flash)(?:$|[\s()._-])/i;
const PRESET_PRO = /(?:^|[\s()._-])(neon|carbon|argon|opus|orchestrator|pro)(?:$|[\s()._-])/i;
const EH_CLAUDE_AGY = /\b(claude|sonnet|opus|haiku|fable)\b/i;
const EH_GEMINI_AGY = /\b(gemini|neon|carbon|helium|hydrogen|argon|orchestrator)\b/i;

export function mapearPresetAntigravity(modelo) {
  const s = String(modelo || '').trim();
  if (!s || s === 'inherit') return '';
  if (ANTIGRAVITY_PRESET.test(s)) return s;
  if (PRESET_LITE.test(s)) return 'flash_lite';
  if (PRESET_FLASH.test(s)) return 'flash';
  if (PRESET_PRO.test(s)) return 'pro';
  return '';
}

// No Antigravity, quando a sessão pai está em Claude (ou família incompatível), invoke_subagent
// aceita só presets (inherit/flash_lite/flash/pro) e rejeita nomes explícitos como "Gemini Carbon (High)".
export function modeloSubagenteAntigravity(modeloCfg, modeloPai = '') {
  const cfg = lerModelo(String(modeloCfg || '').trim())?.modelo || '';
  if (!cfg || cfg === 'inherit') return '';
  if (ANTIGRAVITY_PRESET.test(cfg)) return cfg;
  const pai = String(modeloPai || '').trim();
  const paiClaude = EH_CLAUDE_AGY.test(pai);
  const paiGemini = !paiClaude && EH_GEMINI_AGY.test(pai);
  const cfgClaude = /^claude\b/i.test(cfg);
  if (!ANTIGRAVITY_EXPLICITO.test(cfg) || paiClaude || (paiGemini && cfgClaude)) {
    return mapearPresetAntigravity(cfg);
  }
  return cfg;
}

const TTL_OPENCODE_MS = 60000;
let cache;
export function limparCacheOpencode() { cache = null; }

function esperarSincrono(ms) {
  if (ms <= 0) return;
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* sem espera */ }
}

export function doOpencode({ ttlMs = TTL_OPENCODE_MS, executar = execSync, pausaMs = 500, tentativas = 3 } = {}) {
  const pasta = INSTALADO();
  if (ttlMs > 0 && cache && cache.pasta === pasta && Date.now() - cache.quando < ttlMs) return cache.lista;
  const arqCache = path.join(pasta, 'opencode-modelos.cache.json');
  if (ttlMs > 0) {
    try {
      const salvo = JSON.parse(fs.readFileSync(arqCache, 'utf8'));
      if (Array.isArray(salvo?.modelos) && salvo.modelos.length && Date.now() - Number(salvo.quando || 0) < ttlMs) {
        cache = { pasta, quando: salvo.quando, lista: salvo.modelos };
        return salvo.modelos;
      }
    } catch { /* sem cache em disco ou inválido */ }
  }
  const ler = () => JSON.parse(executar('opencode api get /api/model', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000, maxBuffer: 50e6, windowsHide: true })).data || [];
  let dados = [];
  let ultimoErro = null;
  const maxTentativas = Math.max(1, tentativas);
  for (let i = 0; i < maxTentativas; i++) {
    try {
      dados = ler();
      ultimoErro = null;
      if (dados.length) break;
    } catch (e) {
      ultimoErro = e;
    }
    if (i + 1 < maxTentativas) esperarSincrono(pausaMs);
  }
  if (ultimoErro && !dados.length) throw ultimoErro;
  const lista = dados.filter((m) => m.enabled !== false).map((m) => {
    const custo = Array.isArray(m.cost) ? m.cost[0] : m.cost;
    return { id: `${m.providerID}/${m.id}`, familia: String(m.family || m.id).split('-')[0], entrada: custo?.input, saida: custo?.output, esforcos: (m.variants || []).map((v) => v.id) };
  }).sort((a, b) => (a.saida ?? 0) - (b.saida ?? 0));
  if (lista.length) {
    const quando = Date.now();
    cache = { pasta, quando, lista };
    if (ttlMs > 0) {
      try {
        fs.mkdirSync(path.dirname(arqCache), { recursive: true });
        fs.writeFileSync(arqCache, JSON.stringify({ quando, modelos: lista }));
      } catch { /* cache em disco é opcional */ }
    }
  }
  return lista;
}

// Devolve { erro } ou { avisos }.
export function conferirModelo(ia, papel, valor, atuais = {}) {
  const { modelo, esforco } = lerModelo(valor) || {};
  if (!modelo) return { erro: 'use modelo#esforço, por exemplo sonnet#medium' };
  if (papel === 'revisar.leve' && modelo === 'inherit') return { erro: '"revisar.leve" precisa de um modelo; para voltar a usar o de revisar, use -' };
  if (ia === 'claude') {
    if (!CLAUDE.test(modelo)) return { erro: `modelo "${modelo}" não existe no Claude Code. Use haiku, sonnet, opus, fable ou claude-...` };
    if (esforco && !ESFORCOS_CLAUDE.includes(esforco)) return { erro: `esforço "${esforco}" não existe. Use ${ESFORCOS_CLAUDE.join(', ')}` };
    const avisos = papel === 'orquestrar' ? ['no Claude Code, o orquestrador interativo é a própria sessão; este valor vale para as sessões abertas por "rodar"'] : [];
    return { avisos };
  }
  if (ia === 'antigravity') {
    if (papel === 'orquestrar') {
      if (!ANTIGRAVITY_EXPLICITO.test(modelo) && !ANTIGRAVITY_CLI.test(modelo)) {
        return { erro: `modelo "${modelo}" inválido para orquestrar no Antigravity. Use nome com nível de pensamento (ex.: "Gemini Helium (Low)") ou id do CLI (ex.: gemini-helium-low#low)` };
      }
      if (esforco && !ESFORCOS_ANTIGRAVITY.includes(esforco)) return { erro: `esforço "${esforco}" não existe no Antigravity. Use ${ESFORCOS_ANTIGRAVITY.join(', ')}` };
      return { avisos: ['no Antigravity, o orquestrador interativo é a própria sessão (troque com /model ou /effort); este valor vale para as sessões abertas por "rodar"'] };
    }
    if (!ANTIGRAVITY_PRESET.test(modelo) && !ANTIGRAVITY_EXPLICITO.test(modelo)) {
      return { erro: `modelo "${modelo}" inválido no Antigravity. Use inherit, flash_lite, flash, pro ou nome com nível de pensamento (ex.: "Gemini Helium (Low)", "Gemini Neon (Low)")` };
    }
    if (esforco) return { erro: 'no Antigravity o nível de pensamento do subagente vai no nome do modelo (ex.: "Gemini Helium (Low)"), ou use inherit, flash_lite, flash, pro' };
    return { avisos: [] };
  }
  if (papel === 'revisar.leve') return { erro: 'no OpenCode o modelo é fixo no agente: "revisar.leve" só vale em claude e antigravity' };
  const lista = doOpencode();
  if (!lista.length) return { erro: 'não consegui obter a lista de modelos do OpenCode (veio vazia). Tente de novo em alguns segundos' };
  const m = lista.find((x) => x.id === modelo);
  if (!m) return { erro: `modelo "${modelo}" não existe no seu OpenCode. Veja: modelos ${modelo.split('/').pop().split('-')[0]}` };
  if (esforco && !m.esforcos.includes(esforco)) return { erro: `${modelo} aceita esforço: ${m.esforcos.join(', ') || 'nenhum'}` };
  const avisos = [];
  if (/free|contributor/i.test(modelo) || m.saida === 0) avisos.push(`${modelo} é gratuito: confira a política de dados do fornecedor antes de mandar código fiscal ou de cliente`);
  const par = { programar: 'revisar', 'programar.forte': 'revisar', revisar: 'programar' }[papel];
  const outro = par && atuais[par] && lista.find((x) => x.id === lerModelo(atuais[par]).modelo);
  if (outro && outro.familia === m.familia) avisos.push(`${papel} e ${par} usam a mesma família (${m.familia}): tendem a errar nos mesmos pontos`);
  return { avisos };
}
