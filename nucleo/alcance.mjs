// Alcance da nota: "GERAL: sim" que cita nome criado neste projeto não serve aos outros. O escriba decide; aqui o kit confere.
// Só vale declaração em arquivo do git: usar pg_blocking_pids não torna o nome daqui, declarar aceitar_vinculo torna.
// Variável local não conta: repete nome de biblioteca e de coluna.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Título, sintoma e causa dizem do que a nota trata. Solução, lugar e "(ex.: ...)" podem citar o projeto como exemplo.
const assunto = (s) => s.split('\n').filter((l) => !/^(SOLUCAO|ONDE|ORIGEM|GERAL|TIPO|FILA|SEM NOTA):/i.test(l)).join('\n').replace(/\(ex\.?:[^)]*\)/gi, '');
const CAMINHO = /(?<![\w/:.-])[\w.@-]+(?:\/[\w.@-]+)+/g;
const NOME = /(?<![\w$])[a-zA-Z]\w{4,}(?![\w$])/g;
// Nome composto (a_b, aB). Palavra comum fica fora: "empresa" e "sessao" são tabelas daqui e português em qualquer lugar.
const composto = (n) => /[a-z\d]_[a-z\d]/i.test(n) || /[a-z][A-Z]/.test(n);
const DECLARA = '(function|procedure|table|view|trigger|policy|role|type|class|interface|enum|def|func|record|struct)[[:space:]]+(if[[:space:]]+not[[:space:]]+exists[[:space:]]+)?([[:alnum:]_]+\\.)?';
const DECLARA_JS = `\\b${DECLARA.replaceAll('[[:space:]]', '\\s').replaceAll('[[:alnum:]_]', '\\w')}`;

function declarados(raiz, nomes) {
  if (!nomes.length) return [];
  let saida = '';
  try {
    saida = execFileSync('git', ['-C', raiz, 'grep', '-hiwIE', '-e', `${DECLARA}(${nomes.join('|')})`, '--', '.', ':!*.md'], { encoding: 'utf8', maxBuffer: 20e6, timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  } catch { return []; } // sem ocorrência, sem git ou demorou: vale o que o escriba disse
  // Importado ou externo é de biblioteca.
  const linhas = saida.split('\n').filter((l) => !/^\s*import\b|\bexternal\b/i.test(l)).join('\n');
  return nomes.filter((n) => new RegExp(`${DECLARA_JS}${n}\\b`, 'i').test(linhas));
}

// Nomes do texto que são deste projeto: caminho que está no disco ou identificador declarado no código.
// Documento .md fica fora: SPEC e DESIGN existem em todo projeto com o kit.
export function nomesDaqui(raiz, secao) {
  const texto = assunto(secao);
  const caminhos = [...new Set(texto.match(CAMINHO) || [])].filter((c) => !c.split('/').includes('..') && !c.endsWith('.md') && fs.existsSync(path.join(raiz, c)));
  const nomes = [...new Set(texto.match(NOME) || [])].filter(composto).slice(0, 40);
  return [...caminhos, ...declarados(raiz, nomes)];
}

// Na dúvida a nota fica no projeto: mover para Geral depois é fácil, e nota errada em Geral vai para todos.
export function conferirAlcance(raiz, secao) {
  if (!/^GERAL: *sim\b/im.test(secao)) return secao;
  const daqui = nomesDaqui(raiz, secao);
  return daqui.length ? secao.replace(/^GERAL:.*$/im, () => `GERAL: nao (cita ${daqui.slice(0, 3).join(', ')}, deste projeto)`) : secao;
}
