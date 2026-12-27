// Aprendizados: agente só escreve "ANOTAR: ...", o hook põe na fila, o escriba organiza, o usuário aprova.
// Só o que foi aprovado volta como contexto. Fica tudo no Obsidian; no projeto só existe a fila, que é temporária.
import fs from 'node:fs';
import path from 'node:path';
import { conferirAlcance } from './alcance.mjs';
import { barras } from './caminhos.mjs';
import { garantirPasta } from './estado.mjs';
import { gravarNota, listarNotas, nomeProjeto, nomeSeguro, pastas, semFrente, vault } from './obsidian.mjs';
import { mascarar } from './seguranca.mjs';

const LINHA = /^\s*(?:[-*]\s*)?\**ANOTAR\**\s*:\**\s*(bug|decis[aã]o|padr[aã]o|falha|kit)\s*[:—–-]+\s*(.{8,})$/gim;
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
// Só entrega o que cabe no teto (ao menos um item); o resto continua na fila.
export function pegarFila(raiz, { teto = Infinity, tamanho = (x) => x.texto.length } = {}) {
  const itens = lerFila(raiz);
  if (!itens.length) return { fila: [], resto: 0 };
  let soma = 0;
  const n = itens.findIndex((x, i) => (soma += tamanho(x)) > teto && i > 0);
  const fila = n < 0 ? itens : itens.slice(0, n);
  const resto = itens.slice(fila.length);
  const gravar = (f, lista) => fs.writeFileSync(f, lista.map((x) => `${JSON.stringify(x)}\n`).join(''));
  gravar(emUso(raiz), fila);
  if (resto.length) gravar(arquivoFila(raiz), resto);
  else fs.rmSync(arquivoFila(raiz), { force: true });
  return { fila, resto: resto.length };
}
export const concluirFila = (raiz) => fs.rmSync(emUso(raiz), { force: true });

export const filaEmUso = (raiz) => fs.existsSync(emUso(raiz));

export function secoes(md) {
  return md.split(/^(?=## )/m).map((s) => s.trim()).filter((s) => s.startsWith('## '));
}

export function termos(texto) {
  return (texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter((t) => t.length >= 2 && !VAZIAS.has(t))
    // Cortar em 6 letras junta "autenticação" e "autenticar". shortcut: trocar por stemmer se confundir palavras.
    .map((t) => (/^[a-z]+$/.test(t) && t.length > 6 ? t.slice(0, 6) : t));
}

// Kit antigo guardava em <docsDir>/aprendizados e /knowledge. Continua valendo como segunda fonte até ser migrado.
const antigas = (cfg) => ['aprendizados', 'knowledge'].map((p) => path.join(cfg.raiz, cfg.docsDir, p));
// Pendentes e capturas automáticas do kit antigo não foram revisados: ficam fora da busca.
const revisado = (f) => f.endsWith('.md') && f !== 'PENDENTES.md' && !/-sessao-/.test(f);
const tituloDe = (s) => s.split('\n')[0].replace(/^##\s*/, '').trim().toLowerCase();

function carregarAntigos(cfg) {
  return antigas(cfg).filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).filter(revisado).sort()
    .flatMap((f) => secoes(fs.readFileSync(path.join(d, f), 'utf8')).filter((s) => s.length >= 40)
      .map((texto) => ({ arquivo: f, texto, termos: termos(`${texto.split('\n')[0]}\n${texto}`) }))));
}

// Cada "## " da nota é um bloco. O que vem antes do primeiro, ou a nota sem "## ", entra com o nome da nota.
function blocosDaNota(abs, vaultRaiz) {
  let md;
  try { md = semFrente(fs.readFileSync(abs, 'utf8')); } catch { return []; } // nota sendo sincronizada ou movida
  const nome = path.basename(abs, path.extname(abs));
  const partes = secoes(md);
  const abre = md.split(/^(?=## )/m)[0];
  const inicio = abre.startsWith('## ') ? '' : abre.replace(/^# .*$/m, '').trim();
  if (inicio) partes.unshift(`## ${nome}\n${inicio}`);
  return partes.filter((s) => s.length >= 40).map((texto) => ({
    arquivo: path.basename(abs), nota: barras(path.relative(vaultRaiz, abs)), texto, termos: termos(`${nome}\n${texto.split('\n')[0]}\n${texto}`),
  }));
}

// Obsidian primeiro (projeto e geral; todos = os outros projetos também), depois o que só existe nos docs antigos.
export function carregar(cfg, { todos = false, projeto = '' } = {}) {
  let doVault = [];
  if (!vault(cfg).erro) {
    const p = pastas(cfg, projeto);
    doVault = (todos ? [p.base] : [p.projeto, p.geral]).flatMap(listarNotas).flatMap((f) => blocosDaNota(f, p.vault));
  }
  const ja = new Set(doVault.map((b) => tituloDe(b.texto)));
  return [...doVault, ...carregarAntigos(cfg).filter((b) => !ja.has(tituloDe(b.texto)))];
}

// BM25: score = Σ idf(t) · tf·(k1+1) / (tf + k1·(1 − b + b·|d|/média))
export function buscar(consulta, blocos, k = 3, { amplo = false } = {}) {
  const q = [...new Set(termos(consulta))];
  if (!q.length || !blocos.length) return [];
  const N = blocos.length;
  const media = blocos.reduce((s, c) => s + c.termos.length, 0) / N;
  const tfs = blocos.map((c) => c.termos.reduce((m, t) => m.set(t, (m.get(t) || 0) + 1), new Map()));
  const idf = new Map(q.map((t) => {
    const n = tfs.filter((m) => m.has(t)).length;
    return [t, Math.log((N - n + 0.5) / (n + 0.5) + 1)];
  }));
  const exige = amplo ? 1 : Math.min(2, q.length); // um termo em comum numa consulta longa é coincidência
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
  }).filter((r) => r.casou >= exige && (amplo || r.score >= MINIMO)).sort((a, b) => b.score - a.score).slice(0, k);
}

export const formatar = (achados) => achados.map((r) => `${r.texto.length > MAX ? `${r.texto.slice(0, MAX)}…` : r.texto}${r.nota ? `\nNOTA: ${r.nota}` : ''}`).join('\n\n');

const lerSecoes = (f) => (fs.existsSync(f) ? secoes(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')) : []);
export const lerPendentes = (cfg) => (vault(cfg).erro ? [] : lerSecoes(pastas(cfg).pendentes));

function gravarPendentes(cfg, lista) {
  const { projeto, pendentes } = pastas(cfg);
  if (!lista.length) return fs.rmSync(pendentes, { force: true });
  fs.mkdirSync(projeto, { recursive: true });
  fs.writeFileSync(pendentes, `# Pendentes de aprovação\n\n${lista.join('\n\n')}\n`);
}

// Só os campos conhecidos de cada "## ": o resto da resposta do escriba não vai para a nota.
const CAMPO = /^[\s*-]*(TIPO|SINTOMA|CAUSA|SOLU[CÇ][AÃ]O|ONDE|ORIGEM|GERAL)[\s*]*:[\s*]*(.*)$/i;
export function lerDoEscriba(texto) {
  return secoes(String(texto || '').replace(/\r\n/g, '\n')).map((s) => {
    const [titulo, ...resto] = s.split('\n');
    const campos = [];
    for (const l of resto) {
      const m = l.match(CAMPO);
      if (m) campos.push(`${m[1].toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')}: ${m[2].trim()}`);
      else if (campos.length && l.trim() && !/^\W*(PENDENTES|DESCARTADOS|VEREDITO)\b/i.test(l) && !/^\s*```/.test(l)) campos[campos.length - 1] += ` ${l.trim()}`;
      else if (campos.length) break;
    }
    return campos.some((c) => /^(CAUSA|SOLUCAO): \S/.test(c)) ? mascarar(`${titulo.trim()}\n${campos.join('\n')}`) : null;
  }).filter(Boolean);
}

// Acrescenta aos pendentes o que ainda não está lá nem foi aprovado. Devolve quantos entraram.
export function anotarPendentes(cfg, novos) {
  const atuais = lerPendentes(cfg);
  const ja = new Set([...atuais, ...carregar(cfg).map((b) => b.texto)].map(tituloDe));
  const entram = novos.filter((s) => !ja.has(tituloDe(s)) && ja.add(tituloDe(s))).map((s) => conferirAlcance(cfg.principal || cfg.raiz, s));
  if (entram.length) gravarPendentes(cfg, [...atuais, ...entram]);
  return entram.length;
}

// Uma nota por aprendizado. GERAL: sim vale para todos os projetos.
function gravarAprendizado(cfg, secao) {
  const p = pastas(cfg);
  const campo = (n) => secao.match(new RegExp(`^${n}:[ \\t]*(.+)$`, 'mi'))?.[1].trim();
  const dir = path.join(/^sim\b/i.test(campo('GERAL') || '') ? p.geral : p.projeto, 'Aprendizados');
  const titulo = nomeSeguro(secao.split('\n')[0].replace(/^##\s*/, ''));
  let nome = titulo;
  for (let i = 2; fs.existsSync(path.join(dir, `${nome}.md`)); i++) nome = `${titulo} ${i}`;
  return gravarNota(dir, nome, secao, { propriedades: { tipo: campo('TIPO') || 'aprendizado', projeto: nomeProjeto(cfg), origem: campo('ORIGEM'), tags: ['kit/aprendizado'] } });
}

function aprovar(cfg, lista) {
  const ja = new Set(carregar(cfg).filter((b) => b.nota).map((b) => tituloDe(b.texto)));
  const novos = lista.filter((s) => !ja.has(tituloDe(s)) && ja.add(tituloDe(s)));
  for (const s of novos) gravarAprendizado(cfg, s);
  return novos.length;
}

// quais: números (1 = primeiro), o texto dos próprios itens ou "todos". O resto continua pendente, ou some se descartar = true.
export function resolverPendentes(cfg, quais, { descartar = false } = {}) {
  const todos = lerPendentes(cfg);
  const escolhidos = quais === 'todos' ? todos : todos.filter((s, i) => quais.includes(i + 1) || quais.includes(s));
  if (!escolhidos.length) return 0;
  if (!descartar) aprovar(cfg, escolhidos);
  gravarPendentes(cfg, todos.filter((s) => !escolhidos.includes(s)));
  return escolhidos.length;
}

// O que ainda está só em <docsDir>.
export function porMigrar(cfg) {
  const ja = new Set([...(vault(cfg).erro ? [] : carregar(cfg).filter((b) => b.nota).map((b) => b.texto)), ...lerPendentes(cfg)].map(tituloDe));
  const falta = (s) => !ja.has(tituloDe(s));
  return { aprovados: carregarAntigos(cfg).map((b) => b.texto).filter(falta), pendentes: lerSecoes(path.join(antigas(cfg)[0], 'PENDENTES.md')).filter(falta) };
}

// Copia para o Obsidian. Os arquivos antigos ficam onde estão.
export function migrar(cfg) {
  const { aprovados, pendentes } = porMigrar(cfg);
  return { aprovados: aprovar(cfg, aprovados), pendentes: anotarPendentes(cfg, pendentes) };
}
