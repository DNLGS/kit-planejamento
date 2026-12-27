// Ler e alterar arquivo Windows-1252 (Delphi antigo): as ferramentas das IAs recusam ou estragam o acento.
import { isAscii, isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerTexto } from './caminhos.mjs';

export const TROCAS = '.trocas';
const DELPHI = /\.(pas|dfm|dpr|dpk|inc)$/i;
const BYTE = new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder('windows-1252').decode(Uint8Array.of(i)), i]));

export function ehAnsi(arquivo) {
  try {
    const b = fs.readFileSync(arquivo);
    return !b.includes(0) && !isUtf8(b);
  } catch {
    return false;
  }
}

function paraAnsi(texto) {
  return Buffer.from(Array.from(texto, (c) => {
    if (!BYTE.has(c)) throw new Error(`o caractere "${c}" não existe em Windows-1252. Nada foi alterado`);
    return BYTE.get(c);
  }));
}

export function lerFaixa(arquivo, ini = 1, fim = Infinity) {
  return lerTexto(arquivo).split(/\r?\n/).slice(ini - 1, fim).map((l, i) => `${ini + i}: ${l}`).join('\n');
}

const linhas = (s) => s.split('\n').slice(0, -1);

export function lerTrocas(texto) {
  const t = texto.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lista = [...t.matchAll(/^<{7}.*\n([\s\S]*?)^={7}[ \t]*\n([\s\S]*?)^>{7}.*$/gm)].map((m) => ({ de: linhas(m[1]), para: linhas(m[2]) }));
  const conta = (re) => (t.match(re) || []).length;
  if (!lista.length || [/^<{7}/gm, /^={7}[ \t]*$/gm, /^>{7}/gm].some((re) => conta(re) !== lista.length) || lista.some((x) => !x.de.length)) {
    throw new Error('formato: <<<<<<< · linhas atuais · ======= · linhas novas · >>>>>>>, um bloco por troca');
  }
  return lista;
}

// Calcula o arquivo depois das trocas, sem gravar. Trecho que falta ou se repete é erro.
export function prepararTrocas(arquivo, trocas) {
  const bytes = fs.readFileSync(arquivo);
  if (bytes.includes(0)) throw new Error(`${path.basename(arquivo)} não é arquivo de texto`);
  // Delphi lê fonte sem BOM como ANSI: o primeiro acento de um arquivo só ASCII também entra assim.
  const ansi = !isUtf8(bytes) || (isAscii(bytes) && DELPHI.test(arquivo));
  const l = lerTexto(arquivo).split('\n');
  const semCr = (s) => s.replace(/\r$/, '');
  const cr = l[0].endsWith('\r') ? '\r' : '';
  for (const { de, para } of trocas) {
    const onde = l.flatMap((_, i) => (de.every((x, j) => i + j < l.length && semCr(l[i + j]) === x) ? [i] : []));
    if (onde.length !== 1) throw new Error(`trecho ${onde.length ? `aparece ${onde.length} vezes; inclua mais linhas` : 'não encontrado; copie as linhas inteiras'}: "${de[0]}". Nada foi alterado`);
    const ultima = onde[0] + de.length === l.length;
    l.splice(onde[0], de.length, ...para.map((x, i) => x + (ultima && i === para.length - 1 ? '' : cr)));
  }
  return { arquivo, bytes, novo: ansi ? paraAnsi(l.join('\n')) : Buffer.from(l.join('\n')), trocas: trocas.length, codificacao: ansi ? 'Windows-1252' : 'UTF-8' };
}

export function gravarTrocas({ arquivo, bytes, novo, trocas, codificacao }) {
  const pasta = path.join(os.tmpdir(), 'kit-edicoes');
  fs.mkdirSync(pasta, { recursive: true });
  const copia = path.join(pasta, `${path.basename(arquivo)}.${new Date().toISOString().replace(/\D/g, '').slice(0, 17)}.bak`);
  fs.writeFileSync(copia, bytes);
  fs.writeFileSync(arquivo, novo);
  return { trocas, codificacao, copia };
}

// Aplica <arquivo>.trocas mantendo codificação e quebra de linha. Tudo ou nada; o .trocas é sempre consumido.
export function trocar(arquivo) {
  const pedido = arquivo + TROCAS;
  if (!fs.existsSync(pedido)) throw new Error(`crie antes ${path.basename(pedido)}, ao lado do arquivo`);
  const texto = fs.readFileSync(pedido, 'utf8');
  fs.rmSync(pedido);
  return gravarTrocas(prepararTrocas(arquivo, lerTrocas(texto)));
}

// Pedido ao agente com edições já escritas: "TROCAR: <arquivo>" e os blocos. Devolve as trocas e o que sobrou do pedido.
export function separarTrocas(pedido) {
  const linhasDoPedido = String(pedido || '').replace(/\r\n/g, '\n').split('\n');
  const arquivos = [];
  const resto = [];
  let atual = null;
  let dentro = false;
  for (const l of linhasDoPedido) {
    const alvo = !dentro && l.match(/^\s*TROCAR:\s*[`"']?([^`"']+?)[`"']?\s*$/);
    if (alvo) {
      // Mesmo arquivo de novo: junta, senão a segunda gravação desfaz a primeira.
      atual = arquivos.find((a) => a.caminho === alvo[1]);
      if (!atual) arquivos.push(atual = { caminho: alvo[1], texto: '' });
      continue;
    }
    if (atual && /^<{7}/.test(l)) dentro = true;
    if (!dentro) {
      // Linha vazia entre blocos não encerra; qualquer outro texto volta a ser pedido.
      if (atual && !l.trim()) continue;
      atual = null;
      resto.push(l);
      continue;
    }
    atual.texto += `${l}\n`;
    if (/^>{7}/.test(l)) dentro = false;
  }
  return { arquivos: arquivos.map(({ caminho, texto }) => ({ caminho, trocas: lerTrocas(texto) })), resto: resto.join('\n').trim() };
}
