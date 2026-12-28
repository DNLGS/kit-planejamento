// Modelos que cada IA aceita de verdade, para não gravar combinação que não existe.
import { execSync } from 'node:child_process';
import { lerModelo } from '../nucleo/config.mjs';

const CLAUDE = /^(haiku|sonnet|opus|fable|inherit|claude-[\w.-]+)$/;
export const ESFORCOS_CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
export const ESFORCOS_ANTIGRAVITY = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
export const ANTIGRAVITY_PRESET = /^(inherit|flash_lite|flash|pro)$/;
export const ANTIGRAVITY_EXPLICITO = /^(?:(?:Gemini|Claude)\s+[\w.-]+(?:\s+[\w.-]+)*\s+\((?:Low|Medium|High|XHigh)\)|Orchestrator\s+\([\w.-]+\))$/;
const ANTIGRAVITY_CLI = /^(?:gemini|claude)-[\w.-]+$/;

let cache;
export function doOpencode() {
  if (cache) return cache;
  const ler = () => JSON.parse(execSync('opencode api get /api/model', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000, maxBuffer: 50e6, windowsHide: true })).data || [];
  let dados = ler();
  if (!dados.length) dados = ler(); // o servidor carrega a lista na primeira chamada
  cache = dados.filter((m) => m.enabled !== false).map((m) => {
    const custo = Array.isArray(m.cost) ? m.cost[0] : m.cost;
    return { id: `${m.providerID}/${m.id}`, familia: String(m.family || m.id).split('-')[0], entrada: custo?.input, saida: custo?.output, esforcos: (m.variants || []).map((v) => v.id) };
  }).sort((a, b) => (a.saida ?? 0) - (b.saida ?? 0));
  return cache;
}

// Devolve { erro } ou { avisos }.
export function conferirModelo(ia, papel, valor, atuais = {}) {
  const { modelo, esforco } = lerModelo(valor) || {};
  if (!modelo) return { erro: 'use modelo#esforço, por exemplo sonnet#medium' };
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
  const lista = doOpencode();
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
