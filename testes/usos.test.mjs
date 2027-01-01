import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { lerEstado, atualizar } from '../nucleo/estado.mjs';
import { usosDe } from '../nucleo/procurar.mjs';
import { projeto } from './apoio.mjs';

const CLI = path.join(import.meta.dirname, '..', 'cli.mjs');

test('texto igual ao exemplo do contrato', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'src/frete.mjs': 'export const frete = 1;\n',
      'src/nota.mjs': "import { frete } from './frete.mjs';\nexport const nota = frete;\n",
      'src/pedido.mjs': "import { frete } from './frete.mjs';\nexport const pedido = frete;\n",
      'src/api.mjs': "import { nota } from './nota.mjs';\nexport const api = nota;\n",
      'testes/frete.test.mjs': "import { frete } from '../src/frete.mjs';\n",
    },
  });
  t.after(p.fim);
  const r = usosDe(p.cfg, { arquivo: 'src/frete.mjs' });
  assert.equal(r.texto, [
    'USOS: src/frete.mjs',
    'DIRETO (2): src/nota.mjs, src/pedido.mjs',
    'POR TABELA (1): src/api.mjs',
    'TESTES DIRETOS (1): testes/frete.test.mjs',
    'TESTES POR TABELA (0): nenhum',
  ].join('\n'));
});

test('teste direto não some atrás de mais de 30 ligados por tabela', (t) => {
  const arquivos = {
    'src/frete.mjs': 'export const frete = 1;\n',
    'src/nota.mjs': "import { frete } from './frete.mjs';\nexport const nota = frete;\n",
    'testes/z.test.mjs': "import { frete } from '../src/frete.mjs';\n",
  };
  for (let i = 1; i <= 32; i++) arquivos[`testes/a${String(i).padStart(2, '0')}.test.mjs`] = "import { nota } from '../src/nota.mjs';\n";
  const p = projeto({ git: true, arquivos });
  t.after(p.fim);
  const r = usosDe(p.cfg, { arquivo: 'src/frete.mjs' });
  const linhas = r.texto.split('\n');
  assert.equal(linhas[3], 'TESTES DIRETOS (1): testes/z.test.mjs');
  assert.ok(linhas[4].startsWith('TESTES POR TABELA (32): testes/a01.test.mjs, '), linhas[4]);
  assert.ok(linhas[4].endsWith(', … mais 2'), linhas[4]);
  assert.equal(r.testes[0], 'testes/z.test.mjs');
  assert.equal(r.testes.length, 33);
});

test('nenhum uso mostra (0): nenhum nas 4 linhas', (t) => {
  const p = projeto({ git: true, arquivos: { 'src/frete.mjs': 'export const frete = 1;\n' } });
  t.after(p.fim);
  const linhas = usosDe(p.cfg, { arquivo: 'src/frete.mjs' }).texto.split('\n');
  assert.equal(linhas.length, 5);
  for (const l of linhas.slice(1)) assert.ok(l.endsWith('(0): nenhum'), l);
});

test('mais de 30 usos corta em 30 e diz quantos sobram', (t) => {
  const arquivos = { 'src/frete.mjs': 'export const frete = 1;\n' };
  for (let i = 1; i <= 32; i++) arquivos[`src/u${String(i).padStart(2, '0')}.mjs`] = "import { frete } from './frete.mjs';\n";
  const p = projeto({ git: true, arquivos });
  t.after(p.fim);
  const linhas = usosDe(p.cfg, { arquivo: 'src/frete.mjs' }).texto.split('\n');
  assert.ok(linhas[1].startsWith('DIRETO (32): '), linhas[1]);
  assert.ok(linhas[1].endsWith(', … mais 2'), linhas[1]);
});

test('aceita barra invertida, ./ e maiúsculas trocadas', (t) => {
  const p = projeto({ git: true, arquivos: { 'src/frete.mjs': 'export const frete = 1;\n' } });
  t.after(p.fim);
  for (const arquivo of ['src\\frete.mjs', './src/frete.mjs', 'SRC/Frete.mjs']) {
    assert.equal(usosDe(p.cfg, { arquivo }).rel, 'src/frete.mjs', arquivo);
  }
});

test('fora do projeto e extensão sem suporte dão erro', (t) => {
  const p = projeto({ git: true, arquivos: { 'src/x.cs': 'class X {}\n' } });
  t.after(p.fim);
  assert.throws(() => usosDe(p.cfg, { arquivo: 'src/nada.mjs' }), /não achei src\/nada\.mjs no projeto/);
  assert.throws(() => usosDe(p.cfg, { arquivo: 'src/x.cs' }), /usos só lê JS, TS e Delphi/);
});

test('cli usos sem arquivo mostra o uso e sai com erro', (t) => {
  const p = projeto({ git: true });
  t.after(p.fim);
  const r = spawnSync(process.execPath, [CLI, 'usos'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}${r.stderr}`, /uso: usos <arquivo>/);
});

test('--pasta lê a worktree e sem --pasta não mostra', (t) => {
  const p = projeto({ git: true, arquivos: { 'src/frete.mjs': 'export const frete = 1;\n' } });
  t.after(p.fim);
  const wt = path.join(p.raiz, '.worktrees', 'T-900');
  fs.mkdirSync(path.join(wt, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'src', 'frete.mjs'), 'export const frete = 1;\n');
  fs.writeFileSync(path.join(wt, 'src', 'so-aqui.mjs'), "import { frete } from './frete.mjs';\nexport const so = frete;\n");
  execFileSync('git', ['init', '-q'], { cwd: wt, stdio: 'ignore', windowsHide: true });
  const com = usosDe(p.cfg, { arquivo: 'src/frete.mjs', dir: '.worktrees/T-900' });
  assert.match(com.texto, /src\/so-aqui\.mjs/);
  const sem = usosDe(p.cfg, { arquivo: 'src/frete.mjs' });
  assert.doesNotMatch(sem.texto, /src\/so-aqui\.mjs/);
});

test('não grava em e.buscas', (t) => {
  const p = projeto({ git: true, arquivos: { 'src/frete.mjs': 'export const frete = 1;\n' } });
  t.after(p.fim);
  atualizar(p.cfg.principal, (e) => { e.buscas = [{ consulta: 'frete', quando: Date.now() }]; });
  const antes = lerEstado(p.cfg.principal).buscas;
  usosDe(p.cfg, { arquivo: 'src/frete.mjs' });
  assert.deepEqual(lerEstado(p.cfg.principal).buscas, antes);
});
