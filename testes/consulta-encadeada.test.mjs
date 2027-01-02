// Trava de consulta por shell: opção abreviada, aspas do PowerShell 5.1, consultas juntas com && e filtro do node --test.
// Os comandos perigosos abaixo nunca são executados: só passam por decidir().
import assert from 'node:assert/strict';
import test from 'node:test';
import { decidir } from '../nucleo/escopo.mjs';
import { projeto } from './apoio.mjs';

function contexto(t, agente) {
  const p = projeto({ arquivos: { 'a.pas': 'unit A;\n', 'b.pas': 'unit B;\n' } });
  t.after(p.fim);
  return (comando, task = { leitura: [], escrita: [], campos: {} }) => decidir({ acao: 'shell', agente, cfg: p.cfg, dir: p.raiz, comando, task });
}

// Opção longa abreviada vale no git, e o PowerShell 5.1 não escapa a aspa dupla que vai dentro do argumento.
for (const cmd of [
  'git diff --outp=x.txt',
  'git diff "--outp=x.txt"',
  'git log -1 -p --ext-d',
  'git diff --no-ind a b',
  `rg 'a b" "--pre=node" "c' src`,
  'rg "a "" --pre=node "" b" src',
  `git diff 'a b" "--outp=x.txt" "c'`,
  `git grep 'a b" "-nOnode" "c'`,
]) {
  test(`revisor com opção abreviada ou escondida em aspas é negado: ${cmd}`, (t) => {
    assert.notEqual(contexto(t, 'revisor')(cmd), null, `deveria bloquear: ${cmd}`);
  });
}

for (const cmd of [
  'git grep -n "foo --output" -- "src/"',
  'git diff --no-color',
  'git ls-files --others --exclude-standard',
  'git log --oneline --no-merges -5',
  'grep -rlI --exclude-dir=node_modules --exclude-dir=.git "" .', // listagem anunciada no Linux sem git e sem rg
  'git diff --stat && git diff a.pas b.pas',
  'git grep -n "a && b" && git status --short',
]) {
  test(`revisor com consulta legítima passa: ${cmd}`, (t) => {
    assert.equal(contexto(t, 'revisor')(cmd), null, `deveria passar: ${cmd}`);
  });
}

for (const cmd of [
  'git diff --stat && npm publish',
  'git diff --stat && git diff --output=x.txt',
  'git diff --stat && git grep x -- .env',
  'git diff --stat && git push',
  'git diff --stat && git diff > x.txt',
  'git diff --stat && git grep x; whoami',
  'git diff --stat || whoami',
  'git diff --stat & whoami',
  'git diff --stat &&',
  'git diff --stat\nwhoami && git diff',
  String.raw`git grep \" && whoami && git grep \"`,
  'git diff && npm test',
]) {
  test(`consultas juntas com uma parte não permitida são negadas: ${JSON.stringify(cmd)}`, (t) => {
    assert.notEqual(contexto(t, 'programador')(cmd), null, `deveria bloquear: ${cmd}`);
  });
}

test('node --test de PRONTO aceita filtro de nome e relatório embutido, e mais nada', (t) => {
  const pedir = contexto(t, 'testador');
  const task = { leitura: [], escrita: [], campos: { PRONTO: '`node --test testes/x.test.mjs`' } };
  for (const op of ['--test-name-pattern="soma de dois|vazio"', '--test-reporter=dot', "--test-reporter=tap --test-name-pattern='soma'"]) {
    assert.equal(pedir(`node --test ${op} testes/x.test.mjs`, task), null, op);
  }
  for (const cmd of [
    'node --test --test-name-pattern="x" testes/outro.test.mjs',
    'node --test --test-reporter=./meu.mjs testes/x.test.mjs',
    'node --test --import=./a.mjs testes/x.test.mjs',
    'node --test --test-name-pattern="$(whoami)" testes/x.test.mjs',
    String.raw`node --test --test-name-pattern="a\" --import=./a.mjs \"b" testes/x.test.mjs`,
    `node --test --test-name-pattern='a" "--import=./a.mjs" "b' testes/x.test.mjs`,
  ]) assert.notEqual(pedir(cmd, task), null, cmd);
});

test('recusa de cat e grep no shell diz ao agente local quais ferramentas usar', (t) => {
  const p = projeto();
  t.after(p.fim);
  const pedir = (ia) => decidir({ acao: 'shell', ia, agente: 'testador', cfg: p.cfg, dir: p.raiz, comando: 'cat package.json; grep -n x package.json', task: { leitura: [], escrita: [], campos: {} } });
  assert.match(pedir('ollama'), /ler_arquivo, buscar_texto, editar_arquivo/);
  assert.doesNotMatch(pedir('claude'), /ler_arquivo/);
});
