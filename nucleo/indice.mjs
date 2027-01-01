// Índice do procurar em disco (.kit/indice): texto e declarações de cada arquivo, para não abrir o projeto inteiro a cada busca.
// A cada uso confere data e tamanho de todos; só relê o que mudou. Estragado, apagado ou de outra versão: refaz.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { lerTexto } from './caminhos.mjs';
import { marcaTs } from './checar.mjs';
import { dormir } from './estado.mjs';
import { importsDe } from './ligacoes.mjs';

const TETO = 50e6; // letras guardadas; o que passa disso é lido na hora
const MARGEM_MS = 2000; // escrito há menos que isto: a data pode não distinguir a próxima escrita
const DIA_MS = 24 * 3600e3;
const VALIDADE_MS = 7 * DIA_MS; // índice de worktree que já saiu
const TS = /\.[mc]?[jt]sx?$/i;

export const semAcento = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '');
const sha = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
const marca = (f) => { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; };

// Mudou o código que extrai as declarações: o índice antigo não vale.
// Lida na carga do módulo: kit reinstalado com o processo aberto não marca como novo o que o código antigo extraiu.
const VERSAO = ['indice.mjs', 'ligacoes.mjs', 'procurar.mjs', 'mapa.mjs', 'checar.mjs', 'caminhos.mjs'].map((f) => marca(path.join(import.meta.dirname, f))).join('|');

// As declarações dependem do TypeScript do projeto: instalado ou trocado depois, o arquivo é relido.
function tsPorPasta(raiz) {
  const pastas = new Map();
  return (rel) => {
    if (!TS.test(rel)) return '';
    const dir = path.dirname(path.join(raiz, rel));
    if (!pastas.has(dir)) pastas.set(dir, marcaTs(dir));
    return pastas.get(dir);
  };
}

function carregar(arquivo) {
  try {
    const o = v8.deserialize(fs.readFileSync(arquivo));
    if (o.versao === VERSAO && o.arquivos instanceof Map) {
      // Em uso, mesmo sem mudança para gravar: renova a validade.
      if (Date.now() - fs.statSync(arquivo).mtimeMs > DIA_MS) try { fs.utimesSync(arquivo, new Date(), new Date()); } catch { /* fica para a próxima */ }
      return o.arquivos;
    }
  } catch { /* não existe ou estragado */ }
  return new Map();
}

// Melhor esforço: sem gravar, a busca responde igual e a próxima refaz o que faltar.
function gravar(arquivo, arquivos) {
  const dir = path.dirname(arquivo);
  const tmp = `${arquivo}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.gitignore'), '*\n'); // guarda o código do projeto: nunca vai para o git
    fs.writeFileSync(tmp, v8.serialize({ versao: VERSAO, arquivos }));
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, arquivo); break; } catch (e) { if (i === 4) throw e; dormir(20); } // outra sessão lendo
    }
    for (const f of fs.readdirSync(dir)) {
      const abs = path.join(dir, f);
      if (/\.(idx|tmp)$/.test(f) && Date.now() - fs.statSync(abs).mtimeMs > VALIDADE_MS) fs.rmSync(abs, { force: true });
    }
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch { /* sobra é ignorada e sai pela validade */ }
  }
}

// lista: [{ rel, st }] com o stat de agora. declaracoes(rel, texto): itens com nome, linha, fim, nota, comentario e corpo.
// principal: checkout com .kit; vazio ou sem .kit, nada vai para o disco.
export function abrirIndice({ raiz, principal = '', lista, declaracoes, teto = TETO }) {
  const kit = principal && path.join(principal, '.kit');
  const arquivo = kit && fs.existsSync(kit) ? path.join(kit, 'indice', `${sha(path.resolve(raiz).toLowerCase())}.idx`) : '';
  const antes = arquivo ? carregar(arquivo) : new Map();
  const tsDe = tsPorPasta(raiz);
  const agora = Date.now();
  const dados = new Map();
  let letras = 0;
  let mudou = false;
  for (const { rel, st } of lista) {
    const quando = `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${tsDe(rel)}`;
    let a = antes.get(rel);
    if (!a || a.quando !== quando || a.recente) {
      mudou = true;
      let texto = null;
      try { texto = lerTexto(path.join(raiz, rel)); } catch { /* sumiu ou está preso: fica sem itens e tenta de novo na próxima */ }
      const itens = texto === null ? [] : declaracoes(rel, texto).map(({ nome, linha, fim, nota, comentario, corpo }) => ({ nome, linha, fim, nota, comentario, letras: corpo.length }));
      a = {
        quando,
        recente: texto === null || agora - Math.max(st.mtimeMs, st.ctimeMs) < MARGEM_MS,
        itens,
        importa: importsDe(rel, texto || ''),
        texto: texto || '',
        // Tudo que pode pontuar na busca, sem acento e em minúsculas: diz quais arquivos nem precisam ser olhados.
        busca: semAcento(`${rel}\n${itens.map((i) => `${i.nome}\n${i.nota}\n${i.comentario}`).join('\n')}\n${texto || ''}`).toLowerCase(),
      };
    }
    if (a.texto && letras + a.texto.length > teto) a = { ...a, texto: null, busca: null };
    letras += a.texto?.length || 0;
    dados.set(rel, a);
  }
  if (arquivo && (mudou || antes.size !== dados.size)) gravar(arquivo, dados);

  const texto = (rel) => dados.get(rel).texto ?? lerTexto(path.join(raiz, rel));
  return {
    arquivos: [...dados.keys()],
    texto,
    declarados: (rel) => dados.get(rel).itens,
    importa: (rel) => dados.get(rel).importa,
    podeTer: (rel, partes) => { const { busca } = dados.get(rel); return busca === null || partes.some((p) => busca.includes(p)); },
    itens(rel) {
      const { itens } = dados.get(rel);
      if (!itens.length) return [];
      let linhas;
      try { linhas = texto(rel).replace(/\r\n/g, '\n').split('\n'); } catch { return []; } // acima do teto e apagado agora
      return itens.map(({ letras: _, ...i }) => ({ rel, ...i, id: `${rel}:${i.linha} ${i.nome}`, corpo: linhas.slice(i.linha - 1, i.fim).join('\n') }));
    },
  };
}
