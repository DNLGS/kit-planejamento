// Arquivo novo escrito por partes: primeiro o esqueleto, depois uma função por vez, cada uma conferida antes da próxima.
// Modelo local erra muito menos assim do que com o arquivo inteiro numa resposta só.
import fs from 'node:fs';
import path from 'node:path';
import { ehConfigDeLint, ehConfigDeTeste, lerLista, lerTexto } from './caminhos.mjs';
import { acharTs, assinaturas, checar, consertarImports, textoDosErros } from './checar.mjs';
import { mapa, textoDoMapa } from './mapa.mjs';
import { citados } from './pacote.mjs';
import { ordenar } from './procurar.mjs';
import { semTestador } from './tarefas.mjs';

export const MARCA = 'KIT: falta escrever';
const TENTATIVAS = 4;
const semLinha = (erro) => String(erro).replace(/\blinha \d+/g, 'linha');
// Repetir com a mesma temperatura devolve o mesmo erro; com min_p=0.05, 0.75 mantém diversidade sem degradar sintaxe.
const TEMPERATURAS = [0.1, 0.3, 0.55, 0.75];
const CALA_ERRO = /@ts-(ignore|nocheck|expect-error)|\bas\s+any\b|\bas\s+unknown\s+as\b/;
const MAX_ARQUIVO_PROMPT = 6500;
const PALAVRAS_CHAVE = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'import', 'export', 'new', 'typeof', 'await', 'throw']);
// Import que só o corpo usa sobra enquanto o corpo não existe.
const SEM_USO = new Set([6133, 6138, 6192, 6196, 6198]);

const SISTEMA = [
  'Você é programador. Responda só com um bloco de código, sem explicação.',
  'Siga o pedido e o CONTRATO ao pé da letra: nome, assinatura, SQL, mensagem e código de erro iguais aos escritos lá. Não troque uma função pedida por outra solução.',
  'Copie do EXEMPLO e das DECLARAÇÕES o jeito de chamar cada coisa. Não invente método, import nem parâmetro. Nada de any, "as" nem @ts-ignore para calar erro.',
].join('\n');

const abrir = (ts, nome, texto) => ts.createSourceFile(path.basename(nome), texto, ts.ScriptTarget.Latest, true);

// Funções do arquivo e métodos de classe com corpo. "alvo" é o trecho a trocar inteiro; função dentro de função não conta.
// comConstrutor=true inclui constructor(...) para edição pontual (editar_funcao) e correção pelo teste;
// fora daí (esvaziar o esqueleto no porPartes), o construtor fica intacto para não sumirem os campos da classe.
function funcoes(ts, sf, { comConstrutor = false } = {}) {
  const r = [];
  const por = (no, nome, dono, alvo = no) => { if (no.body && ts.isBlock(no.body)) r.push({ no, nome, dono, alvo }); };
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s)) por(s, s.name?.text || 'default', '');
    else if (ts.isClassDeclaration(s)) {
      for (const m of s.members) {
        if (ts.isMethodDeclaration(m)) por(m, m.name.getText(sf), s.name?.text || '');
        else if (comConstrutor && ts.isConstructorDeclaration(m)) por(m, 'constructor', s.name?.text || '');
      }
    } else if (ts.isVariableStatement(s) && s.declarationList.declarations.length === 1) {
      const d = s.declarationList.declarations[0];
      if (d.initializer && ts.isIdentifier(d.name) && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) por(d.initializer, d.name.text, '', s);
    }
  }
  return r;
}

const recuo = (texto, pos) => texto.slice(texto.lastIndexOf('\n', pos - 1) + 1).match(/^[ \t]*/)[0];

// Texto do nó com o recuo do lugar para onde vai. Guia: a linha da última chave. Linha dentro de `texto` fica como está, para não mudar o conteúdo.
function comRecuo(ts, sf, no, alvo) {
  const inicio = no.getStart(sf);
  const atual = recuo(sf.text, no.end);
  const poe = alvo.startsWith(atual) ? alvo.slice(atual.length) : '';
  const tira = !poe && atual.startsWith(alvo) ? atual.length - alvo.length : 0;
  if (!poe && !tira) return no.getText(sf);
  const textos = [];
  const visitar = (x) => {
    if ([ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail].includes(x.kind)) textos.push([x.getStart(sf), x.end]);
    ts.forEachChild(x, visitar);
  };
  visitar(no);
  let pos = inicio;
  return no.getText(sf).split('\n').map((linha, i) => {
    const aqui = pos;
    pos += linha.length + 1;
    if (!i || !linha.trim() || textos.some(([a, b]) => a < aqui && aqui < b)) return linha;
    return poe ? poe + linha : linha.slice(Math.min(tira, linha.match(/^[ \t]*/)[0].length));
  }).join('\n');
}
const trocarTrecho = (texto, ini, fim, novo) => texto.slice(0, ini) + novo + texto.slice(fim);

// O kit esvazia os corpos: pedir ao modelo não basta, ele adianta o código e erra tudo de uma vez.
export function esvaziar(ts, nome, texto, so = null) {
  const sf = abrir(ts, nome, texto);
  const lista = funcoes(ts, sf, { comConstrutor: Boolean(so) }).filter((f) => !so || (f.nome === so.nome && f.dono === so.dono));
  let novo = texto;
  for (const { no, alvo } of [...lista].reverse()) {
    const r = recuo(texto, alvo.getStart(sf));
    // Do fim da assinatura, e não da chave: comentário copiado do CONTRATO ("// string") ficaria no meio e comentaria a chave que o kit abre.
    novo = trocarTrecho(novo, no.body.pos, no.body.end, ` {\n${r}  throw new Error('${MARCA}');\n${r}}`);
  }
  return novo;
}

// As funções do arquivo com o texto, a assinatura e as linhas de cada uma.
export function funcoesDe(ts, nome, texto) {
  const sf = abrir(ts, nome, texto);
  const linha = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  return funcoes(ts, sf, { comConstrutor: true }).map((f) => ({ nome: f.nome, dono: f.dono, texto: f.alvo.getText(sf), linha: linha(f.alvo.getStart(sf)), fim: linha(f.alvo.end), margem: recuo(texto, f.alvo.getStart(sf)), assinatura: texto.slice(f.alvo.getStart(sf), f.no.body.pos).trim() }));
}

const interna = (ts, f) => (f.alvo.modifiers || []).some((m) => m.kind === ts.SyntaxKind.PrivateKeyword) || /^#/.test(f.nome)
  || (!f.dono && !(f.alvo.modifiers || []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword));

// Funções que ainda faltam. As internas primeiro: as outras chamam elas.
export function faltantes(ts, nome, texto) {
  const sf = abrir(ts, nome, texto);
  return funcoes(ts, sf).filter((f) => f.no.body.getText(sf).includes(MARCA))
    .map((f) => ({ nome: f.nome, dono: f.dono, interna: interna(ts, f), margem: recuo(texto, f.alvo.getStart(sf)), assinatura: texto.slice(f.alvo.getStart(sf), f.no.body.pos).trim() }))
    .sort((a, b) => Number(b.interna) - Number(a.interna));
}

const IMPORT = /^[ \t]*import\b(?:[^'";]*\bfrom\s*)?\s*['"][^'"\n]+['"][^\n;]*;?[ \t]*\n?/gm;

// Junta ao arquivo os imports que a função trouxe, sem repetir módulo nem nome.
function juntarImports(ts, nome, texto, novos) {
  let atual = texto;
  for (const linha of novos) {
    const novo = abrir(ts, nome, linha).statements.find((s) => ts.isImportDeclaration(s));
    if (!novo) continue;
    const sf = abrir(ts, nome, atual);
    const existentes = sf.statements.filter((s) => ts.isImportDeclaration(s));
    const nomes = (d) => (d.importClause?.namedBindings && ts.isNamedImports(d.importClause.namedBindings) ? d.importClause.namedBindings.elements : null);
    const doModulo = existentes.filter((d) => d.moduleSpecifier.text === novo.moduleSpecifier.text);
    const local = (e) => e.name.text;
    const tem = new Set(existentes.flatMap((d) => [...(nomes(d) || []).map(local), d.importClause?.name?.text].filter(Boolean)));
    const pedidos = nomes(novo);
    if (pedidos) {
      const faltam = pedidos.filter((e) => !tem.has(local(e)));
      if (!faltam.length) continue;
      const soTipo = novo.importClause.isTypeOnly;
      const mesmo = doModulo.find((d) => nomes(d) && Boolean(d.importClause.isTypeOnly) === Boolean(soTipo));
      const textos = faltam.map((e) => e.getText());
      if (mesmo) {
        const lista = mesmo.importClause.namedBindings;
        atual = trocarTrecho(atual, lista.getStart(sf), lista.end, `{ ${[...lista.elements.map((e) => e.getText(sf)), ...textos].join(', ')} }`);
        continue;
      }
      const fim = existentes.at(-1)?.end ?? 0;
      atual = trocarTrecho(atual, fim, fim, `${fim ? '\n' : ''}import ${soTipo ? 'type ' : ''}{ ${textos.join(', ')} } from '${novo.moduleSpecifier.text}';${fim ? '' : '\n'}`);
    } else if (!doModulo.length) {
      const fim = existentes.at(-1)?.end ?? 0;
      atual = trocarTrecho(atual, fim, fim, `${fim ? '\n' : ''}${linha.trim()}${fim ? '' : '\n'}`);
    }
  }
  return atual;
}

// Decorator, export e private vêm do esqueleto: função devolvida sem eles muda o que o arquivo faz sem erro de compilação.
const marcas = (f, sf) => [...(f.alvo.modifiers || []), ...f.no.parameters.flatMap((p) => p.modifiers || [])].map((m) => m.getText(sf)).filter((m) => m !== 'async');

// Põe no arquivo a função que o modelo devolveu. Devolve { texto } ou { erro } com o que dizer a ele.
// Erro de sintaxe com o lugar: parêntese que ficou aberto aponta para onde abriu, porque o compilador só reclama no fim.
function problemaDeSintaxe(ts, sf, codigo, pula) {
  const d = sf.parseDiagnostics[0];
  let aberta = null;
  const visitar = (x) => {
    if (ts.isCallExpression(x) && !x.getText(sf).endsWith(')')) aberta = x;
    ts.forEachChild(x, visitar);
  };
  visitar(sf);
  const linhas = codigo.split('\n');
  const linhaDe = (pos) => Math.min(Math.max(sf.getLineAndCharacterOfPosition(pos).line - pula, 0), linhas.length - 1);
  const n = linhaDe(aberta ? aberta.expression.end : d.start);
  const erro = aberta ? `o parêntese aberto em "${linhas[n].trim()}" não foi fechado` : ts.flattenDiagnosticMessageText(d.messageText, ' ').replace(/\.$/, '');
  return { erro, marcado: linhas.map((l, i) => (i === n ? `${l} // ← ERRO: ${erro}` : l)).join('\n') };
}

export function encaixar(ts, nome, texto, { nome: alvo, dono }, resposta) {
  const imports = resposta.match(IMPORT) || [];
  const corpo = resposta.replace(IMPORT, '').trim();
  let achada = null;
  let problema = null;
  // Método só se lê dentro de uma classe; a resposta com a classe inteira, não. O erro que vale é o da primeira leitura.
  const naClasse = `class KitParte {\n${corpo}\n}`;
  for (const tentativa of dono && !/^\s*(export\s+)?(default\s+)?(abstract\s+)?class\s/m.test(corpo) ? [naClasse, corpo] : [corpo, naClasse]) {
    const sf = abrir(ts, nome, tentativa);
    if (sf.parseDiagnostics?.length) {
      problema ||= problemaDeSintaxe(ts, sf, corpo, tentativa === corpo ? 0 : 1);
      continue;
    }
    const f = funcoes(ts, sf, { comConstrutor: alvo === 'constructor' }).find((x) => x.nome === alvo);
    if (f) { achada = { f, sf, texto: tentativa }; break; }
    problema = { erro: `não veio ${alvo} com corpo entre chaves` };
  }
  if (!achada) return { erro: `Resposta recusada: ${problema.erro}. Devolva só ${alvo}, inteiro.`, marcado: problema.marcado };
  if (achada.f.no.body.getText(achada.sf).includes(MARCA)) return { erro: `Resposta recusada: ${alvo} veio sem o código.` };

  const sf = abrir(ts, nome, texto);
  const velha = funcoes(ts, sf, { comConstrutor: alvo === 'constructor' }).find((x) => x.nome === alvo && x.dono === dono);
  if (!velha) return { erro: `${alvo} não está mais no arquivo` };
  const { f } = achada;
  const trazidas = marcas(f, achada.sf);
  const lugar = recuo(texto, velha.alvo.getStart(sf));
  let novo = comRecuo(ts, achada.sf, f.alvo, lugar);
  if (marcas(velha, sf).some((m) => !trazidas.includes(m))) {
    let cabeca = texto.slice(velha.alvo.getStart(sf), velha.no.body.getStart(sf));
    const ehAsync = (x) => (x.no.modifiers || []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    if (ehAsync(f) && !ehAsync(velha)) {
      const onde = (velha.no.name && velha.alvo === velha.no && ts.isMethodDeclaration(velha.no) ? velha.no.name : velha.no).getStart(sf) - velha.alvo.getStart(sf);
      const antes = ts.isFunctionDeclaration(velha.no) ? cabeca.search(/\bfunction\b/) : onde;
      cabeca = `${cabeca.slice(0, antes)}async ${cabeca.slice(antes)}`;
    }
    novo = cabeca + comRecuo(ts, achada.sf, f.no.body, lugar);
  }
  return { texto: juntarImports(ts, nome, trocarTrecho(texto, velha.alvo.getStart(sf), velha.alvo.end, novo), imports) };
}

// Pedido sem os itens das outras funções ("- outra(...): ..." e o que está recuado abaixo). O que vale para todas fica.
// Contexto cheio de coisa que não é desta função é o que faz o modelo pequeno misturar uma com a outra.
export function semOutras(texto, nome, todas) {
  const outras = todas.filter((x) => x !== nome).map((x) => x.replace(/[$#]/g, '\\$&'));
  if (!outras.length) return String(texto || '').trim();
  const deOutra = new RegExp(`^\\s*(?:[-*•]|\\d+[.)])\\s*[\`*]*(?:(?:export|default|public|private|protected|static|async|function|const)\\s+)*(?:${outras.join('|')})(?![\\w$])`);
  const margem = (l) => l.match(/^\s*/)[0].length;
  const r = [];
  let pular = -1;
  for (const l of String(texto || '').split('\n')) {
    if (pular >= 0 && (!l.trim() || margem(l) > pular)) continue;
    pular = deOutra.test(l) ? margem(l) : -1;
    if (pular < 0) r.push(l);
  }
  return r.join('\n').trim();
}

// O fechamento da cerca pode vir recuado ou colado na última linha: deixado no código, vira "Unterminated template literal".
const codigoDe = (texto) => {
  const s = String(texto || '');
  return (s.match(/```[\w-]*[ \t]*\r?\n([\s\S]*?)(?:\r?\n[ \t]*```|```\s*$|$)/)?.[1] ?? s).replace(/\r\n/g, '\n').trim();
};

// Quem usa os outros vai por último: o serviço antes do controller, o controller antes do módulo que registra os dois.
const PESO = [/(^|[._-])(tipos?|types?|modelos?|models?|schemas?|contratos?|const(antes|ants)?|erros?|errors?)\b/i, /(^|[._-])(controllers?|rotas?|routes?|routers?|handlers?|paginas?|pages?|views?|telas?)\b/i, /(^|[._-])(modulos?|modules?|index|main|app|server)\b/i];
const peso = (caminho) => {
  const nome = path.basename(caminho).replace(/\.\w+$/, '');
  if (PESO[2].test(nome)) return 3;
  if (PESO[1].test(nome)) return 2;
  return PESO[0].test(nome) ? 0 : 1;
};

// Pedido que nomeia arquivos da task é sobre eles, não sobre todos.
function doPedido(task, pedido, caminhos) {
  const citado = (c) => pedido.includes(c) || pedido.includes(path.basename(c));
  return (task?.escrita || []).some((a) => citado(a.caminho)) ? caminhos.filter(citado) : caminhos;
}

// Arquivos da task que valem o modo por partes: código novo (ou começado e parado no meio) que o parser do projeto entende.
export function arquivosPorPartes({ task, dir, pedido, testes = false }) {
  const candidatos = (task?.escrita || []).filter(({ caminho, teste }) => {
    if (Boolean(teste) !== Boolean(testes) || /[*?]/.test(caminho) || !/\.[mc]?[jt]sx?$/i.test(caminho) || /\.d\.[mc]?ts$/i.test(caminho)) return false;
    if (ehConfigDeTeste(caminho) || ehConfigDeLint(caminho)) return false;
    const abs = path.resolve(dir, caminho);
    if (fs.existsSync(abs) && fs.statSync(abs).size > 0 && (testes || !lerTexto(abs).includes(MARCA))) return false;
    let pasta = path.dirname(abs);
    while (!fs.existsSync(pasta) && path.dirname(pasta) !== pasta) pasta = path.dirname(pasta);
    return Boolean(acharTs(pasta));
  }).map((a) => a.caminho).sort((a, b) => peso(a) - peso(b));
  return doPedido(task, pedido, candidatos);
}

// Casos listados em TESTES da task (separados por "·" ou itens de lista).
export function casosDeTeste(task) {
  const bruto = String(task?.campos?.TESTES || '').trim();
  if (!bruto || /^nenhum/i.test(bruto)) return [];
  const linhas = bruto.split('\n').flatMap((l) => l.split(/\s*·\s*/)).map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
  return linhas;
}

// Arquivos da task que ainda dependem de edição depois dos novos. Teste só é dele quando a task não tem testador.
export function restantes({ task, novos, pedido }) {
  return doPedido(task, pedido, (task?.escrita || []).filter((a) => !novos.includes(a.caminho) && (!a.teste || semTestador(task))).map((a) => a.caminho));
}

// Da task, só o que serve para escrever o código: escopo, comandos e dependências são assunto do kit.
const CAMPOS_DO_CODIGO = { OBJ: 'OBJ', LIB: 'LIB', CONTRATO: 'CONTRATO', ESQUELETO: 'ESQUELETO', FAZER: 'FAZER', TESTES: 'TESTES', NUNCA: 'NUNCA' };
export const taskEnxuta = (task) => [`TASK ${task.titulo}`, ...Object.entries(CAMPOS_DO_CODIGO).filter(([k]) => task.campos[k]?.trim() && !/^nenhum/i.test(task.campos[k])).map(([k, n]) => `${n}: ${task.campos[k].trim()}`)].join('\n');

// Em tokens: a resposta e o arquivo que vai crescendo. O resto do contexto é do que o modelo precisa consultar.
const RESERVA = 2048 + 2500;
const LETRAS_POR_TOKEN = 3.2;

// O que o modelo consulta para o código combinar com o projeto: as declarações reais, um arquivo que já funciona e a task.
// "prontos": arquivos desta task escritos antes deste.
// Exemplo que não cabe inteiro: ficam os imports, a casca da classe e as funções mais parecidas com o pedido; as outras viram só a assinatura.
// Cortar o fim deixava de fora justamente a função que servia de modelo.
export function exemploQueCabe(ts, nome, texto, assunto, cabe) {
  if (texto.length <= cabe) return texto;
  const sf = abrir(ts, nome, texto);
  const lista = sf.parseDiagnostics?.length ? [] : funcoes(ts, sf);
  if (!lista.length) return null;
  const notas = ordenar(lista.map((f, i) => ({ i, rel: '', nome: f.nome, comentario: '', nota: '', corpo: f.alvo.getText(sf) })), assunto);
  const fora = new Set(lista.map((_, i) => i));
  const montar = () => [...lista.entries()].reverse().reduce((t, [i, { no }]) => (fora.has(i) ? trocarTrecho(t, no.body.getStart(sf), no.body.end, '{ … }') : t), texto);
  let melhor = montar();
  if (melhor.length > cabe) return null;
  for (const { item } of notas) {
    fora.delete(item.i);
    const com = montar();
    if (com.length <= cabe) melhor = com; else fora.add(item.i);
  }
  return fora.size < lista.length ? melhor : null;
}

export function montarBase({ cfg, dir, task, instrucao, contexto, prontos = [] }) {
  const existe = (a) => !/[*?]/.test(a.caminho) && fs.existsSync(path.resolve(dir, a.caminho)) && fs.statSync(path.resolve(dir, a.caminho)).isFile();
  const fixo = [taskEnxuta(task), citados(cfg, task.texto)].filter(Boolean).join('\n');
  let cabe = Math.max(3000, Math.floor((contexto - RESERVA) * LETRAS_POR_TOKEN) - fixo.length - instrucao.length);
  const partes = [];
  const por = (titulo, texto) => { if (texto) { partes.push(`${titulo}\n${texto}`); cabe -= texto.length; } };
  const lidos = task.leitura.filter((a) => existe(a) && !a.opcional);
  const deTipos = [...prontos, ...lidos.map((a) => a.caminho)].map((c) => path.resolve(dir, c));
  por('DECLARAÇÕES que você pode usar (o caminho está no comentário)', assinaturas(dir, [...new Set(deTipos)], { max: Math.min(6000, Math.floor(cabe / 2)) }));
  const outros = lidos.filter((a) => !/\.[mc]?tsx?$/i.test(a.caminho)).map((a) => textoDoMapa(a.caminho, mapa(path.resolve(dir, a.caminho), { faixa: a.faixa })));
  por('OUTROS ARQUIVOS (linha: declaração)', outros.join('\n').slice(0, Math.min(2000, Math.max(0, Math.floor(cabe / 3)))));
  for (const a of lerLista(task.campos.PADRAO).filter(existe)) {
    const abs = path.resolve(dir, a.caminho);
    const inteiro = lerTexto(abs).replace(/\r\n/g, '\n');
    const ts = !a.faixa && /\.[mc]?[jt]sx?$/i.test(a.caminho) ? acharTs(path.dirname(abs)) : null;
    const escolhido = ts && exemploQueCabe(ts, a.caminho, inteiro, `${task.titulo} ${task.campos.FAZER || ''} ${instrucao}`, cabe);
    const linhas = (escolhido || inteiro).split('\n').slice(...(a.faixa ? [a.faixa[0] - 1, a.faixa[1]] : []));
    // Exemplo cortado ainda mostra o estilo; menos que isso só ocupa espaço.
    while (linhas.length && linhas.join('\n').length > cabe) linhas.pop();
    if (linhas.length >= 15) por(`EXEMPLO, já funciona no projeto: ${a.caminho}`, `\`\`\`\n${linhas.join('\n').trimEnd()}\n\`\`\``);
  }
  return [...partes, fixo].join('\n\n');
}

// perguntar(messages, { temperatura }) → { texto, cortada } · gravar(rel, conteudo) → '' ou o motivo do bloqueio
// Pede um trecho ao modelo, encaixa no arquivo, grava e confere. aindaNaoExistem: arquivos da mesma task que virão depois; importar um deles não é erro deste.
export function escritor({ dir, rel, perguntar, gravar, aindaNaoExistem = [], semPrefill = false, guia = '', log = () => {} }) {
  const abs = path.resolve(dir, rel);
  const ts = () => acharTs(path.dirname(abs));
  const linguagem = /tsx?$/i.test(rel) ? 'ts' : 'js';
  const viraDepois = (e) => e.codigo === 2307 && aindaNaoExistem.some((c) => e.texto.includes(path.basename(c).replace(/\.\w+$/, '')));
  const erros = (tudo) => (checar(dir, abs) || []).filter((e) => !viraDepois(e) && (tudo || !SEM_USO.has(e.codigo)));
  const desfazer = (texto) => (texto === null ? fs.rmSync(abs, { force: true }) : fs.writeFileSync(abs, texto));

  // Código recusado com o erro ao lado da linha. Sem a marca, o modelo devolve o mesmo código; sem o código, perde o que já estava certo.
  // Erros fora do recorte da função (ex.: import ou cabeçalho da classe) também são mantidos para o modelo não ficar no escuro.
  const marcado = (alvo, lista) => {
    const bruto = lerTexto(abs);
    const linhas = bruto.split(/\r?\n/);
    for (const e of lista) if (linhas[e.linha - 1] !== undefined) linhas[e.linha - 1] += ` // ← ERRO: ${e.texto}`;
    const f = alvo && funcoes(ts(), abrir(ts(), rel, bruto), { comConstrutor: alvo.nome === 'constructor' }).find((x) => x.nome === alvo.nome && x.dono === alvo.dono);
    if (!f) return linhas.join('\n').trim();
    const linhaDe = (pos) => bruto.slice(0, pos).split('\n').length;
    const ini = linhaDe(f.alvo.getStart());
    const fim = linhaDe(f.alvo.end);
    const fora = lista.filter((e) => e.linha < ini || e.linha > fim).map((e) => `// linha ${e.linha} (fora de ${alvo.nome}): ${linhas[e.linha - 1]?.trim() || e.texto}`);
    const trecho = linhas.slice(ini - 1, fim).join('\n');
    return fora.length ? `${[...new Set(fora)].join('\n')}\n${trecho}` : trecho;
  };

  // Pede, encaixa, grava e confere; o erro volta para o modelo. Devolve { texto } aceito ou { erro }.
  // alvo: a função pedida (null = esqueleto). A resposta já começa com a assinatura dela: ele não repete o arquivo nem muda o contrato.
  // jaFalhou: erro com que a mesma função terminou da outra vez. Voltou igual: o modelo não tem saída nova, e insistir só gasta tempo.
  const tentar = async (alvo, pergunta, aplicar, anterior, { tentativas = TENTATIVAS, jaFalhou = '' } = {}) => {
    const prefillCompleto = `\`\`\`${linguagem}\n${alvo ? `${alvo.margem}${alvo.assinatura} {\n` : ''}`; // com o recuo do arquivo que ele está vendo
    const prefillLivre = `\`\`\`${linguagem}\n`;
    const vistos = new Set();
    let ultimo = '';
    let recado = '';
    let precisaImport = false;
    for (let n = 0; n < tentativas; n++) {
      // Se o erro anterior pede um import novo (ex.: node:crypto), não abre o corpo "{" no prefill para deixar o modelo escrever o import antes.
      const comeco = precisaImport ? prefillLivre : prefillCompleto;
      const sistema = guia ? `${SISTEMA}\n\n${guia}` : SISTEMA;
      const mensagens = [
        { role: 'system', content: sistema },
        { role: 'user', content: pergunta + recado },
        ...(semPrefill ? [] : [{ role: 'assistant', content: comeco }]),
      ];
      const r = await perguntar(mensagens, { temperatura: TEMPERATURAS[n] ?? TEMPERATURAS.at(-1), pensar: semPrefill });
      // Modelo que não continua a resposta começa de novo: vale o que ele escreveu.
      const recomecou = /^\s*(```|import\b|export\b|class\b|@\w)/.test(r.texto);
      // Recomeçou sem abrir a cerca: ele continuou a que o kit abriu, e o fechamento dela vem no fim.
      const inteira = /^\s*```/.test(r.texto) ? r.texto : prefillLivre + r.texto;
      const pareceInteira = recomecou || Boolean(alvo && r.texto.includes(alvo.nome));
      const candidatas = semPrefill
        ? (pareceInteira ? [r.texto, comeco + r.texto] : [comeco + r.texto, r.texto])
        : (recomecou ? [inteira] : [comeco + r.texto, r.texto]);
      const versoes = candidatas.map((x) => codigoDe(x).replace(/ *\/\/ ← ERRO:.*$/gm, ''));
      let novo = { erro: 'Resposta cortada por ser longa demais. Escreva mais curto.' };
      if (!r.cortada) {
        const lidas = versoes.map((v) => (CALA_ERRO.test(v) ? { erro: 'Não cale o compilador com any, "as unknown as" nem @ts-ignore: use o tipo certo.' } : aplicar(v)));
        // Conversa antes do bloco ("Claro:"): o erro que vale é o do código, não o da conversa.
        novo = lidas.find((x) => x.texto) || (/```[a-z]\w*[ \t]*\r?\n/i.test(r.texto) ? lidas.at(-1) : lidas[0]);
      }
      if (novo.texto) {
        const bloqueio = gravar(rel, novo.texto);
        if (bloqueio) return { erro: bloqueio, bloqueado: true };
        const { erros: lista } = consertarImports(dir, abs, { gravar: (t) => gravar(rel, t), conferir: () => erros(false) });
        if (!lista.length) return { texto: lerTexto(abs).replace(/\r\n/g, '\n') };
        ultimo = textoDosErros(lista);
        precisaImport = lista.some((e) => [2304, 2305, 2307, 2503].includes(e.codigo) || /\bimport\b/i.test(e.texto));
        const repetido = vistos.has(novo.texto);
        vistos.add(novo.texto);
        recado = repetido
          ? `\n\nVOCÊ JÁ TENTOU DUAS VEZES O MESMO CÓDIGO, e o compilador recusou:\n${ultimo}\nEscreva de outro jeito.`
          : `\n\nO COMPILADOR RECUSOU ESTE CÓDIGO. Corrija as linhas marcadas com ← ERRO e devolva ${alvo ? alvo.nome : 'o esqueleto'} inteiro, sem as marcas:\n\`\`\`${linguagem}\n${marcado(alvo, lista)}\n\`\`\``;
        desfazer(anterior);
      } else {
        ultimo = novo.erro;
        precisaImport = false;
        recado = `\n\nA TENTATIVA ANTERIOR FOI RECUSADA: ${ultimo}${novo.marcado ? `\nCorrija a linha marcada com ← ERRO e devolva o código inteiro, sem a marca:\n\`\`\`${linguagem}\n${novo.marcado}\n\`\`\`` : ''}`;
      }
      log(`[local] ${rel}: ${alvo ? alvo.nome : 'esqueleto'}, tentativa ${n + 1} recusada: ${ultimo.split('\n').slice(0, 3).join(' | ').slice(0, 400)}`);
      if (jaFalhou && n && semLinha(ultimo) === semLinha(jaFalhou)) break;
    }
    return { erro: ultimo };
  };
  return { abs, ts, linguagem, erros, tentar };
}

// Funções nomeadas em itens do pedido ("- nome(...):"): o esqueleto precisa trazer todas.
// Espaço antes do parêntese é prosa: "9. Participantes (emit e dest)" não pede função nenhuma.
const ITEM_FUNCAO = /^\s*(?:[-*•]|\d+[.)])\s*[`*]*(?:(?:export|default|public|private|protected|static|async|function|const)\s+)*([A-Za-z_$#][\w$]*)[`*]*\(/;

// Título que nomeia arquivo ("Arquivo novo src/ids.ts:") diz de quem são os itens abaixo dele, até o próximo título.
// Com mais de um arquivo novo, item fora de título não é cobrado: o kit não sabe de quem é.
export function funcoesPedidas(pedido, { rel = '', arquivos = [], novos = [] } = {}) {
  const citados = (l) => {
    const inteiros = arquivos.filter((a) => l.includes(a));
    return inteiros.length ? inteiros : arquivos.filter((a) => l.split(/[^\w.$-]+/).includes(path.basename(a)));
  };
  const solto = novos.length <= 1;
  const achadas = [];
  let vale = solto;
  for (const l of String(pedido || '').split('\n')) {
    const nome = l.match(ITEM_FUNCAO)?.[1];
    if (!nome && rel && (/:[\s*`]*$/.test(l) || /^\s*#/.test(l))) {
      const donos = citados(l);
      if (donos.length) vale = donos.includes(rel) && (solto || donos.length === 1);
      else if (/^[^\s\-•\d]/.test(l)) vale = solto;
    }
    if (nome && vale && !PALAVRAS_CHAVE.has(nome) && !achadas.includes(nome)) achadas.push(nome);
  }
  return achadas;
}

// Nomes que o bloco do CONTRATO exporta. Só vale quando a task tem um arquivo de código: com mais, não dá para saber de quem é cada um.
export function exportadosNoContrato(task) {
  const re = /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/gm;
  return [...new Set([...String(task?.campos?.CONTRATO || '').matchAll(re)].map((m) => m[1]))];
}

const MODULO_DE_TESTE = /^(node:test|vitest|@jest\/globals|bun:test)$/;

function exportados(ts, sf) {
  const nomes = new Set();
  for (const s of sf.statements) {
    if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) nomes.add(e.name.text);
    if (!(s.modifiers || []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) nomes.add(d.name.getText(sf));
    else if (s.name) nomes.add(s.name.text);
  }
  return nomes;
}

// Classe cujo construtor recebe valores e não guarda nenhum: o kit não pede o construtor depois, e os métodos nasceriam sem os campos.
const construtorVazio = (ts, sf) => sf.statements.filter((s) => ts.isClassDeclaration(s)).find((s) => s.members.some((m) => ts.isConstructorDeclaration(m)
  && m.body && !m.body.statements.length && m.parameters.length && !m.parameters.some((p) => p.modifiers?.length)))?.name?.text;

// Quando o arquivo cresce, colapsa corpos de funções já escritas sem relação com a atual para não estourar o contexto.
export function arquivoCompacto(ts, rel, texto, alvo, assunto, max = MAX_ARQUIVO_PROMPT) {
  if (texto.length <= max) return texto;
  const sf = abrir(ts, rel, texto);
  const lista = sf.parseDiagnostics?.length ? [] : funcoes(ts, sf);
  if (!lista.length) return texto;
  const manter = new Set(lista.map((x, i) => ((x.nome === alvo.nome && x.dono === alvo.dono) || x.no.body.getText(sf).includes(MARCA) || new RegExp(`\\b${x.nome.replace(/[$#]/g, '\\$&')}\\b`).test(assunto) ? i : -1)).filter((i) => i >= 0));
  const prontas = lista.map((x, i) => ({ i, x })).filter(({ i }) => !manter.has(i));
  const ordem = ordenar(prontas.map(({ i, x }) => ({ i, rel: '', nome: x.nome, comentario: '', nota: '', corpo: x.alvo.getText(sf) })), assunto);
  const montar = (colapsar) => [...lista.entries()].reverse().reduce((t, [i, { no }]) => (colapsar.has(i) ? trocarTrecho(t, no.body.getStart(sf), no.body.end, '{ /* já escrito */ }') : t), texto);
  const fora = new Set(prontas.map((p) => p.i));
  let melhor = montar(fora);
  for (const { item } of ordem) {
    fora.delete(item.i);
    const com = montar(fora);
    if (com.length <= max) melhor = com; else fora.add(item.i);
  }
  return melhor;
}

export async function escreverPorPartes({ dir, rel, base, pedido, perguntar, gravar, aindaNaoExistem = [], arquivos = [], novos = [], contrato = [], guia = '', log = () => {} }) {
  const { abs, ts, linguagem, erros, tentar } = escritor({ dir, rel, perguntar, gravar, aindaNaoExistem, guia, log });
  const antes = fs.existsSync(abs) ? lerTexto(abs) : null;

  let texto = antes;
  if (!antes?.includes(MARCA)) {
    const esperadas = funcoesPedidas(pedido, { rel, arquivos, novos });
    let avisouConstrutor = false;
    const r = await tentar(
      null,
      `${base}\n\nPEDIDO\n${pedido}\n\nESCREVA AGORA só o ESQUELETO de ${rel}: imports, tipos, classe, construtor e a assinatura completa de cada função, com o tipo de retorno. O construtor vai completo: guarda nos campos o que recebe e cria os que os métodos usam. Corpo de toda outra função: {} vazio. O kit pede o código de cada uma depois.`,
      (codigo) => {
        const sf = abrir(ts(), rel, codigo);
        if (!codigo || sf.parseDiagnostics?.length) return codigo ? problemaDeSintaxe(ts(), sf, codigo, 0) : { erro: 'Resposta vazia.' };
        if (sf.statements.some((s) => ts().isImportDeclaration(s) && MODULO_DE_TESTE.test(s.moduleSpecifier.text))) return { erro: `Isso é um arquivo de teste. ${rel} é o código que o teste usa: escreva o que o CONTRATO pede.` };
        const tem = exportados(ts(), sf);
        const semExport = contrato.filter((n) => !tem.has(n));
        if (semExport.length) return { erro: `Falta exportar no esqueleto o que o CONTRATO pede: ${semExport.join(', ')}.` };
        const semCampos = !avisouConstrutor && construtorVazio(ts(), sf);
        if (semCampos) {
          avisouConstrutor = true;
          return { erro: `O construtor de ${semCampos} está vazio: guarde nos campos o que ele recebe e crie os que os métodos vão usar.` };
        }
        if (esperadas.length >= 2) {
          const presentes = new Set(funcoes(ts(), sf).map((x) => x.nome));
          const faltando = esperadas.filter((n) => !presentes.has(n));
          if (faltando.length) return { erro: `Faltam no esqueleto: ${faltando.join(', ')}. Inclua todas as funções pedidas.` };
        }
        return { texto: `${esvaziar(ts(), rel, codigo).trimEnd()}\n` };
      },
      antes,
    );
    if (!r.texto) return { rel, criado: false, erro: r.erro, bloqueado: Boolean(r.bloqueado), feitas: [], faltam: [] };
    texto = r.texto;
  }

  const lista = faltantes(ts(), rel, texto);
  log(`[local] ${rel}: esqueleto pronto, ${lista.length} função(ões) para escrever`);
  const feitas = [];
  const falhas = new Map();
  const nomes = lista.map((f) => f.nome);
  // A que não saiu volta uma vez no fim, se outra ficou pronta depois dela: com as vizinhas escritas, o modelo tem de onde copiar a forma.
  const fila = lista.map((f) => ({ f }));
  for (const { f, prontas } of fila) {
    if (prontas === feitas.length) continue;
    const pedidoFuncao = semOutras(pedido, f.nome, nomes);
    const visao = arquivoCompacto(ts(), rel, texto, f, `${f.nome} ${pedidoFuncao}`);
    const r = await tentar(
      f,
      `${base}\n\nARQUIVO ATUAL, ${rel}:\n\`\`\`${linguagem}\n${visao.trimEnd()}\n\`\`\`\n\nPEDIDO\n${pedidoFuncao}\n\nESCREVA AGORA só ${f.dono ? `o método ${f.nome} da classe ${f.dono}` : `a função ${f.nome}`}, inteiro, com esta assinatura:\n${f.assinatura}\n\nNão repita o resto do arquivo. Precisa de import novo → ponha a linha do import antes.`,
      (codigo) => encaixar(ts(), rel, texto, f, codigo),
      texto,
      { jaFalhou: prontas === undefined ? '' : falhas.get(f) },
    );
    if (r.texto) { texto = r.texto; feitas.push(f.nome); falhas.delete(f); } else {
      falhas.set(f, r.erro);
      if (prontas === undefined) fila.push({ f, prontas: feitas.length });
    }
    log(`[local] ${rel}: ${f.nome} ${r.texto ? 'ok' : `não saiu (${String(r.erro).split('\n')[0].slice(0, 160)})`}`);
    if (r.bloqueado) break;
  }
  const faltam = [...falhas].map(([f, erro]) => ({ nome: f.nome, erro }));
  if (!faltam.length) consertarImports(dir, abs, { gravar: (t) => gravar(rel, t), conferir: () => erros(true), sobrando: true });
  return { rel, criado: true, feitas, faltam };
}

// Encaixa novos casos de teste no arquivo: dentro do último describe(...) se existir, senão no fim do arquivo.
export function anexarTestes(ts, nome, atual, novoBloco) {
  const imports = novoBloco.match(IMPORT) || [];
  const corpo = novoBloco.replace(IMPORT, '').trim();
  if (!corpo) return { erro: 'Resposta vazia: devolva os casos de teste pedidos.' };
  const sf = abrir(ts, nome, atual);
  // Procura o último describe(...) de nível raiz cujo callback é um bloco { ... } para inserir antes do "}".
  let posInserir = atual.length;
  let recuoAlvo = '';
  for (let i = sf.statements.length - 1; i >= 0; i--) {
    const st = sf.statements[i];
    if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression)) continue;
    if (!/\bdescribe\b/.test(st.expression.expression.getText(sf))) continue;
    const cb = st.expression.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
    if (cb && ts.isBlock(cb.body)) {
      posInserir = cb.body.end - 1;
      const baseRec = recuo(atual, st.getStart(sf));
      recuoAlvo = `${baseRec}  `;
      break;
    }
  }
  const blocoIndentado = recuoAlvo
    ? corpo.split('\n').map((l) => (l.trim() ? `${recuoAlvo}${l}` : l)).join('\n')
    : corpo;
  const antes = atual.slice(0, posInserir).trimEnd();
  const depois = atual.slice(posInserir);
  const combinado = `${antes}\n\n${blocoIndentado}\n${depois.replace(/^\n*/, '')}`;
  const sfNovo = abrir(ts, nome, combinado);
  if (sfNovo.parseDiagnostics?.length) {
    return { erro: ts.flattenDiagnosticMessageText(sfNovo.parseDiagnostics[0].messageText, ' ') };
  }
  return { texto: juntarImports(ts, nome, combinado, imports) };
}

// Arquivo de teste novo escrito em lotes curtos (2 casos por vez), validado pelo TypeScript (com aindaVaiNascer) a cada lote.
export async function escreverTestesPorPartes({ dir, rel, base, casos, vizinho = '', pedido, perguntar, gravar, guia = '', log = () => {} }) {
  const { abs, ts, linguagem, erros, tentar } = escritor({ dir, rel, perguntar, gravar, guia, log });
  const loteTam = 2;
  const lotes = [];
  for (let i = 0; i < casos.length; i += loteTam) lotes.push(casos.slice(i, i + loteTam));
  const guiaVizinho = vizinho ? `\n\nTESTE VIZINHO (copie a ferramenta e o estilo):\n\`\`\`${linguagem}\n${vizinho.trimEnd()}\n\`\`\`` : '';

  const primeiro = await tentar(
    null,
    `${base}${guiaVizinho}\n\nPEDIDO\n${pedido}\n\nESCREVA AGORA o início de ${rel}: imports, setup mínimo e os ${lotes[0].length} primeiro(s) caso(s) de teste:\n${lotes[0].map((c) => `- ${c}`).join('\n')}\n\nEscreva só estes casos agora (os próximos vêm depois). Não invente biblioteca fora do package.json.`,
    (codigo) => {
      const sf = abrir(ts(), rel, codigo);
      if (!codigo || sf.parseDiagnostics?.length) return codigo ? problemaDeSintaxe(ts(), sf, codigo, 0) : { erro: 'Resposta vazia.' };
      return { texto: `${codigo.trimEnd()}\n` };
    },
    null,
  );
  if (!primeiro.texto) return { rel, criado: false, erro: primeiro.erro, bloqueado: Boolean(primeiro.bloqueado), casosFeitos: 0, faltam: casos };
  let texto = primeiro.texto;
  let casosFeitos = lotes[0].length;
  const faltam = [];
  log(`[local] ${rel}: base do teste pronta (${casosFeitos}/${casos.length} casos)`);

  for (const lote of lotes.slice(1)) {
    const r = await tentar(
      null,
      `${base}\n\nARQUIVO ATUAL, ${rel}:\n\`\`\`${linguagem}\n${texto.slice(-5000).trimEnd()}\n\`\`\`\n\nESCREVA AGORA só os próximos ${lote.length} caso(s) de teste (apenas os blocos test/it, sem repetir o arquivo nem os imports que já existem):\n${lote.map((c) => `- ${c}`).join('\n')}`,
      (codigo) => anexarTestes(ts(), rel, texto, codigo),
      texto,
    );
    if (r.texto) {
      texto = r.texto;
      casosFeitos += lote.length;
      log(`[local] ${rel}: +${lote.length} caso(s) (${casosFeitos}/${casos.length})`);
    } else {
      faltam.push(...lote);
      log(`[local] ${rel}: lote falhou (${String(r.erro).split('\n')[0].slice(0, 140)})`);
      if (r.bloqueado) break;
    }
  }
  if (!faltam.length) consertarImports(dir, abs, { gravar: (t) => gravar(rel, t), conferir: () => erros(true), sobrando: true });
  return { rel, criado: true, casosFeitos, faltam };
}
