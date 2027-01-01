// Confere um arquivo recém-gravado sem compilar o projeto: sintaxe e, em TypeScript, tipos.
// Modelo local só corrige o erro que vê: "gravado" sem conferir deixa ele seguir com arquivo que não compila.
import { spawnSync } from 'node:child_process';
import * as nodeCrypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';
import { barras, ehDependencia, ehTeste, lerTexto, relativo } from './caminhos.mjs';

const TS = /\.[mc]?tsx?$/i;
const JS = /\.([mc]?js|jsx)$/i;
// Teste nasce antes do código: módulo ou membro do projeto que ainda não existe é o esperado. De biblioteca, é invenção.
const AINDA_NAO_EXISTE = new Set([2305, 2307, 2339, 2551, 2614, 2724]);
// O que falta vira any, e o parâmetro que dependia dele fica sem tipo: some quando o código nascer.
const CONSEQUENCIA = new Set([7006, 7031, 2347]);
const MAX_ERROS = 8;

const modulos = new Map(); // pasta → { arquivo, marca, ts }
const carregados = new Map(); // arquivo → { marca, ts }
function carregarTs({ arquivo, marca }) {
  const antes = carregados.get(arquivo);
  if (antes?.marca === marca) return antes.ts;
  let ts = null;
  try {
    const exigir = createRequire(arquivo);
    if (antes) delete exigir.cache[arquivo];
    ts = exigir(arquivo);
  } catch { /* instalação quebrada: vale como projeto sem TypeScript */ }
  ts = typeof ts?.createProgram === 'function' ? ts : null;
  carregados.set(arquivo, { marca, ts });
  // O que outra versão montou não serve para esta: os números internos mudam entre versões.
  programas.clear();
  servicos.clear();
  return ts;
}

// Qual TypeScript vale para a pasta agora, sem carregar. Mudou no disco (servidor de hooks fica horas de pé): o acharTs depois desta chamada carrega o novo.
export function marcaTs(dir) {
  let arquivo = '';
  let marca = '';
  try {
    arquivo = createRequire(path.join(dir, 'kit.js')).resolve('typescript');
    const s = fs.statSync(arquivo);
    marca = `${arquivo}|${s.size}:${s.mtimeMs}`;
  } catch { /* projeto sem TypeScript */ }
  if (modulos.get(dir)?.marca !== marca) modulos.set(dir, { arquivo, marca, ts: undefined });
  return marca;
}

// O TypeScript é o do projeto: a versão e as regras têm de ser as do build. Sem ele, só JS e JSON são conferidos.
export function acharTs(dir) {
  if (!modulos.has(dir)) marcaTs(dir);
  const m = modulos.get(dir);
  if (m.ts === undefined) m.ts = m.marca ? carregarTs(m) : null;
  return m.ts;
}

const chave = (f) => barras(path.resolve(f)).toLowerCase();
const lerProjeto = (ts, f) => ts.getParsedCommandLineOfConfigFile(f, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} });

// tsconfig mais próximo que vale para o arquivo. O que só aponta para outros (references) não tem opções: procura neles.
function projetoTs(ts, raiz, abs) {
  for (let d = path.dirname(abs); relativo(raiz, d) !== null; d = path.dirname(d)) {
    const f = path.join(d, 'tsconfig.json');
    if (fs.existsSync(f)) {
      const p = lerProjeto(ts, f);
      if (!p) return null;
      const inclui = (x) => x.fileNames.some((n) => chave(n) === chave(abs));
      if (inclui(p)) return { arquivo: f, ...p };
      for (const r of p.projectReferences || []) {
        const alvo = fs.existsSync(r.path) && fs.statSync(r.path).isDirectory() ? path.join(r.path, 'tsconfig.json') : r.path;
        const x = fs.existsSync(alvo) ? lerProjeto(ts, alvo) : null;
        if (x && inclui(x)) return { arquivo: alvo, ...x };
      }
      return p.projectReferences?.length && !p.fileNames.length ? null : { arquivo: f, ...p };
    }
    if (path.dirname(d) === d) break;
  }
  return null;
}

const programas = new Map();
function programa(ts, proj, raizes, extra) {
  const id = `${chave(proj.arquivo)}|${JSON.stringify(extra)}`;
  const guardado = programas.get(id) || { fontes: new Map(), antigo: undefined };
  // rootDir e composite são regras da saída do build: aqui acusariam o arquivo de teste que importa de outra pasta.
  const options = { ...proj.options, rootDir: undefined, composite: false, incremental: false, isolatedDeclarations: false, tsBuildInfoFile: undefined, ...extra };
  const host = ts.createCompilerHost(options);
  const ler = host.getSourceFile.bind(host);
  // Só o arquivo editado muda entre uma conferência e outra: reler as bibliotecas custaria segundos por edição.
  host.getSourceFile = (f, ...resto) => {
    let st;
    try { st = fs.statSync(f); } catch { return undefined; }
    const versao = `${st.mtimeMs}:${st.size}:${raizes.some((x) => chave(x) === chave(f)) ? fs.readFileSync(f, 'utf8') : ''}`;
    const tem = guardado.fontes.get(chave(f));
    if (tem?.versao === versao) return tem.fonte;
    const fonte = ler(f, ...resto);
    guardado.fontes.set(chave(f), { versao, fonte });
    return fonte;
  };
  // Declarações globais do projeto (vite-env.d.ts, *.css) não são importadas por ninguém.
  const globais = proj.fileNames.filter((f) => /\.d\.[mc]?ts$/i.test(f));
  guardado.antigo = ts.createProgram({ rootNames: [...new Set([...raizes, ...globais])], options, host, oldProgram: guardado.antigo });
  programas.set(id, guardado);
  return guardado.antigo;
}

// Nó em que o erro começa.
function noDoErro(ts, sf, d) {
  let no = sf;
  for (let filho = sf; filho; filho = ts.forEachChild(no, (x) => (x.getStart(sf) <= d.start && d.start < x.end ? x : undefined))) no = filho;
  return no;
}

// Em "a.b" que não existe, o "a"; em "const { b } = a", o "a".
function donoDoMembro(ts, sf, d) {
  let no = noDoErro(ts, sf, d);
  while (no.parent && !ts.isPropertyAccessExpression(no.parent) && !ts.isVariableDeclaration(no.parent) && no.parent.getStart(sf) === d.start) no = no.parent;
  if (d.code !== 2488 && ts.isPropertyAccessExpression(no.parent)) return no.parent.expression;
  for (let p = no; p; p = p.parent) if (ts.isVariableDeclaration(p) && p.initializer) return p.initializer;
  return no;
}

const moduloDoErro = (ts, checker, sf, d) => {
  let no = noDoErro(ts, sf, d);
  while (no && !ts.isImportDeclaration(no) && !ts.isExportDeclaration(no)) no = no.parent;
  return no?.moduleSpecifier ? checker.getSymbolAtLocation(no.moduleSpecifier) : null;
};

const curto = (s, max) => { const x = s.replace(/\s+/g, ' '); return x.length > max ? `${x.slice(0, max)}…` : x; };
const palavras = (n) => n.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_$]+/).filter((x) => x.length > 1);
// Mais parecido primeiro: "enviarTudo" tem de mostrar "enviar", não os 12 primeiros da lista.
function parecidos(nome, simbolos) {
  const alvo = palavras(nome);
  const nota = (s) => palavras(s.name).reduce((n, p) => n + (alvo.includes(p) ? 2 : alvo.some((a) => a.startsWith(p.slice(0, 4)) || p.startsWith(a.slice(0, 4))) ? 1 : 0), 0);
  return simbolos.map((s) => ({ s, n: nota(s) })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.s);
}
function comTipo(ts, checker, sf, s) {
  const real = s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s;
  if (!(real.flags & ts.SymbolFlags.Value)) return s.name;
  const tipo = checker.getTypeOfSymbolAtLocation(real, sf);
  const [chamada] = tipo.getCallSignatures();
  return curto(chamada ? `${s.name}${checker.signatureToString(chamada)}` : `${s.name}: ${checker.typeToString(tipo)}`, 180);
}

// "Não existe em X", "X não é lista" ou "o módulo não exporta": o modelo não sabe o que X tem e chuta de novo. Diz os nomes de verdade e a assinatura dos parecidos.
function membrosDoTipo(ts, checker, sf, d) {
  if (![2339, 2488, 2551, 2305, 2614, 2724].includes(d.code) || d.start === undefined) return '';
  const nome = sf.text.slice(d.start, d.start + (d.length || 0));
  let simbolos;
  let dono = 'Esse tipo';
  if ([2305, 2614, 2724].includes(d.code)) {
    const modulo = moduloDoErro(ts, checker, sf, d);
    if (!modulo) return '';
    simbolos = checker.getExportsOfModule(modulo);
    dono = 'Esse módulo';
  } else {
    const alvo = donoDoMembro(ts, sf, d);
    // crypto global (o do navegador) no lugar do módulo do Node: listar os membros dele levaria ao caminho errado.
    if (alvo.kind === ts.SyntaxKind.Identifier && alvo.text === 'crypto' && nome in nodeCrypto) return ` Isso é o crypto global. Ponha import { ${nome} } from 'node:crypto'; antes do código e chame ${nome}(...) direto.`;
    simbolos = checker.getPropertiesOfType(checker.getApparentType(checker.getTypeAtLocation(alvo)));
  }
  simbolos = simbolos.filter((s) => /^[A-Za-z]\w*$/.test(s.name));
  if (!simbolos.length) return '';
  const perto = parecidos(nome, simbolos);
  const nomes = [...new Set([...perto, ...simbolos])].map((s) => s.name);
  return ` ${dono} tem: ${nomes.slice(0, 12).join(', ')}${nomes.length > 12 ? '…' : ''}${perto.length ? `. Assinatura: ${perto.map((s) => comTipo(ts, checker, sf, s)).join(' | ')}` : ''}`;
}

// Chamada com argumento errado ou faltando: mostra a assinatura real e os campos do tipo pedido, que o modelo não viu.
function assinaturaDaChamada(ts, checker, sf, d) {
  if (![2345, 2353, 2554, 2555, 2739, 2740, 2741, 2769].includes(d.code) || d.start === undefined) return '';
  const chama = (x) => ts.isCallExpression(x) || ts.isNewExpression(x);
  let no = noDoErro(ts, sf, d);
  while (no && !chama(no) && !ts.isStatement(no)) no = no.parent;
  if (!no || !chama(no)) return '';
  const feitas = checker.getTypeAtLocation(no.expression)[ts.isNewExpression(no) ? 'getConstructSignatures' : 'getCallSignatures']();
  if (!feitas.length) return '';
  const nome = no.expression.name?.text || curto(no.expression.getText(sf), 40);
  const campos = feitas[0].parameters.map((p) => checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(p, no)))
    .filter((t) => t.isClassOrInterface?.() || (t.flags & ts.TypeFlags.Object && t.aliasSymbol))
    .filter((t) => !t.symbol?.declarations?.some((x) => /[\\/]node_modules[\\/]/.test(x.getSourceFile().fileName)))
    .map((t) => `${checker.typeToString(t)} = { ${checker.getPropertiesOfType(t).slice(0, 12).map((s) => `${s.name}${s.flags & ts.SymbolFlags.Optional ? '?' : ''}: ${curto(checker.typeToString(checker.getTypeOfSymbolAtLocation(s, no)), 50)}`).join('; ')} }`);
  return ` Assinatura: ${feitas.slice(0, 3).map((x) => curto(`${nome}${checker.signatureToString(x)}`, 220)).join(' | ')}${campos.length ? `. ${curto(campos.slice(0, 2).join('. '), 300)}` : ''}`;
}

// Módulo que é do projeto: caminho relativo, apelido do tsconfig, pacote do próprio repositório ou já declarado no package.json.
function moduloDoProjeto(raiz, abs, proj, nome) {
  if (/^[./#]/.test(nome) || isBuiltin(nome)) return true;
  if (/^node:/.test(nome)) return false;
  const { paths = {}, baseUrl } = proj.options;
  if (Object.keys(paths).some((p) => (p.includes('*') ? p !== '*' && nome.startsWith(p.split('*')[0]) : p === nome))) return true;
  const partes = nome.split('/');
  if (baseUrl && fs.existsSync(path.join(baseUrl, partes[0]))) return true;
  const pacote = partes.slice(0, nome.startsWith('@') ? 2 : 1).join('/');
  for (let d = path.dirname(abs); relativo(raiz, d) !== null; d = path.dirname(d)) {
    try {
      const p = JSON.parse(lerTexto(path.join(d, 'package.json')));
      if (p.name === pacote || ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some((k) => p[k]?.[pacote])) return true;
    } catch { /* pasta sem package.json */ }
    const ligado = path.join(d, 'node_modules', pacote);
    if (fs.existsSync(ligado) && !ehDependencia(barras(fs.realpathSync(ligado)))) return true;
    if (path.dirname(d) === d) break;
  }
  return false;
}

// Só acusa com certeza: classe, interface ou módulo declarado inteiro fora do projeto, ou objeto escrito no próprio teste.
function membroInventado(ts, p, sf, tipo) {
  if (tipo.isUnion()) {
    const partes = tipo.types.filter((t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)));
    return partes.length > 0 && partes.every((t) => membroInventado(ts, p, sf, t));
  }
  const s = p.getTypeChecker().getApparentType(tipo).symbol;
  if (!s?.declarations?.length) return false;
  if (s.declarations.every((x) => ts.isObjectLiteralExpression(x) && x.getSourceFile() === sf)) return true;
  return Boolean(s.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.Module | ts.SymbolFlags.Enum)) && s.declarations.every((x) => deFora(p, x.getSourceFile()));
}
const deFora = (p, fonte) => p.isSourceFileDefaultLibrary(fonte) || ehDependencia(barras(fonte.fileName));

// Em arquivo de teste: o que falta ainda vai ser criado no projeto (esperado), ou o modelo inventou nome de biblioteca?
function aindaVaiNascer(ts, p, proj, raiz, abs, sf, d) {
  if (!AINDA_NAO_EXISTE.has(d.code) || d.start === undefined) return false;
  try {
    if (d.code === 2307) return moduloDoProjeto(raiz, abs, proj, sf.text.slice(d.start, d.start + d.length).replace(/^['"`]|['"`]$/g, ''));
    if ([2339, 2551].includes(d.code)) return !membroInventado(ts, p, sf, p.getTypeChecker().getTypeAtLocation(donoDoMembro(ts, sf, d)));
    const modulo = moduloDoErro(ts, p.getTypeChecker(), sf, d);
    return !modulo?.declarations?.length || !modulo.declarations.every((x) => deFora(p, x.getSourceFile()));
  } catch { return true; }
}

// Usou fora do bloco uma variável que só existe dentro dele, ou passou outra no lugar dela. O compilador só diz que o nome ou o tipo não serve.
function variavelDoBloco(ts, checker, sf, d) {
  if (![2304, 2552, 2345].includes(d.code) || d.start === undefined) return '';
  let no = noDoErro(ts, sf, d);
  if (d.code === 2345) while (no.parent && !(ts.isCallExpression(no.parent) && no.parent.arguments.includes(no))) no = no.parent;
  if (!no.parent) return '';
  const esperado = d.code === 2345 ? checker.getContextualType(no) : null;
  if (d.code === 2345 && (!esperado || esperado.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike))) return '';
  const serve = (v) => {
    if (!esperado) return v.name.text === no.text;
    const tipo = checker.getTypeAtLocation(v.name);
    return !(tipo.flags & ts.TypeFlags.Any) && checker.isTypeAssignableTo(tipo, esperado);
  };
  let dono = no;
  while (dono.parent && !ts.isClassElement(dono) && !ts.isSourceFile(dono.parent)) dono = dono.parent;
  const achadas = [];
  const visitar = (x) => {
    if ((ts.isParameter(x) || ts.isVariableDeclaration(x)) && ts.isIdentifier(x.name) && serve(x)) achadas.push(x);
    ts.forEachChild(x, visitar);
  };
  visitar(dono);
  const alcance = (v) => { let p = v.parent; while (p && !ts.isFunctionLike(p) && !ts.isBlock(p) && !ts.isSourceFile(p)) p = p.parent; return p; };
  const dentro = (v) => alcance(v).pos <= no.pos && no.end <= alcance(v).end;
  const perto = achadas.find(dentro);
  if (perto) return esperado ? ` Use ${perto.name.text}.` : '';
  const longe = achadas[0];
  if (!longe) return '';
  const linha = sf.text.split(/\r?\n/)[sf.getLineAndCharacterOfPosition(longe.getStart(sf)).line].trim().slice(0, 100);
  return ` ${longe.name.text}${esperado ? ' tem o tipo certo, mas' : ''} só existe dentro do bloco que começa em "${linha}": ponha esta linha lá dentro, antes de o bloco fechar.`;
}

const deTs = (ts, sf, sintaxe) => (d) => ({
  linha: d.start === undefined ? 1 : sf.getLineAndCharacterOfPosition(d.start).line + 1,
  codigo: d.code,
  texto: ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 260),
  sintaxe,
});

// Import relativo sem extensão, "./x.js" que é x.ts e "./x.svg?raw" são normais com bundler: só acusa o que não existe de jeito nenhum.
const EXTENSOES = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.json', '.vue', '.svelte'];
function existeModulo(abs, nome) {
  const alvo = path.resolve(path.dirname(abs), nome.replace(/[?#].*$/, ''));
  const semJs = alvo.replace(/\.[mc]?jsx?$/i, '');
  return fs.existsSync(alvo) || [alvo, semJs, path.join(alvo, 'index')].some((base) => EXTENSOES.some((e) => fs.existsSync(base + e)));
}

// Pacote que ninguém instalou nem declarou. Com bundler, o nome pode ser apelido da configuração dele: não dá para acusar.
const BUNDLER = /^(vite|webpack|rollup|next|nuxt|metro|babel|esbuild|craco|vue|svelte|astro|rspack)\.config\.[mc]?[jt]s$/i;
function pacoteInventado(ts, raiz, abs, nome) {
  // node:* só é válido se for módulo nativo real do Node (barra node:errors e afins).
  if (nome.startsWith('node:')) return !isBuiltin(nome);
  if (/^(@\/|~|\/)/.test(nome)) return false;
  let temPacote = false;
  let temBundler = false;
  let temDeno = false;
  let temBun = false;
  for (let d = path.dirname(abs); relativo(raiz, d) !== null; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'package.json'))) temPacote = true;
    if (fs.existsSync(d)) {
      const arqs = fs.readdirSync(d);
      if (arqs.some((f) => BUNDLER.test(f) || /^jsconfig\.json$/i.test(f))) temBundler = true;
      if (arqs.some((f) => /^deno\.jsonc?$/i.test(f))) temDeno = true;
      if (arqs.some((f) => /^(bun\.lockb?|bunfig\.toml)$/i.test(f))) temBun = true;
    }
    if (path.dirname(d) === d) break;
  }
  // Esquemas de outros runtimes ou inventados (std:errors, jsr:, npm:, deno:, bun:) não existem em projetos Node.
  if (/^(std|jsr|npm|deno):/i.test(nome)) return !temDeno;
  if (/^bun:/i.test(nome)) return !temBun;
  // Outros esquemas (https://, virtual:, data:) ficam livres; https:// de símbolo já global é barrado em checarJs.
  if (/^[a-z][\w+-]*:/i.test(nome)) return false;
  if (temBundler || temDeno) return false;
  if (!temPacote || moduloDoProjeto(raiz, abs, projetoTs(ts, raiz, abs) || { options: {} }, nome)) return false;
  const pacote = nome.split('/').slice(0, nome.startsWith('@') ? 2 : 1).join('/');
  for (let d = path.dirname(abs); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'node_modules', pacote))) return false;
    if (path.dirname(d) === d) return true;
  }
}

// Modelo que não sabe que o Node já tem Temporal ou fetch inventa de onde importar. Só vale se tudo o que o import traz já é global.
function jaSaoGlobais(ts, s) {
  const c = ts.isImportDeclaration(s) && s.importClause;
  if (!c) return '';
  const nomes = [c.name, ...(c.namedBindings?.elements || []).map((e) => e.propertyName || e.name)].filter(Boolean).map((n) => n.text);
  return nomes.length && nomes.every((n) => Object.hasOwn(globalThis, n)) ? nomes.join(', ') : '';
}

// Erros que o Node acusa ao carregar e o parser do TypeScript deixa passar: nome declarado duas vezes, "a?.b++", "a?.b = 1" e troca de const.
const NAO_CARREGA = new Set([2451, 2588, 2777, 2779]);

// JS não tem tipos para conferir, mas modelo pequeno põe "import type" e importa arquivo que inventou: só apareceria ao rodar.
function checarJs(ts, raiz, abs, sf) {
  const host = {
    getSourceFile: (f) => (chave(f) === chave(abs) ? sf : undefined),
    getDefaultLibFileName: () => 'lib.d.ts', writeFile() {}, getCurrentDirectory: () => path.dirname(abs), getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', fileExists: (f) => chave(f) === chave(abs), readFile: () => undefined,
  };
  const p = ts.createProgram({ rootNames: [abs], options: { allowJs: true, checkJs: true, noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest }, host });
  // 8002 a 8017: sintaxe que só existe em TypeScript.
  const soTs = p.getSyntacticDiagnostics(sf).filter((d) => d.code >= 8002 && d.code <= 8017).map(deTs(ts, sf, true))
    .map((e) => ({ ...e, texto: `${e.texto.replace(/\.?$/, '.')} Este arquivo é JavaScript: não use sintaxe de TypeScript.` }));
  const certos = [...soTs, ...p.getSemanticDiagnostics(sf).filter((d) => NAO_CARREGA.has(d.code)).map(deTs(ts, sf, true))];
  // Teste nasce antes do código: o arquivo que ele importa ainda pode não existir.
  if (ehTeste(relativo(raiz, abs) ?? abs)) return certos;
  const inventados = [];
  for (const s of sf.statements.filter((x) => (ts.isImportDeclaration(x) || ts.isExportDeclaration(x)) && x.moduleSpecifier)) {
    const nome = s.moduleSpecifier.text;
    const doProjeto = /^\.{1,2}\//.test(nome);
    const globais = doProjeto ? '' : jaSaoGlobais(ts, s);
    if (doProjeto ? existeModulo(abs, nome) : !pacoteInventado(ts, raiz, abs, nome) && !(globais && /^https?:/.test(nome))) continue;
    const dica = globais ? `${globais} já existe no Node: tire o import e use direto.` : doProjeto ? 'Esse arquivo não existe no projeto: tire o import ou escreva aqui o que falta.' : 'Esse pacote não existe neste projeto: use só o que está no package.json ou o que o Node já tem.';
    inventados.push({ linha: sf.getLineAndCharacterOfPosition(s.getStart(sf)).line + 1, codigo: 2307, texto: `Cannot find module '${nome}'. ${dica}`, sintaxe: false });
  }
  return [...certos, ...inventados];
}

function checarTs(ts, raiz, abs) {
  const texto = lerTexto(abs);
  const solto = ts.createSourceFile(abs, texto, ts.ScriptTarget.Latest, true);
  if (solto.parseDiagnostics?.length) return solto.parseDiagnostics.map(deTs(ts, solto, true));
  if (!TS.test(abs)) return checarJs(ts, raiz, abs, solto);
  const proj = projetoTs(ts, raiz, abs);
  if (!proj) return [];
  // Arquivo recém-criado sem erro de import precisa entrar no LanguageService para os próximos arquivos acharem seus exports.
  const serv = servicos.get(chave(proj.arquivo));
  if (serv) serv.nomes.add(barras(abs));
  const p = programa(ts, proj, [abs], { noEmit: true, declaration: false, declarationMap: false, emitDeclarationOnly: false });
  const sf = p.getSourceFile(barras(abs));
  if (!sf) return [];
  const teste = ehTeste(relativo(raiz, abs) ?? abs);
  const todos = p.getSemanticDiagnostics(sf);
  let lista = teste ? todos.filter((d) => !aindaVaiNascer(ts, p, proj, raiz, abs, sf, d)) : todos;
  if (lista.length < todos.length) lista = lista.filter((d) => !CONSEQUENCIA.has(d.code));
  return lista.map((d) => {
    const e = deTs(ts, sf, false)(d);
    try {
      const c = p.getTypeChecker();
      if (d.code === 2307 && !moduloDoProjeto(raiz, abs, proj, sf.text.slice(d.start + 1, d.start + d.length - 1))) {
        const imp = sf.statements.find((st) => ts.isImportDeclaration(st) && d.start >= st.getStart(sf) && d.start < st.end);
        const globais = imp ? jaSaoGlobais(ts, imp) : '';
        const motivo = globais
          ? `${globais} já existe como global: tire o import e use direto.`
          : 'Esse pacote não existe neste projeto: use só o que está no package.json ou o que o Node já tem.';
        return { ...e, texto: `${e.texto.split(' or its ')[0]}. ${motivo}` };
      }
      const dica = (variavelDoBloco(ts, c, sf, d) || assinaturaDaChamada(ts, c, sf, d)) + membrosDoTipo(ts, c, sf, d);
      return dica ? { ...e, texto: `${e.texto.split(/\s{2,}/)[0].replace(/\.?$/, '.')}${dica}` } : e; // com dica, o detalhe do compilador só atrapalha
    } catch { return e; }
  });
}

function checarNode(abs) {
  const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  if (r.status === 0 || r.error) return [];
  const m = String(r.stderr).match(/:(\d+)\r?\n[\s\S]*?^(\w*Error: .*)$/m);
  return m ? [{ linha: Number(m[1]), codigo: '', texto: m[2], sintaxe: true }] : [];
}

const bins = new Map();
function acharBin(candidatos) {
  const chaveBin = candidatos.join(',');
  if (bins.has(chaveBin)) return bins.get(chaveBin);
  const achado = candidatos.find((b) => {
    const r = spawnSync(b, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    return !r.error && r.status === 0;
  }) || null;
  bins.set(chaveBin, achado);
  return achado;
}

// Checagem de sintaxe Python via ast.parse (sem gerar .pyc). Sem python instalado -> null.
function checarPython(abs) {
  const py = acharBin(process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']);
  if (!py) return null;
  const r = spawnSync(py, ['-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1])', abs], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (r.error) return null;
  if (r.status === 0) return [];
  const stderr = String(r.stderr || '');
  const linha = Number(stderr.match(/line (\d+)/)?.[1] || 1);
  const msg = stderr.trim().split(/\r?\n/).at(-1) || 'SyntaxError';
  return [{ linha, codigo: '', texto: msg.slice(0, 260), sintaxe: true }];
}

// Checagem de sintaxe Go via gofmt -e (não altera arquivo). Sem gofmt instalado -> null.
function checarGo(abs) {
  const r = spawnSync('gofmt', ['-e', abs], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (r.error) return null;
  if (r.status === 0) return [];
  const linhas = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean);
  return linhas.slice(0, MAX_ERROS).map((l) => {
    const m = l.match(/:(\d+):(?:\d+:)?\s*(.+)$/);
    return { linha: Number(m?.[1] || 1), codigo: '', texto: (m?.[2] || l).slice(0, 260), sintaxe: true };
  });
}

// Checagem de sintaxe Rust via rustfmt --emit stdout (faz parse da AST sem alterar o arquivo). Sem rustfmt -> null.
function checarRust(abs) {
  const r = spawnSync('rustfmt', ['--emit', 'stdout', abs], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (r.error) return null;
  if (r.status === 0) return [];
  const stderr = String(r.stderr || '').trim();
  const linha = Number(stderr.match(/:(\d+):\d+/)?.[1] || 1);
  const msg = stderr.split(/\r?\n/).find((l) => /^error\b/i.test(l.trim())) || stderr.split(/\r?\n/)[0] || 'erro de sintaxe Rust';
  return [{ linha, codigo: '', texto: msg.slice(0, 260), sintaxe: true }];
}

// null = o kit não sabe conferir este tipo de arquivo. [] = sem erro.
export function checar(raiz, abs) {
  const nome = path.basename(abs);
  try {
    if (/\.json$/i.test(nome) && !/^(tsconfig|jsconfig)/i.test(nome)) {
      try { JSON.parse(lerTexto(abs).replace(/^\uFEFF/, '')); return []; } catch (e) { return [{ linha: 1, codigo: '', texto: `JSON inválido: ${e.message}`, sintaxe: true }]; }
    }
    if (/\.py$/i.test(nome)) return checarPython(abs);
    if (/\.go$/i.test(nome)) return checarGo(abs);
    if (/\.rs$/i.test(nome)) return checarRust(abs);
    if (!TS.test(nome) && !JS.test(nome)) return null;
    const ts = acharTs(path.dirname(abs));
    if (ts) return checarTs(ts, raiz, abs);
    // JSX em .js é erro para o node, não para o projeto.
    return /\.[mc]?js$/i.test(nome) && !/<\/|\/>/.test(lerTexto(abs)) ? checarNode(abs) : null;
  } catch {
    return null; // conferência é ajuda: falha dela não pode derrubar a edição
  }
}

// Nome sem import, nome importado do módulo errado, extensão faltando em ESM (NodeNext) e import type (verbatimModuleSyntax).
const SEM_IMPORT = [2304, 2503, 2552];
const NOME_ERRADO = [2305, 2459, 2460, 2614, 2724];
const MODULO_ERRADO = [2307];
const EXTENSAO_IMPORT = [2834, 2835];
const SO_TIPO = [1484];
const erroDeImport = (erros) => erros.some((e) => [...SEM_IMPORT, ...NOME_ERRADO, ...MODULO_ERRADO, ...EXTENSAO_IMPORT, ...SO_TIPO].includes(e.codigo));

const servicos = new Map();
function servico(ts, proj, abs) {
  const id = chave(proj.arquivo);
  const guardado = servicos.get(id) || { nomes: new Set(proj.fileNames), rascunho: null };
  guardado.nomes.add(barras(abs));
  servicos.set(id, guardado);
  if (guardado.s) return guardado;
  // Rascunho: texto que ainda não foi gravado, com versão própria para o serviço notar a troca.
  const doRascunho = (f) => (guardado.rascunho && chave(f) === guardado.rascunho.chave ? guardado.rascunho : null);
  const { sys } = ts;
  const options = { ...proj.options, rootDir: undefined, composite: false, incremental: false, tsBuildInfoFile: undefined, noEmit: true };
  guardado.s = ts.createLanguageService({
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...guardado.nomes].filter((f) => fs.existsSync(f)),
    getScriptVersion: (f) => { if (doRascunho(f)) return doRascunho(f).versao; try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return '0'; } },
    getScriptSnapshot: (f) => { const texto = doRascunho(f)?.texto ?? (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null); return texto === null ? undefined : ts.ScriptSnapshot.fromString(texto); },
    getCurrentDirectory: () => path.dirname(proj.arquivo),
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    useCaseSensitiveFileNames: () => sys.useCaseSensitiveFileNames,
    fileExists: sys.fileExists, readFile: sys.readFile, readDirectory: sys.readDirectory, directoryExists: sys.directoryExists, getDirectories: sys.getDirectories, realpath: sys.realpath,
  }, ts.createDocumentRegistry());
  return guardado;
}

const aplicarMudancas = (texto, mudancas) => [...mudancas].sort((a, b) => b.span.start - a.span.start)
  .reduce((t, m) => t.slice(0, m.span.start) + m.newText + t.slice(m.span.start + m.span.length), texto);

// Tira do import o nome que o módulo não exporta, ou o import inteiro de módulo que não existe.
function semImportsErrados(ts, sf, diagnosticos) {
  const cortes = [];
  const em = (no, d) => d.start >= no.getStart(sf) && d.start < no.end;
  for (const no of sf.statements.filter((s) => ts.isImportDeclaration(s))) {
    const daqui = diagnosticos.filter((d) => em(no, d));
    if (!daqui.length) continue;
    const nomes = no.importClause?.namedBindings && ts.isNamedImports(no.importClause.namedBindings) ? no.importClause.namedBindings : null;
    const ruins = nomes ? nomes.elements.filter((e) => daqui.some((d) => NOME_ERRADO.includes(d.code) && em(e, d))) : [];
    const inteiro = daqui.some((d) => MODULO_ERRADO.includes(d.code)) || (ruins.length && ruins.length === nomes.elements.length && !no.importClause.name);
    if (inteiro) cortes.push({ span: { start: no.getStart(sf), length: no.end - no.getStart(sf) }, newText: '' });
    else if (ruins.length) cortes.push({ span: { start: nomes.getStart(sf), length: nomes.end - nomes.getStart(sf) }, newText: `{ ${nomes.elements.filter((e) => !ruins.includes(e)).map((e) => e.getText(sf)).join(', ')} }` });
  }
  return aplicarMudancas(sf.text, cortes);
}

// Conserta extensão faltando em import relativo (TS2834/TS2835) e import type obrigatório (TS1484) sem gastar turno do modelo.
function ajustarExtensaoETipo(ts, s, sf, diagnosticos, formato) {
  const mudancas = [];
  for (const d of diagnosticos) {
    if (EXTENSAO_IMPORT.includes(d.code) && d.start !== undefined) {
      const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ');
      const m = msg.match(/Did you mean '([^']+)'/);
      if (m) {
        const atual = sf.text.slice(d.start, d.start + (d.length || 0));
        const aspa = atual[0] === '"' ? '"' : "'";
        mudancas.push({ span: { start: d.start, length: d.length || 0 }, newText: `${aspa}${m[1]}${aspa}` });
      }
    } else if (SO_TIPO.includes(d.code) && d.start !== undefined) {
      const fixes = s.getCodeFixesAtPosition(sf.fileName, d.start, d.start + (d.length || 0), [d.code], formato, {});
      const trechos = fixes[0]?.changes?.filter((c) => chave(c.fileName) === chave(sf.fileName)).flatMap((c) => c.textChanges) || [];
      mudancas.push(...trechos);
    }
  }
  if (!mudancas.length) return sf.text;
  // Filtra sobreposições para não corromper o texto se dois diagnósticos gerarem a mesma troca.
  const ordenadas = [...mudancas].sort((a, b) => a.span.start - b.span.start);
  const seguras = [];
  for (const m of ordenadas) {
    const prev = seguras.at(-1);
    if (!prev || m.span.start >= prev.span.start + prev.span.length) seguras.push(m);
  }
  return aplicarMudancas(sf.text, seguras);
}

// Em arquivos JS/MJS, remove automaticamente imports de módulo inventado que só trazem símbolos já globais (ex.: import { Error } from 'std:errors').
function removerGlobaisInventadosJs(ts, raiz, abs, original) {
  const sf = ts.createSourceFile(abs, original, ts.ScriptTarget.Latest, true);
  const cortes = [];
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !s.moduleSpecifier) continue;
    const nome = s.moduleSpecifier.text;
    if (/^\.{1,2}\//.test(nome)) continue;
    if (jaSaoGlobais(ts, s) && (pacoteInventado(ts, raiz, abs, nome) || /^https?:/.test(nome))) {
      let fim = s.end;
      if (original[fim] === '\r' && original[fim + 1] === '\n') fim += 2;
      else if (original[fim] === '\n') fim += 1;
      cortes.push({ span: { start: s.getStart(sf), length: fim - s.getStart(sf) }, newText: '' });
    }
  }
  return cortes.length ? aplicarMudancas(original, cortes) : null;
}

// Conserto mecânico de imports, pelo próprio TypeScript: acerta os que faltam ou vieram do módulo errado (só com o que o projeto já usa) ou tira os que sobraram.
// Fazer o modelo reescrever tudo por causa de um import custa minutos e às vezes estraga o resto. Devolve o texto novo ou null.
function ajustarImports(raiz, abs, sobrando, erros) {
  let guardado;
  try {
    const ts = acharTs(path.dirname(abs));
    if (!ts) return null;
    if (!TS.test(abs)) {
      if (!JS.test(abs) || sobrando) return null;
      return removerGlobaisInventadosJs(ts, raiz, abs, fs.readFileSync(abs, 'utf8'));
    }
    const proj = projetoTs(ts, raiz, abs);
    if (!proj) return null;
    guardado = servico(ts, proj, abs);
    const { s } = guardado;
    const escopo = { type: 'file', fileName: barras(abs) };
    const original = fs.readFileSync(abs, 'utf8');
    const formato = ts.getDefaultFormatCodeSettings(original.includes('\r\n') ? '\r\n' : '\n');
    let atual = original;
    if (!sobrando) {
      const sf = s.getProgram().getSourceFile(barras(abs));
      // Só o que foi acusado: em teste, o import de módulo que ainda vai nascer tem de ficar.
      const acusado = (f, d) => erros.some((e) => e.codigo === d.code && e.linha === f.getLineAndCharacterOfPosition(d.start).line + 1);
      const extDiag = s.getSemanticDiagnostics(barras(abs)).filter((d) => EXTENSAO_IMPORT.includes(d.code) && acusado(sf, d));
      if (extDiag.length) {
        atual = ajustarExtensaoETipo(ts, s, sf, extDiag, formato);
        if (atual !== original) guardado.rascunho = { chave: chave(abs), texto: atual, versao: `r${Date.now()}a` };
      }
      // Depois de acertar a extensão (ex.: ./tipos -> ./tipos.js), o TS consegue ver TS1484 (import type) no módulo resolvido.
      const sf2 = s.getProgram().getSourceFile(barras(abs));
      const tipoDiag = s.getSemanticDiagnostics(barras(abs)).filter((d) => SO_TIPO.includes(d.code));
      if (tipoDiag.length) {
        const comTipo = ajustarExtensaoETipo(ts, s, sf2, tipoDiag, formato);
        if (comTipo !== atual) {
          atual = comTipo;
          guardado.rascunho = { chave: chave(abs), texto: atual, versao: `r${Date.now()}b` };
        }
      }
      const sf3 = s.getProgram().getSourceFile(barras(abs));
      const diagnosticos = s.getSemanticDiagnostics(barras(abs)).filter((d) => [...NOME_ERRADO, ...MODULO_ERRADO].includes(d.code) && acusado(sf3, d));
      const semErrados = semImportsErrados(ts, sf3, diagnosticos);
      if (semErrados !== atual) {
        atual = semErrados;
        guardado.rascunho = { chave: chave(abs), texto: atual, versao: `r${Date.now()}c` };
      }
    }
    const mudancas = sobrando
      ? s.organizeImports({ ...escopo, mode: 'RemoveUnused' }, formato, {})
      : s.getCombinedCodeFix(escopo, 'fixMissingImport', formato, {}).changes;
    const trechos = mudancas.filter((m) => chave(m.fileName) === chave(abs)).flatMap((m) => m.textChanges);
    const novo = aplicarMudancas(atual, trechos);
    return novo === original ? null : novo;
  } catch {
    return null;
  } finally {
    if (guardado) guardado.rascunho = null;
  }
}

// Grava o conserto só se ele diminuir os erros. "conferir" devolve os erros do arquivo como está no disco.
export function consertarImports(raiz, abs, { gravar, conferir, sobrando = false }) {
  const antes = conferir();
  if (!antes.length || (!sobrando && !erroDeImport(antes))) return { erros: antes, mudou: false };
  const original = fs.readFileSync(abs, 'utf8');
  const novo = ajustarImports(raiz, abs, sobrando, antes);
  if (!novo) return { erros: antes, mudou: false };
  gravar(novo);
  const depois = conferir();
  if (depois.length < antes.length) return { erros: depois, mudou: true };
  gravar(original);
  return { erros: antes, mudou: false };
}

export const textoDosErros = (erros, max = MAX_ERROS) => [
  ...erros.slice(0, max).map((e) => `linha ${e.linha}: ${e.codigo ? `TS${e.codigo} ` : ''}${e.texto}`),
  ...(erros.length > max ? [`… +${erros.length - max} erro(s)`] : []),
].join('\n');

// Declarações reais dos arquivos que a task manda ler: sem elas o modelo inventa método e tipo.
export function assinaturas(raiz, arquivos, { max = 6000, porArquivo = 1800 } = {}) {
  const partes = [];
  let total = 0;
  for (const abs of arquivos) {
    if (!TS.test(abs) || /\.d\.[mc]?ts$/i.test(abs) || !fs.existsSync(abs)) continue;
    try {
      const ts = acharTs(path.dirname(abs));
      const proj = ts && projetoTs(ts, raiz, abs);
      if (!proj) continue;
      const p = programa(ts, proj, [abs], { noEmit: false, declaration: true, declarationMap: false, emitDeclarationOnly: true, noEmitOnError: false });
      let saida = '';
      p.emit(p.getSourceFile(barras(abs)), (f, texto) => { if (/\.d\.[mc]?ts$/i.test(f)) saida = texto; }, undefined, true);
      saida = saida.replace(/^import .*;\r?\n/gm, '').replace(/^export \{\};\s*$/m, '').trim();
      if (!saida) continue;
      let parte = `// ${relativo(raiz, abs) ?? abs}\n${saida.length > porArquivo ? `${saida.slice(0, porArquivo)}\n// … cortado` : saida}`;
      const sobra = max - total;
      if (parte.length > sobra) {
        if (sobra < 300) continue;
        parte = `${parte.slice(0, sobra - 15)}\n// … cortado`;
      }
      partes.push(parte);
      total += parte.length;
    } catch { /* arquivo que não gera declaração fica de fora */ }
  }
  return partes.join('\n\n');
}
