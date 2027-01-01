// Mapa de um arquivo: declarações com número de linha, para o agente ler só a faixa certa.
// shortcut: expressão regular por linguagem, não é parser. Trocar por tree-sitter se faltar declaração que importe.
import path from 'node:path';
import { lerTexto } from './caminhos.mjs';

const JS = /^\s*(export\s+)?(default\s+)?(async\s+)?(function\b|class\s+\w|interface\s+\w|type\s+\w+\s*[=<]|enum\s+\w|(const|let|var)\s+\w+\s*(:[^=]+)?=\s*(async\s*)?(\(|function\b|\w+\s*=>))/;
const NET = /^\s*((public|private|protected|internal|static|sealed|abstract|partial|async|override|virtual|final)\s+)+[\w<>[\],.?\s]+(\(|\{|$|:)|^\s*(namespace|class|interface|enum|record|struct)\s+\w/;
const REGRAS = {
  pas: /^\s*(class\s+)?(procedure|function|constructor|destructor|property)\s+\w|^\s*\w+\s*=\s*(packed\s+)?(class|record|interface)\b|^(unit|interface|implementation|initialization)\b/i,
  js: JS, cs: NET, java: NET,
  py: /^\s*(async\s+)?(def|class)\s+\w/,
  go: /^(func|type)\s/,
  sql: /^\s*(create|alter)\s+(or\s+(replace|alter)\s+)?\w+/i,
};
const EXT = { '.pas': 'pas', '.dpr': 'pas', '.inc': 'pas', '.js': 'js', '.jsx': 'js', '.mjs': 'js', '.cjs': 'js', '.ts': 'js', '.tsx': 'js', '.vue': 'js', '.cs': 'cs', '.java': 'java', '.py': 'py', '.go': 'go', '.sql': 'sql' };

export function mapa(arquivo, { faixa = null, max = 40, texto = lerTexto(arquivo) } = {}) {
  const re = REGRAS[EXT[path.extname(arquivo).toLowerCase()]];
  const linhas = texto.split(/\r?\n/);
  if (!re) return { total: linhas.length, itens: [] };
  let itens = linhas.map((l, i) => ({ n: i + 1, l: l.trim().slice(0, 140) })).filter((x) => re.test(linhas[x.n - 1]));
  if (faixa) itens = itens.filter((x) => x.n >= faixa[0] - 5 && x.n <= faixa[1] + 5);
  return { total: linhas.length, itens: itens.slice(0, max), cortados: Math.max(0, itens.length - max) };
}

export function textoDoMapa(rel, m) {
  const cab = `${rel} (${m.total} linhas)`;
  if (!m.itens.length) return cab;
  return `${cab}\n${m.itens.map((x) => `  ${x.n}: ${x.l}`).join('\n')}${m.cortados ? `\n  … +${m.cortados}` : ''}`;
}
