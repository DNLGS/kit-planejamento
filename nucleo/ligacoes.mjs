// Ligações de import entre os arquivos do projeto: quem importa quem, sem reler o código a cada pergunta.
import path from 'node:path';

const CODIGO = /\.[mc]?[jt]sx?$/i;
const DELPHI = /\.(pas|dpr|lpr|dpk)$/i;
const EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts'];
const TROCA = { '.js': ['.ts', '.tsx', '.d.ts'], '.mjs': ['.mts', '.d.mts'], '.cjs': ['.cts', '.d.cts'], '.jsx': ['.tsx'] };

const FORMAS = [
  /\b(?:import|export)\b(?:[\p{L}\p{N}_$*\s{},]|\/\/[^\n]*\n|\/\*(?:(?!\*\/)[\s\S])*\*\/)*?\bfrom\s*(['"])([^'"\n]+)\1/gu,
  /\bimport\s*(['"])([^'"\n]+)\1/g,
  /\b(?:import|require)\s*\(\s*(?:\/\*(?:(?!\*\/)[\s\S])*\*\/\s*)*(['"`])([^'"`$\n]+)\1/g,
];

// Caminhos como escritos, na ordem do texto, sem node: e sem repetidos.
function importsDeCodigo(texto) {
  const achados = [];
  for (const re of FORMAS) for (const m of texto.matchAll(re)) achados.push([m.index, m[2]]);
  achados.sort((a, b) => a[0] - b[0]);
  const vistos = new Set();
  const saida = [];
  for (const [, cam] of achados) {
    if (cam.startsWith('node:') || vistos.has(cam)) continue;
    vistos.add(cam);
    saida.push(cam);
  }
  return saida;
}

// Nomes de unit (X in 'X.pas' vira X), sem comentário nem texto entre aspas.
function importsDeDelphi(texto) {
  const limpo = texto.replace(/'(?:[^'\n]|'')*'|\{[^}]*\}|\(\*[\s\S]*?\*\)|\/\/[^\n]*/g, ' ');
  const vistos = new Set();
  const saida = [];
  for (const m of limpo.matchAll(/\buses\b([^;]*);/gi)) {
    for (const bruto of m[1].split(',')) {
      const nome = bruto.trim().split(/\s+/)[0];
      if (!nome) continue;
      const chave = nome.toLowerCase();
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      saida.push(nome);
    }
  }
  return saida;
}

// Linguagem cujas ligações o kit lê.
export const temLigacoes = (rel) => CODIGO.test(rel) || DELPHI.test(rel);

export function importsDe(rel, texto) {
  if (CODIGO.test(rel)) return importsDeCodigo(texto);
  if (DELPHI.test(rel)) return importsDeDelphi(texto);
  return [];
}

// 1º candidato que existe no projeto: o próprio, extensão trocada, extensão acrescentada ou pasta/index.
function resolverRelativo(rel, caminho, tem) {
  const base = path.posix.join(path.posix.dirname(rel), caminho).replace(/\/$/, '');
  const cands = [base];
  const ext = path.posix.extname(base);
  if (TROCA[ext]) {
    const sem = base.slice(0, -ext.length);
    for (const t of TROCA[ext]) cands.push(sem + t);
  }
  for (const e of EXT) cands.push(base + e);
  for (const e of EXT) cands.push(path.posix.join(base, 'index' + e));
  for (const c of cands) if (tem.has(c)) return c;
  return '';
}

function textosDe(v, saida = []) {
  if (typeof v === 'string') saida.push(v);
  else if (Array.isArray(v)) v.forEach((x) => textosDe(x, saida));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => textosDe(x, saida));
  return saida;
}

// Nome do pacote → arquivo de entrada dele no projeto (types, main, exports['.'] ou index).
function pacotesDoProjeto(indice, tem) {
  const pacotes = new Map();
  for (const f of indice.arquivos) {
    if (path.posix.basename(f) !== 'package.json') continue;
    let pkg;
    try { pkg = JSON.parse(indice.texto(f)); } catch { continue; }
    if (!pkg || typeof pkg.name !== 'string') continue;
    const dir = path.posix.dirname(f);
    const cands = [];
    if (typeof pkg.types === 'string') cands.push(pkg.types);
    if (typeof pkg.main === 'string') cands.push(pkg.main);
    if (typeof pkg.exports === 'string') cands.push(pkg.exports);
    else if (pkg.exports && typeof pkg.exports === 'object' && '.' in pkg.exports) cands.push(...textosDe(pkg.exports['.']));
    cands.push('src/index.ts');
    for (const e of EXT) cands.push('index' + e);
    for (const c of cands) {
      const rel = path.posix.join(dir, c);
      if (tem.has(rel)) { pacotes.set(pkg.name, rel); break; }
    }
  }
  return pacotes;
}

const porRel = (mapa, de, para) => {
  if (!mapa.has(de)) mapa.set(de, new Set());
  mapa.get(de).add(para);
};

export function montarLigacoes(indice) {
  const tem = new Set(indice.arquivos);
  const pacotes = pacotesDoProjeto(indice, tem);
  const unidades = new Map();
  for (const rel of indice.arquivos) {
    if (!DELPHI.test(rel)) continue;
    const nome = path.posix.basename(rel).replace(/\.[^.]+$/, '').toLowerCase();
    if (!unidades.has(nome)) unidades.set(nome, []);
    unidades.get(nome).push(rel);
  }
  const usa = new Map();
  const usadoPor = new Map();
  for (const rel of indice.arquivos) {
    for (const i of indice.importa(rel)) {
      let destino = '';
      if (DELPHI.test(rel)) {
        const lista = unidades.get(i.toLowerCase());
        if (lista) destino = lista.find((r) => path.posix.dirname(r) === path.posix.dirname(rel)) || lista[0];
      } else if (i.startsWith('.')) {
        destino = resolverRelativo(rel, i, tem);
      } else {
        destino = pacotes.get(i) || '';
      }
      if (!destino || destino === rel) continue;
      porRel(usa, rel, destino);
      porRel(usadoPor, destino, rel);
    }
  }
  return { usa, usadoPor };
}

export function dependentes(ligacoes, rel) {
  const { usadoPor } = ligacoes;
  const diretos = new Set(usadoPor.get(rel) || []);
  diretos.delete(rel);
  const vistos = new Set([rel, ...diretos]);
  const fila = [...diretos];
  while (fila.length) {
    const atual = fila.shift();
    for (const d of usadoPor.get(atual) || []) {
      if (vistos.has(d)) continue;
      vistos.add(d);
      fila.push(d);
    }
  }
  const indiretos = [...vistos].filter((r) => r !== rel && !diretos.has(r));
  return { diretos: [...diretos].sort(), indiretos: indiretos.sort() };
}
