import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tratar } from '../adaptadores/antigravity/hook.mjs';
import { garantirPasta, lerEstado } from '../nucleo/estado.mjs';
import { projeto } from './apoio.mjs';

const usar = (t, op) => {
  const p = projeto(op);
  t.after(p.fim);
  return p;
};

const postShell = (p, extra = {}) => tratar({
  hookEventName: 'PostToolUse',
  conversationId: 'sessao-t004',
  workspacePaths: [p.raiz],
  toolCall: {
    name: 'run_command',
    args: { CommandLine: 'npm test', ...extra.args },
  },
  ...extra,
});

test('lerEstado: JSON corrompido não vazio cria .kit/estado.json.corrompido com conteúdo bruto e devolve estado limpo', (t) => {
  const p = usar(t);
  const bruto = '{ "provas": { quebrado';
  const dirKit = path.join(p.raiz, '.kit');
  const arqEstado = path.join(dirKit, 'estado.json');
  const arqCorrompido = path.join(dirKit, 'estado.json.corrompido');
  fs.writeFileSync(arqEstado, bruto, 'utf8');

  const estado = lerEstado(p.raiz);

  assert.equal(fs.existsSync(arqCorrompido), true);
  assert.equal(fs.readFileSync(arqCorrompido, 'utf8'), bruto);
  assert.deepEqual(estado.provas, {});
  assert.deepEqual(estado.agentes, {});
});

test('lerEstado: arquivo ausente (ENOENT) devolve estado limpo sem criar .corrompido', (t) => {
  const p = usar(t);
  const arqCorrompido = path.join(p.raiz, '.kit', 'estado.json.corrompido');

  const estado = lerEstado(p.raiz);

  assert.equal(fs.existsSync(arqCorrompido), false);
  assert.deepEqual(estado.provas, {});
});

test('lerEstado: arquivo vazio (0 bytes) devolve estado limpo sem criar .corrompido', (t) => {
  const p = usar(t);
  const dirKit = path.join(p.raiz, '.kit');
  fs.writeFileSync(path.join(dirKit, 'estado.json'), '', 'utf8');
  const arqCorrompido = path.join(dirKit, 'estado.json.corrompido');

  const estado = lerEstado(p.raiz);

  assert.equal(fs.existsSync(arqCorrompido), false);
  assert.deepEqual(estado.provas, {});
});

test('garantirPasta: projeto sem .kit/.gitignore cria o arquivo com a linha estado.json.corrompido', (t) => {
  const p = usar(t);
  const ig = path.join(p.raiz, '.kit', '.gitignore');
  assert.equal(fs.existsSync(ig), false);

  garantirPasta(p.raiz);

  const linhas = fs.readFileSync(ig, 'utf8').split(/\r?\n/);
  assert.equal(linhas.filter((l) => l === 'estado.json.corrompido').length, 1);
  assert.ok(linhas.includes('estado.json'));
});

test('garantirPasta: .gitignore antigo com linha do usuário ganha a linha nova uma única vez e preserva as existentes', (t) => {
  const antigo = 'estado.json\n*.lock\nminha-pasta/\n*.tmp\n';
  const p = usar(t, { arquivos: { '.kit/.gitignore': antigo } });

  garantirPasta(p.raiz);
  garantirPasta(p.raiz);

  const linhas = fs.readFileSync(path.join(p.raiz, '.kit', '.gitignore'), 'utf8').split(/\r?\n/).filter(Boolean);
  assert.deepEqual(linhas, ['estado.json', '*.lock', 'minha-pasta/', '*.tmp', 'estado.json.corrompido']);
});

test('garantirPasta: .gitignore antigo em CRLF sem quebra no fim recebe a linha nova em linha própria', (t) => {
  const antigo = 'estado.json\r\n*.lock\r\nminha-pasta/';
  const p = usar(t, { arquivos: { '.kit/.gitignore': antigo } });

  garantirPasta(p.raiz);

  const texto = fs.readFileSync(path.join(p.raiz, '.kit', '.gitignore'), 'utf8');
  assert.ok(texto.startsWith(antigo));
  assert.deepEqual(texto.split(/\r?\n/).filter(Boolean), ['estado.json', '*.lock', 'minha-pasta/', 'estado.json.corrompido']);
});

test('antigravity PostToolUse run_command: exited with code 0 grava prova em estado.provas', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: { output: 'ok\nexited with code 0' } });

  const provas = lerEstado(p.raiz).provas;
  assert.equal(Object.keys(provas).length > 0, true);
});

test('antigravity PostToolUse run_command: toolResult { exitCode: 0 } grava prova em estado.provas', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: { exitCode: 0 } });

  const provas = lerEstado(p.raiz).provas;
  assert.equal(Object.keys(provas).length > 0, true);
});

test('antigravity PostToolUse run_command: exited with code 1 não grava prova', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: { output: 'falhou\nexited with code 1' } });

  assert.deepEqual(lerEstado(p.raiz).provas, {});
});

test('antigravity PostToolUse run_command: toolResult { exitCode: 1 } não grava prova', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: { exitCode: 1 } });

  assert.deepEqual(lerEstado(p.raiz).provas, {});
});

test('antigravity PostToolUse run_command: running as a background task não grava prova', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: { output: 'Command is running as a background task' } });

  assert.deepEqual(lerEstado(p.raiz).provas, {});
});

test('antigravity PostToolUse run_command: toolResult vazio {} não grava prova', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: {} });

  assert.deepEqual(lerEstado(p.raiz).provas, {});
});

test('antigravity PostToolUse run_command: toolResult "[object Object]" não grava prova', (t) => {
  const p = usar(t);

  postShell(p, { toolResult: '[object Object]' });

  assert.deepEqual(lerEstado(p.raiz).provas, {});
});

test('kit-testes-: filtro por basename ignora diretório pai contendo kit-testes-', () => {
  const arquivo = path.join('C:', 'tmp', 'kit-testes-pai', '.kit', 'testes.lock');
  assert.equal(path.basename(String(arquivo)).startsWith('kit-testes-'), false);

  const tmpDir = path.join('C:', 'tmp', 'kit-testes-12345');
  assert.equal(path.basename(String(tmpDir)).startsWith('kit-testes-'), true);
});
