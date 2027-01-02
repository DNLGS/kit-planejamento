// Tokens e custo estimado da sessão principal do Claude Code, lidos das transcrições que ele guarda. Os subagentes já são medidos em custo.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { CASA } from './config.mjs';
import { estimarCustoUsd } from './custo.mjs';

// A partir daqui a conversa pesa: o mesmo ponto do aviso de contexto (limites.alertaContexto).
const CONTEXTO_ALTO = 100_000;

const pastaProjetos = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(CASA(), '.claude'), 'projects');
// O Claude Code nomeia a pasta pelo caminho do projeto, com hífen no lugar do que não é letra nem número.
const codificar = (raiz) => path.resolve(raiz).replace(/[^a-z0-9]/gi, '-').toLowerCase();

// Pastas do projeto e das worktrees dele. Vizinho de nome parecido ("loja-2") fica fora.
function pastasDe(raizes) {
  const base = pastaProjetos();
  if (!fs.existsSync(base)) return [];
  const nomes = raizes.map(codificar);
  return fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    .filter((d) => nomes.some((n) => [n, `${n}--worktrees-`, `${n}--claude-worktrees-`].some((x, i) => (i ? d.toLowerCase().startsWith(x) : d.toLowerCase() === x))))
    .map((d) => path.join(base, d));
}

function respostasDe(arquivo) {
  const r = [];
  let texto = '';
  try { texto = fs.readFileSync(arquivo, 'utf8'); } catch { return r; }
  for (const linha of texto.split('\n')) {
    if (!linha.includes('"usage"')) continue;
    let x;
    try { x = JSON.parse(linha); } catch { continue; }
    const m = x.message;
    if (x.type !== 'assistant' || !m?.usage || !m.id || !m.model || m.model.startsWith('<')) continue;
    const u = m.usage;
    r.push({
      id: m.id, modelo: m.model, quando: String(x.timestamp || ''),
      entrada: Number(u.input_tokens || 0),
      saida: Number(u.output_tokens || 0),
      cache: Number(u.cache_read_input_tokens || 0),
      gravacao: Number(u.cache_creation_input_tokens || 0),
      gravacao1h: Number(u.cache_creation?.ephemeral_1h_input_tokens || 0),
    });
  }
  return r;
}

// null quando não há transcrição: outra IA, projeto novo ou histórico já apagado pelo Claude Code.
export function custoSessoes(raizes) {
  const unicas = new Map();
  let conversas = 0;
  for (const pasta of pastasDe(raizes)) {
    for (const f of fs.readdirSync(pasta).filter((n) => n.endsWith('.jsonl'))) {
      const respostas = respostasDe(path.join(pasta, f));
      if (respostas.length) conversas++;
      // A resposta ocupa várias linhas, e conversa retomada copia as antigas: vale uma vez, a de maior saída.
      for (const r of respostas) if (!unicas.has(r.id) || r.saida >= unicas.get(r.id).saida) unicas.set(r.id, r);
    }
  }
  if (!unicas.size) return null;
  const total = { conversas, respostas: unicas.size, custoUsd: 0, desde: '', altas: { respostas: 0, custoUsd: 0 } };
  const modelos = new Map();
  for (const r of unicas.values()) {
    const usd = estimarCustoUsd(r.modelo, r, 'claude');
    const contexto = r.entrada + r.cache + r.gravacao;
    const m = modelos.get(r.modelo) || { modelo: r.modelo, respostas: 0, contexto: 0, custoUsd: 0 };
    modelos.set(r.modelo, m);
    m.respostas++;
    m.contexto += contexto;
    m.custoUsd += usd;
    total.custoUsd += usd;
    if (contexto >= CONTEXTO_ALTO) { total.altas.respostas++; total.altas.custoUsd += usd; }
    if (r.quando && (!total.desde || r.quando < total.desde)) total.desde = r.quando;
  }
  return {
    ...total,
    modelos: [...modelos.values()].sort((a, b) => b.custoUsd - a.custoUsd)
      .map(({ contexto, ...m }) => ({ ...m, contextoMedio: Math.round(contexto / m.respostas) })),
  };
}
