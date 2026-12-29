// Ler e alterar arquivo Windows-1252 (Delphi antigo): as ferramentas das IAs recusam ou estragam o acento.
import { isAscii, isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerTexto } from './caminhos.mjs';

export const TROCAS = '.trocas';
export const DELPHI = /\.(pas|dfm|dpr|dpk|inc)$/i;
const BYTE = new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder('windows-1252').decode(Uint8Array.of(i)), i]));
const temBom = (b) => b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF;

// Projeto Delphi: raiz tem .dproj ou .dpr.
export function projetoDelphi(raiz) {
  try {
    return fs.readdirSync(raiz).some((f) => /\.(dproj|dpr)$/i.test(f));
  } catch {
    return false;
  }
}

// Normaliza arquivo fonte Delphi salvo por ferramenta (geralmente UTF-8 + LF) para CRLF + Windows-1252 (preservando UTF-8 BOM).
export function normalizarDelphi(arquivo) {
  const bytes = fs.readFileSync(arquivo);
  if (!bytes.length || bytes.includes(0)) return { mudou: false, codificacao: 'binario', bom: false };
  const bom = temBom(bytes);
  let novo;
  let codificacao;
  let aviso = null;
  if (bom) {
    const corpo = bytes.subarray(3).toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
    novo = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(corpo, 'utf8')]);
    codificacao = 'UTF-8-BOM';
  } else if (!isUtf8(bytes)) {
    const texto = new TextDecoder('windows-1252').decode(bytes).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
    novo = paraAnsi(texto);
    codificacao = 'Windows-1252';
  } else {
    const texto = bytes.toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
    const cabeAnsi = Array.from(texto).every((c) => BYTE.has(c));
    if (cabeAnsi) {
      novo = paraAnsi(texto);
      codificacao = isAscii(novo) ? 'ASCII' : 'Windows-1252';
    } else {
      novo = Buffer.from(texto, 'utf8');
      codificacao = 'UTF-8';
      aviso = `${path.basename(arquivo)}: normalizado para CRLF, mas contém caractere fora de Windows-1252 (mantido em UTF-8)`;
    }
  }
  const mudou = !bytes.equals(novo);
  if (mudou) fs.writeFileSync(arquivo, novo);
  return { mudou, codificacao, bom, eol: 'CRLF', aviso };
}

// Metadados somente leitura de codificação e quebra de linha (substitui scripts ad-hoc de BOM/CRLF).
export function inspecionarFormato(arquivo) {
  const bytes = fs.readFileSync(arquivo);
  const bom = temBom(bytes);
  let nonAscii = 0;
  let crlf = 0;
  let lf = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] > 127) nonAscii++;
    if (bytes[i] === 10) {
      if (i > 0 && bytes[i - 1] === 13) crlf++;
      else lf++;
    }
  }
  const codificacao = bom ? 'UTF-8-BOM' : isAscii(bytes) ? 'ASCII' : isUtf8(bytes) ? 'UTF-8' : 'Windows-1252';
  const eol = crlf && lf ? 'MISTO' : crlf ? 'CRLF' : lf ? 'LF' : 'NENHUM';
  return { bytes: bytes.length, codificacao, bom, eol, crlf, lf, nonAscii };
}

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
