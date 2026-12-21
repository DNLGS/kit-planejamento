// Aprendizados: agente só escreve "ANOTAR: ...", o hook põe na fila, o escriba organiza, o usuário aprova.
// Só o que foi aprovado volta como contexto.
import fs from 'node:fs';
import path from 'node:path';
import { garantirPasta } from './estado.mjs';
import { mascarar } from './seguranca.mjs';

const LINHA = /^\s*(?:[-*]\s*)?\**ANOTAR\**\s*:\**\s*(bug|decis[aã]o|padr[aã]o|falha)\s*[:—–-]+\s*(.{8,})$/gim;
const K1 = 1.2;
const B = 0.75;
const MINIMO = 1.0;
const MAX = 900;
const VAZIAS = new Set(('a o os as um uma uns umas de do da dos das em no na nos nas por para pra com sem que se nao '
  + 'e ou mas como mais menos ja foi ser ter esta este essa esse isso isto ao aos sua seu suas seus muito quando '
  + 'onde qual quais porque pois entao tambem so ate sobre entre depois antes the of to in on for with and or is are '
  + 'be was it this that as at by from an not do does can you use usar faz fazer vou quero pode preciso').split(' '));

export function colher(texto) {
  const semAcento = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return [...String(texto || '').matchAll(LINHA)].map((m) => ({ tipo: semAcento(m[1]), texto: mascarar(m[2].trim()).slice(0, 600) }));
}

const arquivoFila = (raiz) => path.join(raiz, '.kit', 'fila', 'aprendizados.jsonl');
const emUso = (raiz) => path.join(raiz, '.kit', 'fila', 'em-processo.jsonl');
const linhas = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

export function lerFila(raiz) {
  return [...linhas(emUso(raiz)), ...linhas(arquivoFila(raiz))];
}

export function enfileirar(raiz, itens, origem) {
  const ja = new Set(lerFila(raiz).map((x) => x.texto.toLowerCase()));
  const novos = itens.filter((x) => !ja.has(x.texto.toLowerCase()) && ja.add(x.texto.toLowerCase()));
  if (!novos.length) return 0;
  garantirPasta(raiz);
  fs.mkdirSync(path.dirname(arquivoFila(raiz)), { recursive: true });
  fs.appendFileSync(arquivoFila(raiz), novos.map((x) => `${JSON.stringify({ ...x, ...origem })}\n`).join(''));
  return novos.length;
}

// Entrega a fila ao escriba; o que chegar durante o trabalho dele fica para a próxima.
export function pegarFila(raiz) {
  const itens = lerFila(raiz);
  if (!itens.length) return [];
  fs.writeFileSync(emUso(raiz), itens.map((x) => `${JSON.stringify(x)}\n`).join(''));
  fs.rmSync(arquivoFila(raiz), { force: true });
  return itens;
}
export const concluirFila = (raiz) => fs.rmSync(emUso(raiz), { force: true });

const pastas = (cfg) => ['aprendizados', 'knowledge'].map((p) => path.join(cfg.raiz, cfg.docsDir, p));
export const arquivoPendentes = (cfg) => path.join(pastas(cfg)[0], 'PENDENTES.md');
// Pendentes e capturas automáticas do kit antigo não foram revisados: ficam fora da busca.
const revisado = (f) => f.endsWith('.md') && f !== 'PENDENTES.md' && !/-sessao-/.test(f);

export function secoes(md) {
  return md.split(/^(?=## )/m).map((s) => s.trim()).filter((s) => s.startsWith('## '));
}

export function termos(texto) {
  return (texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((t) => t.length >= 2 && !VAZIAS.has(t))
    // Cortar em 6 letras junta "autenticação" e "autenticar". shortcut: trocar por stemmer se confundir palavras.
    .map((t) => (/^[a-z]+$/.test(t) && t.length > 6 ? t.slice(0, 6) : t));
}

export function carregar(cfg) {
  return pastas(cfg).filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).filter(revisado).sort()
    .flatMap((f) => secoes(fs.readFileSync(path.join(d, f), 'utf8')).filter((s) => s.length >= 40)
      .map((texto) => ({ arquivo: f, texto, termos: termos(`${texto.split('\n')[0]}\n${texto}`) }))));
}

// BM25: score = Σ idf(t) · tf·(k1+1) / (tf + k1·(1 − b + b·|d|/média))
export function buscar(consulta, blocos, k = 3) {
  const q = [...new Set(termos(consulta))];
  if (!q.length || !blocos.length) return [];
  const N = blocos.length;
  const media = blocos.reduce((s, c) => s + c.termos.length, 0) / N;
  const tfs = blocos.map((c) => c.termos.reduce((m, t) => m.set(t, (m.get(t) || 0) + 1), new Map()));
  const idf = new Map(q.map((t) => {
    const n = tfs.filter((m) => m.has(t)).length;
    return [t, Math.log((N - n + 0.5) / (n + 0.5) + 1)];
  }));
  const exige = Math.min(2, q.length); // um termo em comum numa consulta longa é coincidência
  return blocos.map((c, i) => {
    let score = 0;
    let casou = 0;
    for (const t of q) {
      const tf = tfs[i].get(t);
      if (!tf) continue;
      casou++;
      score += (idf.get(t) * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * c.termos.length) / media));
    }
    return { ...c, score, casou };
  }).filter((r) => r.casou >= exige && r.score >= MINIMO).sort((a, b) => b.score - a.score).slice(0, k);
}

export const formatar = (achados) => achados.map((r) => (r.texto.length > MAX ? `${r.texto.slice(0, MAX)}…` : r.texto)).join('\n\n');

export const lerPendentes = (cfg) => (fs.existsSync(arquivoPendentes(cfg)) ? secoes(fs.readFileSync(arquivoPendentes(cfg), 'utf8')) : []);

// quais: números (1 = primeiro) ou "todos". O resto continua pendente, ou some se descartar = true.
export function resolverPendentes(cfg, quais, { descartar = false } = {}) {
  const todos = lerPendentes(cfg);
  const escolhidos = quais === 'todos' ? todos : todos.filter((_, i) => quais.includes(i + 1));
  const resto = todos.filter((s) => !escolhidos.includes(s));
  if (!escolhidos.length) return 0;
  const dir = pastas(cfg)[0];
  const titulo = (s) => s.split('\n')[0].trim().toLowerCase();
  const ja = new Set(carregar(cfg).map((b) => titulo(b.texto)));
  const novos = escolhidos.filter((s) => !ja.has(titulo(s)));
  if (!descartar && novos.length) {
    const destino = path.join(dir, `${new Date().toISOString().slice(0, 7)}.md`);
    const antes = fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8').trimEnd() : `# Aprendizados ${new Date().toISOString().slice(0, 7)}`;
    fs.writeFileSync(destino, `${antes}\n\n${novos.join('\n\n')}\n`);
  }
  if (resto.length) fs.writeFileSync(arquivoPendentes(cfg), `# Pendentes de aprovação\n\n${resto.join('\n\n')}\n`);
  else fs.rmSync(arquivoPendentes(cfg), { force: true });
  return escolhidos.length;
}
