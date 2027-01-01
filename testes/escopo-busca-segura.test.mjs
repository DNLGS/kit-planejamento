import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { decidir, ehFiltroLineNumberSeguro } from '../nucleo/escopo.mjs';
import { projeto } from './apoio.mjs';

function criarContexto(t, agente = 'testador', arquivos = {}) {
  const p = projeto({
    arquivos: {
      'a.pas': 'unit A;\n',
      'b.pas': 'unit B;\n',
      ...arquivos,
    },
  });
  t.after(p.fim);
  return {
    raiz: p.raiz,
    ctx: (comando, override = {}) => ({
      acao: 'shell',
      agente,
      cfg: p.cfg,
      dir: p.raiz,
      comando,
      task: { leitura: ['a.pas', 'b.pas'], escrita: [], campos: {} },
      ...override,
    }),
  };
}

test('ehFiltroLineNumberSeguro aceita faixa composta de $_.LineNumber e recusa entradas inválidas', () => {
  assert.equal(
    ehFiltroLineNumberSeguro('($_.LineNumber -ge 6477 -and $_.LineNumber -le 7644) -or ($_.LineNumber -ge 11156 -and $_.LineNumber -le 16146)'),
    true,
  );
  assert.equal(ehFiltroLineNumberSeguro(''), false);
  assert.equal(ehFiltroLineNumberSeguro('   '), false);
  assert.equal(ehFiltroLineNumberSeguro('($_.LineNumber -ge 10'), false);
  assert.equal(ehFiltroLineNumberSeguro('$_.LineNumber -ge 10)'), false);
  assert.equal(ehFiltroLineNumberSeguro('1 -eq 1'), false);
  assert.equal(ehFiltroLineNumberSeguro('$_.Line -match "foo"'), false);
  assert.equal(ehFiltroLineNumberSeguro('$_.LineNumber -ge 1; whoami'), false);
  assert.equal(ehFiltroLineNumberSeguro('$_.LineNumber -ge $(whoami)'), false);
  assert.equal(ehFiltroLineNumberSeguro('Invoke-Expression "ls"'), false);
});

test('Select-String com Where-Object de LineNumber e Select-Object -First 20 é liberado para testador e programador', (t) => {
  const filtro = '($_.LineNumber -ge 6477 -and $_.LineNumber -le 7644) -or ($_.LineNumber -ge 11156 -and $_.LineNumber -le 16146)';
  for (const agente of ['testador', 'programador']) {
    const { ctx } = criarContexto(t, agente);
    assert.equal(decidir(ctx(`Select-String -Path a.pas -Pattern "x" | Where-Object { ${filtro} }`)), null);
    assert.equal(decidir(ctx(`Select-String -Path a.pas -Pattern "x" | Where-Object { ${filtro} } | Select-Object -First 20`)), null);
  }
});

test('Select-String -Path a.pas,b.pas é liberado no escopo e bloqueado para .env, item vazio, ../fora.pas ou caminho fora da raiz', (t) => {
  const { raiz, ctx } = criarContexto(t, 'testador');
  const fora = path.resolve(raiz, '..', 'fora.pas');

  assert.equal(decidir(ctx('Select-String -Path a.pas,b.pas -Pattern "x"')), null);
  assert.notEqual(decidir(ctx('Select-String -Path a.pas,.env -Pattern "x"')), null);
  assert.notEqual(decidir(ctx('Select-String -Path a.pas, -Pattern "x"')), null);
  assert.notEqual(decidir(ctx('Select-String -Path a.pas,../fora.pas -Pattern "x"')), null);
  assert.notEqual(decidir(ctx(`Select-String -Path a.pas,"${fora}" -Pattern "x"`)), null);
});

test('Where-Object inseguro ou encadeado com ; Test-Path é bloqueado', (t) => {
  const { ctx } = criarContexto(t, 'programador');
  const casos = [
    'Select-String -Path a.pas -Pattern "x" | Where-Object { Invoke-Expression "ls" }',
    'Select-String -Path a.pas -Pattern "x" | Where-Object { $_.LineNumber -ge 1; whoami }',
    'Select-String -Path a.pas -Pattern "x" | Where-Object { $_.LineNumber -ge $(whoami) }',
    'Select-String -Path a.pas -Pattern "x" | Where-Object { $_.Line -match "x" }',
    'Select-String -Path a.pas -Pattern "x" | Where-Object { $_.LineNumber -ge 1 }; Test-Path a.pas',
  ];
  for (const cmd of casos) {
    assert.notEqual(decidir(ctx(cmd)), null, `deveria bloquear: ${cmd}`);
  }
});

test('perfil planejador (docs) tem Select-String com Where-Object bloqueado', (t) => {
  const { ctx } = criarContexto(t, 'planejador');
  const msg = decidir(ctx('Select-String -Path a.pas -Pattern "x" | Where-Object { $_.LineNumber -ge 1 }'));
  assert.notEqual(msg, null);
});

test('bloqueio de cópia de segurança (Copy-Item/cp) menciona .kit/base (SVN)', (t) => {
  const { ctx } = criarContexto(t, 'programador');
  const msgCopy = decidir(ctx('Copy-Item a.pas a.pas.bak'));
  const msgCp = decidir(ctx('cp a.pas a.pas.bak'));
  assert.match(String(msgCopy), /\.kit\/base \(SVN\)/);
  assert.match(String(msgCp), /\.kit\/base \(SVN\)/);
});

// Os comandos perigosos abaixo nunca são executados: só passam por decidir().
const PRONTO_GIT_GREP = { task: { leitura: ['a.pas', 'b.pas'], escrita: [], campos: { PRONTO: '`git grep foo`' } } };

for (const cmd of [
  'rg "--pre=node" foo',
  'rg --pr"e"=node foo',
  String.raw`rg --pr\e=node foo`,
  'rg "--pre" node foo',
  'git diff "--output=x.txt"',
  'git diff "--output" x.txt',
  'git diff "--no-index" a b',
  'git diff "--ext-diff"',
  'git diff -Oordem',
  'git diff "-Oordem"',
  String.raw`rg \" "--pre=node" \"`,
  'rg “--pre=node” foo',
]) {
  test(`revisor com opção perigosa é negado: ${cmd}`, (t) => {
    const { ctx } = criarContexto(t, 'revisor');
    assert.notEqual(decidir(ctx(cmd)), null, `deveria bloquear: ${cmd}`);
  });
}

for (const cmd of [
  String.raw`git grep foo \' | node \'`,
  'git grep foo -nOnode',
  'git grep foo "--output=x"',
]) {
  test(`complemento perigoso de git grep foo liberado em PRONTO é negado: ${cmd}`, (t) => {
    const { ctx } = criarContexto(t, 'testador');
    assert.notEqual(decidir(ctx(cmd, PRONTO_GIT_GREP)), null, `deveria bloquear: ${cmd}`);
  });
}

for (const cmd of ['git diff', 'rg foo', 'git log -1 -p', 'rg -o foo']) {
  test(`revisor com busca comum continua passando: ${cmd}`, (t) => {
    const { ctx } = criarContexto(t, 'revisor');
    assert.equal(decidir(ctx(cmd)), null, `deveria passar: ${cmd}`);
  });
}

// Aspa escapada ou curva não agrupa palavras no shell, e --hostname-bin do rg também executa programa.
for (const cmd of [
  String.raw`git grep \" "-nOnode" \"`,
  String.raw`git grep \" "--op=node" \"`,
  'git grep “-nOnode” foo',
  'git grep “--op=node” foo',
  'rg --hostname-bin=node foo',
  'rg "--hostname-bin=node" foo',
]) {
  test(`revisor com programa escondido na busca é negado: ${cmd}`, (t) => {
    const { ctx } = criarContexto(t, 'revisor');
    assert.notEqual(decidir(ctx(cmd)), null, `deveria bloquear: ${cmd}`);
  });
}

for (const cmd of [
  String.raw`git grep foo \" "-nOnode" \"`,
  'git grep foo “-nOnode”',
  'git grep foo “--op=node”',
]) {
  test(`complemento com programa escondido após git grep foo de PRONTO é negado: ${cmd}`, (t) => {
    const { ctx } = criarContexto(t, 'testador');
    assert.notEqual(decidir(ctx(cmd, PRONTO_GIT_GREP)), null, `deveria bloquear: ${cmd}`);
  });
}

test('revisor com git grep entre aspas continua passando: git grep -n "foo" -- "src/"', (t) => {
  const { ctx } = criarContexto(t, 'revisor');
  const cmd = 'git grep -n "foo" -- "src/"';
  assert.equal(decidir(ctx(cmd)), null, `deveria passar: ${cmd}`);
});

test('comando idêntico ao de PRONTO continua passando: git grep foo', (t) => {
  const { ctx } = criarContexto(t, 'testador');
  assert.equal(decidir(ctx('git grep foo', PRONTO_GIT_GREP)), null, 'deveria passar: git grep foo');
});

test('planejador com rg -c em arquivo que pode ler continua passando: rg -c foo a.pas', (t) => {
  const { ctx } = criarContexto(t, 'planejador');
  const task = { leitura: [{ caminho: 'a.pas', faixa: null }], escrita: [], campos: {} };
  assert.equal(decidir(ctx('rg -c foo a.pas', { task })), null, 'deveria passar: rg -c foo a.pas');
});

test('npm test liberado com complemento comum continua passando: npm test -c Release', (t) => {
  const { ctx } = criarContexto(t, 'testador');
  assert.equal(decidir(ctx('npm test -c Release')), null, 'deveria passar: npm test -c Release');
});
