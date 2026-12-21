// Documento (PDF, Word, Excel...) → .md com o MarkItDown, da Microsoft. Só arquivo local e sem recurso de nuvem.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { barras } from './caminhos.mjs';

// Texto puro (md, txt, csv, json, xml) a IA lê direto. Imagem também: sem nuvem o MarkItDown só tira os metadados.
const EXTENSOES = /\.(pdf|docx|pptx|xlsx|xls|msg|epub|html?)$/i;
const ANTIGAS = /\.(doc|ppt|rtf|odt|ods|odp)$/i;
const IGNORAR = new Set(['node_modules', '.git', '.kit', '.obsidian']);
const POUCO_TEXTO = 100;

export const INSTALAR = [
  'winget install --id astral-sh.uv -e',
  'uv tool install --python 3.12 "markitdown[pdf,docx,pptx,xlsx,xls,outlook]"',
];
const comoInstalar = () => `MarkItDown não está instalado. Com o OK do usuário:\n${(process.platform === 'win32' ? INSTALAR : ['instale o uv: https://docs.astral.sh/uv/', INSTALAR[1]]).map((x) => `  ${x}`).join('\n')}`;

// O uv instala em ~/.local/bin, que só entra no PATH dos terminais abertos depois.
const candidatos = () => [
  ['markitdown'], [path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'markitdown.exe' : 'markitdown')],
  ['python', '-m', 'markitdown'], ['py', '-m', 'markitdown'], ['python3', '-m', 'markitdown'],
];
const executar = ([cmd, ...pre], args, timeout) => spawnSync(cmd, [...pre, ...args], {
  encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 50e6, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' },
});

// Chama de verdade: no Windows existe um "python" que só abre a loja.
export const acharMarkitdown = (lista = candidatos()) => lista.find((c) => executar(c, ['--version'], 60000).status === 0) || null;

function listar(alvo) {
  const abs = path.resolve(alvo);
  if (!fs.existsSync(abs)) throw new Error(`não existe: ${alvo} (link a IA abre direto; aqui só arquivo ou pasta)`);
  if (!fs.statSync(abs).isDirectory()) return [{ abs, nome: path.basename(abs) }];
  const andar = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => {
    if (x.isDirectory()) return IGNORAR.has(x.name) ? [] : andar(path.join(d, x.name));
    return x.isFile() && !x.name.startsWith('~$') && (EXTENSOES.test(x.name) || ANTIGAS.test(x.name)) ? [path.join(d, x.name)] : [];
  });
  return andar(abs).map((f) => ({ abs: f, nome: barras(path.relative(abs, f)).replaceAll('/', ' - ') }));
}

export const pastaConvertidos = (raiz) => path.join(raiz, '.kit', 'fila', 'convertidos');

// Devolve [{ origem, saida, linhas, aviso, erro }]. Um arquivo com erro não para os outros.
export function converter(raiz, alvos, { ferramenta } = {}) {
  const lista = [...new Map(alvos.flatMap(listar).map((x) => [x.abs, x])).values()];
  if (!lista.length) return [];
  const usar = lista.some((x) => EXTENSOES.test(x.nome)) ? ferramenta || acharMarkitdown() : null;
  if (!usar && lista.some((x) => EXTENSOES.test(x.nome))) throw new Error(comoInstalar());
  const dir = pastaConvertidos(raiz);
  const usados = new Set();
  return lista.map(({ abs, nome }) => {
    if (ANTIGAS.test(nome)) return { origem: abs, erro: 'formato antigo ou não aceito: salve como .docx, .xlsx, .pptx ou .pdf' };
    if (!EXTENSOES.test(nome)) return { origem: abs, aviso: 'não precisa converter: leia direto' };
    let saida = path.join(dir, `${nome}.md`);
    for (let i = 2; usados.has(saida.toLowerCase()); i++) saida = path.join(dir, `${nome} ${i}.md`);
    usados.add(saida.toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.gitignore'), '*\n'); // a pasta pode não ter kit, e documento não vai para o git
    fs.rmSync(saida, { force: true });
    const r = executar(usar, [abs, '-o', saida], 5 * 60000);
    if (r.status !== 0 || !fs.existsSync(saida)) {
      fs.rmSync(saida, { force: true });
      return { origem: abs, erro: r.error?.code === 'ETIMEDOUT' ? 'passou de 5 minutos' : String(r.stderr || r.error?.message || 'sem saída').trim().split('\n').at(-1).slice(0, 300) };
    }
    const texto = fs.readFileSync(saida, 'utf8');
    const pouco = texto.replace(/\s/g, '').length < POUCO_TEXTO;
    return { origem: abs, saida, linhas: texto.split('\n').length, aviso: pouco ? 'quase sem texto: deve ser digitalizado. Leia as páginas do original como imagem' : '' };
  });
}

// Só apaga o que o kit converteu.
export function limparConvertidos(raiz) {
  const dir = pastaConvertidos(raiz);
  const havia = fs.existsSync(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  return havia;
}
