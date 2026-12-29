// Caminhos relativos, curingas e reconhecimento de arquivo de teste.
import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const barras = (p) => String(p).replace(/\\/g, '/');

// Caminho relativo à raiz com "/", ou null se ficar fora dela.
export function relativo(raiz, caminho) {
  const r = path.relative(raiz, path.resolve(raiz, caminho));
  if (r.startsWith('..') || path.isAbsolute(r)) return null;
  return barras(r) || '.';
}

// Worktree dentro do projeto é outro checkout: o que muda lá não conta neste.
export function noCheckout(raiz, caminho) {
  const r = relativo(raiz, caminho);
  return r !== null && !/^\.(worktrees|claude\/worktrees)\//i.test(r);
}

// Windows não diferencia maiúsculas.
const chave = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
export const mesmo = (a, b) => chave(barras(a)) === chave(barras(b));

const cacheRe = new Map();
export function casa(padrao, rel) {
  const p = barras(padrao).replace(/^\.\//, '');
  if (!/[*?]/.test(p)) return mesmo(p, rel) || chave(rel).startsWith(`${chave(p).replace(/\/$/, '')}/`);
  if (!cacheRe.has(p)) {
    const re = p.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*|\?/g, (t) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[t]);
    cacheRe.set(p, new RegExp(`^${re}$`, process.platform === 'win32' ? 'i' : ''));
  }
  return cacheRe.get(p).test(rel);
}

// Pastas tests/, Testes/, Api.Tests/, __tests__/, e nomes foo.test.ts, FooTests.cs, TestFoo.pas, test_foo.py, foo_test.go.
const PASTA_TESTE = /(^|\/)([^/]+[._-])?(tests?|testes?|__tests__|specs?|e2e)\//i;
const NOME_TESTE = /[._](test|spec)\.\w+$|(^|\/)test_[^/]+$|_test\.\w+$|(^|\/)(Test[A-Z]\w*|\w+(Tests?|Specs?|Testes?))\.\w+$/;
export const ehTeste = (rel) => PASTA_TESTE.test(barras(rel)) || NOME_TESTE.test(barras(rel));

// Dependências e scripts do projeto: pequeno, não é código, e todo agente precisa às vezes.
export const ehManifesto = (rel) => /(^|\/)(package\.json|requirements[\w-]*\.txt|pyproject\.toml|go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|Directory\.Packages\.props|([^/]+\.)?Dockerfile(\.[^/]+)?|[^/]+\.(csproj|dproj|lpi|lpk))$/i.test(barras(rel));

// Relatórios de saída de testes (JUnit XML, relatório do próprio kit): somente leitura para diagnosticar falhas.
export const ehRelatorioTeste = (rel) => /(^|\/)(junit[\w.-]*\.xml|test-results\/.+\.xml|\.kit\/relatorio-testes\.md)$/i.test(barras(rel));

// Config do runner e do compilador: pequena, e sem ela o agente não sabe como o teste é achado.
export const ehConfigDeTeste = (rel) => /(^|\/)((vite|vitest|jest|playwright|cypress|karma|babel)\.config\.\w+|tsconfig[\w.-]*\.json|\.mocharc(\.\w+)?|pytest\.ini|tox\.ini|setup\.cfg|conftest\.py|phpunit\.xml(\.dist)?|Directory\.Build\.(props|targets)|[\w.-]+\.runsettings)$/i.test(barras(rel));

// Config do linter/formatador: pequena e somente leitura; necessária quando o agente roda lint na task.
export const ehConfigDeLint = (rel) => /(^|\/)(eslint\.config\.[mc]?[jt]s|\.eslintrc(\.(js|cjs|mjs|json|ya?ml))?|biome\.jsonc?|\.prettierrc(\.(js|cjs|mjs|json|ya?ml))?|prettier\.config\.[mc]?js|ruff\.toml|\.flake8|\.golangci\.ya?ml|\.editorconfig)$/i.test(barras(rel));

// Código de lib instalada: grande e gerado; a API necessária vem em LIB ou por busca.
export const ehDependencia = (rel) => /(^|\/)(node_modules|site-packages)\//i.test(barras(rel));

const DOCUMENTO = /\.(md|mdx|pdf|docx?|odt|rtf|pptx?|xlsx?)$/i;
export const ehDocumento = (rel, docsDir) => DOCUMENTO.test(rel) || casa(docsDir, rel);

// Documento maior que isto é dividido em índice e partes.
export const MAX_LINHAS_MD = 400;

export function contarLinhas(arquivo) {
  try {
    const b = fs.readFileSync(arquivo);
    let n = b.length && b[b.length - 1] !== 10 ? 1 : 0;
    for (const x of b) if (x === 10) n++;
    return n;
  } catch {
    return null;
  }
}

// Fonte Delphi antigo costuma ser Windows-1252; lido como UTF-8 vira caractere inválido.
export const textoDe = (b) => (isUtf8(b) ? b.toString('utf8') : new TextDecoder('windows-1252').decode(b));
export const lerTexto = (arquivo) => textoDe(fs.readFileSync(arquivo));

// Verifica se a pasta está dentro de um repositório Git (sem subir processo externo; para antes da home/temp).
export function temGit(raiz) {
  let d = path.resolve(raiz || '.');
  const casa = path.resolve(os.homedir());
  const tmp = path.resolve(os.tmpdir());
  for (;;) {
    if (mesmo(d, casa) || mesmo(d, tmp)) return false;
    if (fs.existsSync(path.join(d, '.git'))) return true;
    const pai = path.dirname(d);
    if (pai === d) return false;
    d = pai;
  }
}

// Verifica se a pasta está dentro de uma cópia de trabalho SVN (.svn).
export function temSvn(raiz) {
  let d = path.resolve(raiz || '.');
  const casa = path.resolve(os.homedir());
  const tmp = path.resolve(os.tmpdir());
  for (;;) {
    if (mesmo(d, casa) || mesmo(d, tmp)) return false;
    if (fs.existsSync(path.join(d, '.svn'))) return true;
    const pai = path.dirname(d);
    if (pai === d) return false;
    d = pai;
  }
}

let cacheRg = null;
// Verifica uma vez por processo se ripgrep (rg) está instalado no PATH.
export function temRg() {
  if (cacheRg !== null) return cacheRg;
  try {
    cacheRg = spawnSync('rg', ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 2000 }).status === 0;
  } catch {
    cacheRg = false;
  }
  return cacheRg;
}

// Interpreta uma lista "a.pas (novo, teste) · `b c.ts`:10-40 · src/x/**" → [{ caminho, faixa, novo, teste }]
// Faixa sozinha repete o arquivo anterior: "a.sql:1-52 · :118-252".
export function lerLista(texto) {
  const itens = [];
  let anterior = null;
  const re = /`([^`]+)`(:\d+(?:-\d+)?)?\s*(\([^)]*\))?|([^\s`,;·()]+)\s*(\([^)]*\))?/g;
  for (const m of String(texto || '').matchAll(re)) {
    let cru = (m[1] ? m[1] + (m[2] || '') : m[4]).replace(/[.]$/, '');
    const notas = (m[3] || m[5] || '').toLowerCase();
    const f = cru.match(/:(\d+)(?:-(\d+))?$/);
    const faixa = f ? [Number(f[1]), Number(f[2] || f[1])] : null;
    if (f?.index === 0) {
      if (anterior) itens.push({ ...anterior, faixa });
      continue;
    }
    if (f) cru = cru.slice(0, f.index);
    // Só o que parece caminho: tem barra, começa por ponto (.prettierignore) ou tem extensão, e não é URL, "node:fs" nem versão.
    if (!/[\\/]|^\.[A-Za-z][\w.-]+$|\.[A-Za-z]\w{0,9}$/.test(cru) || /^\w{2,}:/.test(cru) || /^[\\/]+$/.test(cru)) {
      // Depois de URL ou "node:fs", a faixa solta não é do arquivo de antes.
      if (/[\\/:]/.test(cru)) anterior = null;
      continue;
    }
    const caminho = barras(cru).replace(/^\.\//, '');
    const testeExplicito = /\btestes?\b/.test(notas);
    anterior = {
      caminho,
      faixa,
      novo: /\bnov[oa]\b/.test(notas),
      teste: testeExplicito || ehTeste(caminho),
      ...(testeExplicito ? { testeExplicito: true } : {}),
    };
    itens.push(anterior);
  }
  return itens;
}
