// O que o kit devolve ao modelo local quando ele inventa um nome ou quando o código compila e reprova no teste.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { checar, consertarImports } from '../nucleo/checar.mjs';
import { falhasDaSaida, quantasFalhas, simplificacaoSuspeita, trechoDaFalha } from '../nucleo/corrigir.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { exemploQueCabe } from '../nucleo/partes.mjs';
import { acharTypeScript, arquivosDoTs, mockOllama, projeto, TASK } from './apoio.mjs';

const ts = acharTypeScript();
const op = { skip: ts ? false : 'nenhum TypeScript nesta máquina' };
const dizer = (content) => ({ message: { role: 'assistant', content: typeof content === 'string' ? content : JSON.stringify(content) } });
const LIB = {
  'package.json': '{"name":"loja","dependencies":{"lib":"1","sem-instalar":"1"}}',
  'node_modules/lib/package.json': '{"name":"lib","version":"1.0.0","types":"index.d.ts","main":"index.js"}',
  'node_modules/lib/index.js': '',
  'node_modules/lib/index.d.ts': 'export interface Opcoes { limite: number; ordem?: string }\nexport declare class Cliente { enviar(texto: string, copias?: number): Promise<number>; fechar(): void; }\nexport declare function conectar(url: string): Cliente;\n',
  'src/banco.ts': 'export interface Filtro { uf: string; ano?: number }\nexport class Banco {\n  ler(id: string): string { return id; }\n  buscar(filtro: Filtro, limite: number): string[] { return [filtro.uf, String(limite)]; }\n}\nexport const criarBanco = () => new Banco();\n',
};
const conferir = (p, rel, texto) => {
  const abs = path.join(p.raiz, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, texto);
  return checar(p.raiz, abs).map((e) => `TS${e.codigo} ${e.texto}`);
};

test('invenção em teste: pacote, exportação e método que não existem são acusados; o que ainda vai nascer no projeto, não', op, (t) => {
  const p = projeto({ arquivos: { ...arquivosDoTs(ts), ...LIB } });
  t.after(p.fim);
  const em = (texto) => conferir(p, 'tests/caso.test.ts', texto);
  assert.match(em("import { x } from 'pacote-inventado';\nx();\n")[0], /^TS2307 .*pacote-inventado.*Esse pacote não existe neste projeto/);
  assert.match(em("import { existsSinc } from 'node:fz';\nexistsSinc();\n")[0], /^TS2307/);
  assert.match(em("import { Servidor } from 'lib';\nnew Servidor();\n")[0], /^TS2305 .*Esse módulo tem: /);
  assert.match(em("import { Cliente } from 'lib';\nvoid new Cliente().enviarTudo('a');\n")[0], /^TS2339 .*Esse tipo tem: enviar, fechar\. Assinatura: enviar\(texto: string, copias\?: number.*\): Promise<number>/);
  assert.match(em("const r = { a: 1 };\nr.b;\n")[0], /^TS2339/, 'objeto escrito no próprio teste');
  assert.match(em("['a'].primeiro();\n")[0], /^TS2339/, 'método inventado do JavaScript');

  // Teste nasce antes do código: tudo isto o programador ainda vai criar.
  assert.deepEqual(em("import { futuro } from '../src/futuro.js';\nfuturo();\n"), []);
  assert.deepEqual(em("import { Nota } from '../src/banco.js';\nnew Nota();\n"), []);
  assert.deepEqual(em("import { Banco } from '../src/banco.js';\nnew Banco().gravar('a');\n"), []);
  assert.deepEqual(em("import { criarBanco } from '../src/banco.js';\nconst { nota } = criarBanco();\nnota;\n"), []);
  assert.deepEqual(em("import { futuro } from '../src/futuro.js';\nfuturo((c) => c.id);\n"), [], 'parâmetro sem tipo porque o módulo falta');
  assert.match(em('export const f = (c) => c;\n')[0], /^TS7006/, 'nada falta: o parâmetro sem tipo é erro do teste');
  assert.deepEqual(em("import { y } from 'sem-instalar';\ny();\n"), [], 'declarado no package.json e ainda não instalado');
  // No código continua tudo proibido.
  assert.equal(conferir(p, 'src/caso.ts', "import { futuro } from './futuro.js';\nfuturo();\n").length, 1);
});

test('invenção em teste: o conserto de imports não tira o import do módulo que ainda vai nascer', op, (t) => {
  const p = projeto({ arquivos: { ...arquivosDoTs(ts), ...LIB } });
  t.after(p.fim);
  const texto = "import { futuro } from '../src/futuro.js';\nimport { Banco } from 'lib';\nfuturo(new Banco().ler('a'));\n";
  conferir(p, 'tests/caso.test.ts', texto);
  const abs = path.join(p.raiz, 'tests/caso.test.ts');
  const r = consertarImports(p.raiz, abs, { gravar: (x) => fs.writeFileSync(abs, x), conferir: () => checar(p.raiz, abs) });
  assert.deepEqual([r.mudou, r.erros], [true, []]);
  assert.match(fs.readFileSync(abs, 'utf8'), /Banco \} from ['"]\.\.\/src\/banco\.js['"];\n[\s\S]*from '\.\.\/src\/futuro\.js'/);
});

test('erro de chamada mostra a assinatura real e os campos do tipo pedido', op, (t) => {
  const p = projeto({ arquivos: { ...arquivosDoTs(ts), ...LIB } });
  t.after(p.fim);
  const em = (corpo) => conferir(p, 'src/uso.ts', `import { Banco } from './banco.js';\nconst b = new Banco();\n${corpo}\n`)[0];
  assert.match(em("b.buscar('SP');"), /^TS2554 .*Assinatura: buscar\(filtro: Filtro, limite: number\): string\[\]\. Filtro = \{ uf: string; ano\?: number/);
  assert.match(em("b.buscar({ estado: 'SP' }, 1);"), /^TS2353 .*Filtro = \{ uf: string/);
  assert.match(em("b.lerPorId('1');"), /Esse tipo tem: ler, buscar\. Assinatura: ler\(id: string\): string/);
});

const PRONTO = TASK.replace('`npm test` verde', '`node --test tests/cfop.test.mjs` · `npm test` verdes');
const TESTE = "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { ano, validarCfop } from '../src/cfop.mjs';\n\ntest('ano', () => {\n  assert.equal(ano(), 2027);\n});\n\ntest('tira espaço do cfop', () => {\n  assert.equal(validarCfop(' 5102 '), '5102');\n});\n";
const ESQUELETO = dizer('```js\nexport function validarCfop(v) {}\n\nexport function ano() {}\n```');
const comTeste = () => projeto({ config: { local: { ativo: true, modelo: 'm', fallback: '' } }, arquivos: { ...arquivosDoTs(ts), 'tests/cfop.test.mjs': TESTE, 'docs/planos/cfop.md': `# Plano CFOP\n\n## Sprint 1\n\n${PRONTO}` } });
const rodar = async (p, respostas) => {
  const m = mockOllama(respostas);
  const r = await executarLocal({ cfg: p.cfg, agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Implemente' }), fetchFn: m.fetchFn });
  return { ...r, pedidos: m.chamadas.map((c) => c.body) };
};
const codigo = (p) => fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8');

test('teste reprovado: a falha volta ao modelo com o teste, ele escolhe a função numa lista e só ela muda', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: 'esperava sem espaço', funcao: 'src/cfop.mjs validarCfop' }),
    dizer('  // mudança\n  return   v;\n}'), // só comentário e espaço: recusado sem rodar o teste
    dizer('  return v.trim();\n}'),
  ]);
  assert.deepEqual(r.pedidos[3].format.properties.funcao.enum, ['src/cfop.mjs validarCfop', 'src/cfop.mjs ano']);
  const pedido = r.pedidos[4].messages[1].content;
  assert.match(pedido, /TESTE que falhou, tests\/cfop\.test\.mjs:\n```\ntest\('tira espaço do cfop'[\s\S]*← FALHOU AQUI[\s\S]*SAÍDA DO TESTE:[\s\S]*5102[\s\S]*ESCREVA AGORA só validarCfop, inteira/);
  assert.doesNotMatch(pedido.split('O CÓDIGO COMPILA')[1], /test\('ano'/);
  assert.match(r.pedidos[5].messages[1].content, /Esse código já reprovou no teste/);
  assert.match(r.resposta, /^FEITO: escrito por partes[\s\S]*CORREÇÃO PELO TESTE: 1 falha\(s\) → passou, em 1 volta\(s\); mudou src\/cfop\.mjs validarCfop[\s\S]*: passou$/);
  assert.match(codigo(p), /return v\.trim\(\);[\s\S]*return 2027;/);
});

test('teste reprovado: correção que não diminui as falhas é desfeita e o resultado vira FALTA', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: 'x', funcao: 'src/cfop.mjs ano' }), dizer('  return 1999;\n}'), // piora
    dizer('  return String(v);\n}'), // sobrou uma função: não pergunta qual; mesma falha
  ]);
  assert.equal(r.pedidos.length, 6);
  assert.match(r.resposta, /^FALTA: o relato diz FEITO, mas o kit conferiu: `node --test[\s\S]*1 falha\(s\) → 1 falha\(s\), em 2 volta\(s\)/);
  assert.match(codigo(p), /return v;[\s\S]*return 2027;/);
});

test('teste reprovado: falha de ambiente não vira pedido de correção', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), "import '../src/cfop.mjs';\nimport net from 'node:net';\nimport test from 'node:test';\ntest('banco', () => new Promise((_, nao) => { net.connect(1, '127.0.0.1').on('error', nao); }));\n");
  const r = await rodar(p, [ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}')]);
  assert.equal(r.pedidos.length, 3);
  assert.match(r.resposta, /não tentei, a falha é do ambiente/);
});

// Prettier de mentira: reprova o arquivo que tiver "feio"; arquivo ausente é erro de verdade (saída 2).
const PRETTIER = "const fs = require('node:fs');\nconst alvos = process.argv.slice(3);\nif (alvos.some((f) => !fs.existsSync(f))) { console.error('[error] sem arquivo'); process.exit(2); }\nconst ruins = alvos.filter((f) => fs.readFileSync(f, 'utf8').includes('feio'));\nfor (const f of ruins) console.error('[warn] ' + f);\nprocess.exit(ruins.length ? 1 : 0);\n";
const comPrettier = (arquivos) => {
  const pronto = PRONTO.replace('· `npm test`', `· \`npx prettier --check ${arquivos}\` · \`npm test\``);
  const p = projeto({ config: { local: { ativo: true, modelo: 'm', fallback: '' } }, arquivos: { ...arquivosDoTs(ts), 'package.json': '{"name":"loja"}', 'tests/cfop.test.mjs': TESTE, 'node_modules/prettier/bin.cjs': PRETTIER, 'node_modules/.bin/prettier.cmd': '@node node_modules/prettier/bin.cjs %*\r\n', 'node_modules/.bin/prettier': '#!/bin/sh\nexec node node_modules/prettier/bin.cjs "$@"\n', 'docs/planos/cfop.md': `# Plano CFOP\n\n## Sprint 1\n\n${pronto}` } });
  fs.chmodSync(path.join(p.raiz, 'node_modules/.bin/prettier'), 0o755);
  return p;
};

test('formatação reprovada no PRONTO volta como FORMATAR, sem correção pelo modelo nem FALTA', op, async (t) => {
  const p = comPrettier('src/cfop.mjs tests/cfop.test.mjs');
  t.after(p.fim);
  const r = await rodar(p, [ESQUELETO, dizer("  const feio = v.trim();\n  return feio;\n}"), dizer('  return 2027;\n}')]);
  assert.equal(r.pedidos.length, 3);
  assert.match(r.resposta, /^FEITO: escrito por partes/);
  assert.match(r.resposta, /`node --test tests\/cfop\.test\.mjs`: passou/);
  assert.match(r.resposta, /\nFORMATAR: src\/cfop\.mjs$/m);
  assert.doesNotMatch(r.resposta, /CORREÇÃO PELO TESTE/);
});

test('verificador local: só a formatação reprovou → pede FORMATAR sem reprovar a task', async (t) => {
  const p = comPrettier('src/cfop.mjs tests/cfop.test.mjs');
  t.after(p.fim);
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(v) {\n  const feio = v.trim();\n  return feio;\n}\n\nexport function ano() {\n  return 2027;\n}\n');
  const m = mockOllama([]);
  const r = await executarLocal({ cfg: p.cfg, agente: 'verificador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Verifique' }), fetchFn: m.fetchFn });
  assert.equal(m.chamadas.length, 0);
  assert.match(r.resposta, /\nFORMATAR: src\/cfop\.mjs$/m);
  assert.doesNotMatch(r.resposta, /prettier[^\n]*: falhou/);
});

test('formatador que nem rodou mostra o erro em vez de pedir FORMATAR; o que passou não vira ruído', op, async (t) => {
  const quebrado = comPrettier('src/cfop.mjs src/sumiu.mjs');
  t.after(quebrado.fim);
  const respostas = [ESQUELETO, dizer('  return v.trim();\n}'), dizer('  return 2027;\n}')];
  const r = await rodar(quebrado, respostas);
  assert.match(r.resposta, /prettier --check[^\n]*: não conferiu a formatação\n[\s\S]*sem arquivo/);
  assert.doesNotMatch(r.resposta, /FORMATAR:/);

  const certo = comPrettier('src/cfop.mjs');
  t.after(certo.fim);
  const ok = await rodar(certo, respostas);
  assert.match(ok.resposta, /^FEITO:/);
  assert.match(ok.resposta, /prettier --check src\/cfop\.mjs`: passou/);
});

test('teste reprovado: lê a contagem de cada ferramenta e corta a pilha das bibliotecas', () => {
  assert.equal(quantasFalhas(' Test Files  1 failed (1)\n      Tests  2 failed | 20 passed (22)\n'), 2);
  assert.equal(quantasFalhas('Tests:       3 failed, 20 passed, 23 total'), 3);
  assert.equal(quantasFalhas('ℹ pass 1\nℹ fail 4\n'), 4);
  assert.equal(quantasFalhas('==== 5 failed, 2 passed in 0.1s ===='), 5);
  assert.equal(quantasFalhas('  2 passing\n  3 failing\n'), 3);
  assert.equal(quantasFalhas('Failed!  - Failed:     4, Passed:     8'), 4);
  assert.equal(quantasFalhas('--- FAIL: TestA (0.00s)\n--- FAIL: TestB (0.00s)\nFAIL\n'), 2);
  assert.equal(quantasFalhas('SyntaxError: x'), null);
  const s = trechoDaFalha('exit=1\n ✓ passou\n FAIL  a.test.ts > soma\nAssertionError: expected 1 to be 2\n ❯ a.test.ts:4:5\n at x (E:/p/node_modules/vitest/dist/i.js:1:1)\n');
  assert.equal(s, ' FAIL  a.test.ts > soma\nAssertionError: expected 1 to be 2\n ❯ a.test.ts:4:5');
  assert.equal(trechoDaFalha(' FAIL  a > um\nAssertionError: x\n ❯ a.test.ts:4:5\n FAIL  a > dois\nAssertionError: y\n'), ' FAIL  a > um\nAssertionError: x\n ❯ a.test.ts:4:5', 'uma falha por vez');
});

test('contexto: exemplo grande fica com as funções parecidas com o pedido, não com o começo do arquivo', op, () => {
  const lib = createRequire(import.meta.url)(ts);
  const funcao = (nome, linha) => `  ${nome}(id) {\n${`    ${linha}\n`.repeat(10)}  }\n`;
  const texto = `import { Banco } from './banco.js';\n\nexport class Nota {\n${funcao('listarTudo', 'this.banco.varrer(id);')}\n${funcao('abrirTela', 'this.tela.abrir(id);')}\n${funcao('cancelarNota', 'this.banco.cancelar(id);')}}\n`;
  const r = exemploQueCabe(lib, 'nota.mjs', texto, 'cancelar o pedido no banco', 600);
  assert.ok(r.length <= 600, String(r.length));
  assert.match(r, /^import \{ Banco \}[\s\S]*listarTudo\(id\) \{ … \}[\s\S]*abrirTela\(id\) \{ … \}[\s\S]*cancelarNota\(id\) \{\n {4}this\.banco\.cancelar/);
  assert.equal(exemploQueCabe(lib, 'nota.mjs', texto, 'cancelar', 5000), texto);
  assert.equal(exemploQueCabe(lib, 'nota.mjs', texto, 'cancelar', 100), null, 'nem as assinaturas cabem: vale o corte por linha');
});

test('contexto: o pedido ao Ollama diz por quanto tempo segurar o modelo, e dá para mudar', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'm', fallback: '' } } });
  t.after(p.fim);
  const padrao = await rodar(p, [dizer('FALTA: nada')]);
  assert.equal(padrao.pedidos[0].keep_alive, '30m');
  p.cfg.local.manterCarregado = '5m';
  assert.equal((await rodar(p, [dizer('FALTA: nada')])).pedidos[0].keep_alive, '5m');
});

test('teste reprovado: em arquivo que já existia só a função mudada é corrigida, e a quebra de linha do Windows fica', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const abs = path.join(p.raiz, 'src/cfop.mjs');
  fs.writeFileSync(abs, 'export function validarCfop(v) {\r\n  return null;\r\n}\r\n\r\nexport function ano() {\r\n  return 2027;\r\n}\r\n');
  const r = await rodar(p, [
    { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'editar_arquivo', arguments: { caminho: 'src/cfop.mjs', antigo: 'return null;', novo: 'return v;' } } }] } },
    dizer('FEITO: ok'),
    dizer('  return v.trim();\n}'), // uma função mudada: não pergunta qual
  ]);
  assert.equal(r.pedidos.length, 3);
  assert.match(r.resposta, /^FEITO: ok\nCORREÇÃO PELO TESTE: 1 falha\(s\) → passou/);
  assert.equal(codigo(p), 'export function validarCfop(v) {\r\n  return v.trim();\r\n}\r\n\r\nexport function ano() {\r\n  return 2027;\r\n}\r\n');
});

test('teste reprovado: a falha mudou → insiste na mesma função com a falha nova, a partir do que ela já tem', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: 'espaço', funcao: 'src/cfop.mjs validarCfop' }),
    dizer('  return v.trimStart();\n}'), // meio certo: ainda sobra o espaço do fim
    dizer('  return v.trim();\n}'),
  ]);
  assert.equal(r.pedidos.length, 6);
  assert.match(r.pedidos[5].messages[1].content, /ARQUIVO ATUAL[\s\S]*return v\.trimStart\(\);[\s\S]*'5102 ' !== '5102'/);
  assert.match(r.resposta, /1 falha\(s\) → passou, em 1 volta\(s\)/);
});

test('teste reprovado: Ollama que cai no meio da correção não deixa a versão reprovada no arquivo', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: 'espaço', funcao: 'src/cfop.mjs validarCfop' }),
    dizer('  return v.trimStart();\n}'),
    () => { throw new Error('conexão caiu'); },
  ]);
  assert.match(r.resposta, /1 falha\(s\) → 1 falha\(s\), em 1 volta\(s\) \(interrompida: .*conexão caiu/);
  assert.match(codigo(p), /return v;/);
});

test('teste reprovado: saída TAP (Node 22 sem terminal) separa cada falha e ignora o que passou', (t) => {
  const p = projeto({ arquivos: { 'tests/tap.test.mjs': "import assert from 'node:assert/strict';\nimport test, { describe } from 'node:test';\ntest('passa', () => {});\ntest('primeira', () => { assert.equal(1, 2); });\ntest('passa também', () => {});\ndescribe('grupo', () => {\n  test('segunda', () => { assert.equal('a', 'b'); });\n  test('passa dentro', () => {});\n});\n" } });
  t.after(p.fim);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  const { stdout } = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/tap.test.mjs'], { cwd: p.raiz, env, encoding: 'utf8', windowsHide: true });
  assert.equal(quantasFalhas(stdout), 2);
  const falhas = falhasDaSaida(stdout);
  assert.equal(falhas.length, 2, falhas.join('\n=====\n'));
  assert.match(falhas[0], /not ok \d+ - primeira[\s\S]*tap\.test\.mjs:4/);
  assert.match(falhas[1], /not ok \d+ - segunda[\s\S]*tap\.test\.mjs:7/);
  assert.doesNotMatch(falhas.join('\n'), /passa|grupo/);
});

test('teste reprovado: falha que não é da task não prende o kit; a volta seguinte olha a próxima', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const deFora = "test('de outro arquivo', () => {\n  assert.equal(1, 2);\n});\n\n";
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), TESTE.replace("test('ano'", () => `${deFora}test('ano'`));
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: '?', funcao: 'nenhuma destas' }),
    dizer({ porque: 'espaço', funcao: 'src/cfop.mjs validarCfop' }), dizer('  return v.trim();\n}'),
    dizer({ porque: '?', funcao: 'src/cfop.mjs ano' }), dizer('  return 1000 + 1027;\n}'), // sobrou só a de fora: não pode recusar
  ]);
  assert.match(r.pedidos[3].messages[1].content, /de outro arquivo/);
  assert.match(r.pedidos[4].messages[1].content, /tira espaço do cfop/);
  assert.doesNotMatch(r.pedidos[4].messages[1].content, /de outro arquivo/);
  assert.equal(r.pedidos[6].format.properties.funcao.enum.includes('nenhuma destas'), false);
  assert.match(r.resposta, /^FALTA[\s\S]*2 falha\(s\) → 1 falha\(s\)[^\n]*mudou src\/cfop\.mjs validarCfop/);
  assert.match(codigo(p), /return v\.trim\(\);[\s\S]*return 2027;/);
});

test('teste reprovado: repetiu o código reprovado 2 vezes → o kit esconde esse código e pede a função do zero', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const igual = dizer('  return v;\n}');
  const r = await rodar(p, [
    ESQUELETO, igual, dizer('  return 2027;\n}'),
    dizer({ porque: 'espaço', funcao: 'src/cfop.mjs validarCfop' }), igual, igual,
    dizer('  return v.trim();\n}'),
  ]);
  const [vendo, doZero] = [r.pedidos[5], r.pedidos[6]].map((x) => x.messages[1].content.split('ARQUIVO ATUAL')[1]);
  assert.match(vendo, /return v;/);
  assert.doesNotMatch(doZero, /return v;/);
  assert.match(doZero, /KIT: falta escrever[\s\S]*return 2027;[\s\S]*foi apagado\. Escreva de novo, pelo PEDIDO[\s\S]*tira espaço do cfop/);
  assert.match(r.resposta, /1 falha\(s\) → passou/);
  assert.match(codigo(p), /return v\.trim\(\);/);
});

test('teste reprovado: repassa o diagnóstico de escolher() e compara a falha certa quando outra já foi descartada', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const deFora = "test('de outro arquivo', () => {\n  assert.equal(1, 2);\n});\n\n";
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), TESTE.replace("test('ano'", () => `${deFora}test('ano'`));
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: 'outro arquivo', funcao: 'nenhuma destas' }),
    dizer({ porque: 'validarCfop não tirou espaços das pontas', funcao: 'src/cfop.mjs validarCfop' }),
    dizer('  return v.trimStart();\n}'), // falha #1 mudou ('5102 ' !== '5102'), tem de comparar contra #1 e NÃO contra #0
    dizer('  return v.trim();\n}'),
  ]);
  assert.match(r.pedidos[5].messages[1].content, /DIAGNÓSTICO: validarCfop não tirou espaços das pontas/);
  assert.match(r.pedidos[6].messages[1].content, /5102 /);
  assert.doesNotMatch(r.pedidos[6].messages[1].content, /de outro arquivo/);
  assert.match(codigo(p), /return v\.trim\(\);/);
});

test('teste reprovado: sinaliza simplificação suspeita quando a correção apaga throw ou validação para calar o teste', op, async (t) => {
  assert.equal(simplificacaoSuspeita('function f(x) {\n  if (!x) throw new Error("vazio");\n  return x;\n}', 'function f(x) {\n  return "ok";\n}'), true);
  assert.equal(simplificacaoSuspeita('function f(x) {\n  return x;\n}', 'function f(x) {\n  return x.trim();\n}'), false);

  const p = comTeste();
  t.after(p.fim);
  const abs = path.join(p.raiz, 'src/cfop.mjs');
  fs.writeFileSync(abs, "export function validarCfop(v) {\n  if (!v) throw new Error('vazio');\n  return v;\n}\n\nexport function ano() {\n  return 2027;\n}\n");
  const r = await rodar(p, [
    { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'editar_arquivo', arguments: { caminho: 'src/cfop.mjs', antigo: "return v;", novo: "return String(v);" } } }] } },
    dizer('FEITO: ok'),
    dizer("  return '5102';\n}"), // apagou o throw para calar o teste
  ]);
  assert.match(r.resposta, /ATENÇÃO: src\/cfop\.mjs validarCfop perdeu validações\/throws — confira com o CONTRATO/);
});

test('teste reprovado: com pensar ligado, corrige a função sem prefill e com think=true e amostragem de pensamento', op, async (t) => {
  const p = comTeste();
  t.after(p.fim);
  const r = await rodar(p, [
    ESQUELETO, dizer('  return v;\n}'), dizer('  return 2027;\n}'),
    dizer({ porque: 'faltou trim', funcao: 'src/cfop.mjs validarCfop' }),
    dizer('<think>preciso remover espaços das pontas com trim()</think>\n```js\nexport function validarCfop(v) {\n  return v.trim();\n}\n```'),
  ]);
  // escolher() usa JSON schema: continua com think=false
  assert.equal(r.pedidos[3].think, false);
  // correção da função: sem assistant prefill, com think=true e temperature=0.6 (OPCOES_PENSANDO)
  assert.equal(r.pedidos[4].messages.at(-1).role, 'user');
  assert.equal(r.pedidos[4].think, true);
  assert.equal(r.pedidos[4].options.temperature, 0.6);
  assert.equal(r.pedidos[4].options.top_k, 20);
  assert.equal(r.pedidos[4].options.num_predict, 3072);
  assert.match(r.resposta, /CORREÇÃO PELO TESTE: 1 falha\(s\) → passou/);
  assert.match(codigo(p), /return v\.trim\(\);/);
});

test('teste reprovado: corrigirPeloTeste enxerga e corrige constructor de classe que falhou no teste', op, async (t) => {
  const testeCache = "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { Cache } from '../src/cfop.mjs';\n\ntest('valida limite inteiro positivo', () => {\n  assert.throws(() => new Cache(1.5));\n  assert.equal(new Cache(2).limiteAtual(), 2);\n});\n";
  const taskClasse = PRONTO.replace('export function validarCfop(cfop, ufOrig, ufDest) // string', 'export class Cache {}');
  const p = projeto({
    config: { local: { ativo: true, modelo: 'm', fallback: '' } },
    arquivos: { ...arquivosDoTs(ts), 'tests/cfop.test.mjs': testeCache, 'docs/planos/cfop.md': `# Plano\n\n## Sprint 1\n\n${taskClasse}` },
  });
  t.after(p.fim);
  const r = await rodar(p, [
    // Esqueleto nasce com constructor incompleto (não rejeita float 1.5)
    dizer('```js\nexport class Cache {\n  constructor(limite) {\n    if (limite < 1) throw new Error("invalido");\n    this.limite = limite;\n  }\n\n  limiteAtual() {}\n}\n```'),
    dizer('    return this.limite;\n  }'),
    // escolher() recebe Cache.constructor na lista de candidatas
    dizer({ porque: 'constructor aceitou 1.5', funcao: 'src/cfop.mjs Cache.constructor' }),
    dizer('```js\n  constructor(limite) {\n    if (!Number.isInteger(limite) || limite < 1) throw new Error("invalido");\n    this.limite = limite;\n  }\n```'),
  ]);
  assert.ok(r.pedidos[2].format.properties.funcao.enum.includes('src/cfop.mjs Cache.constructor'));
  assert.match(r.resposta, /CORREÇÃO PELO TESTE: 1 falha\(s\) → passou.*Cache\.constructor/);
  assert.match(codigo(p), /Number\.isInteger\(limite\)/);
});
