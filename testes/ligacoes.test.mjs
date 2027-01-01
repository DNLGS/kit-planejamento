// Ligações de import: extração do código, resolução para arquivos do projeto e quem depende de quem.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import v8 from 'node:v8';
import { abrirIndice } from '../nucleo/indice.mjs';
import { dependentes, importsDe, montarLigacoes } from '../nucleo/ligacoes.mjs';
import { projeto } from './apoio.mjs';

const falso = (arqs) => ({ arquivos: Object.keys(arqs), texto: (r) => arqs[r], importa: (r) => importsDe(r, arqs[r]) });

function usar(t, arquivos) {
  const p = projeto({ git: true, arquivos });
  t.after(p.fim);
  const agora = Date.now;
  t.mock.method(Date, 'now', () => agora() + 3600e3);
  const abrir = (rels) => abrirIndice({
    raiz: p.raiz,
    principal: p.raiz,
    lista: rels.map((rel) => ({ rel, st: fs.statSync(path.join(p.raiz, rel)) })),
    declaracoes: () => [],
  });
  return { p, abrir };
}

function contarLeituras(t) {
  const lidos = [];
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (...a) => {
    lidos.push(path.basename(String(a[0])));
    return original(...a);
  });
  return { codigo: () => lidos.splice(0).filter((f) => f.endsWith('.mjs')).sort() };
}

test('importsDe: as 5 formas de import e a de várias linhas, sem node: e sem repetidos', () => {
  const texto = [
    "import a from './a.mjs';",
    "import './lado.mjs';",
    "export { b } from './b.mjs';",
    "const c = await import('./c.mjs');",
    "const d = require('./d.mjs');",
    'import {',
    '  x,',
    '  y,',
    "} from './multi.mjs';",
    "import fs from 'node:fs';",
    "import z from './a.mjs';",
  ].join('\n');
  assert.deepEqual(importsDe('src/main.mjs', texto), ['./a.mjs', './lado.mjs', './b.mjs', './c.mjs', './d.mjs', './multi.mjs']);
  assert.deepEqual(importsDe('src/leiame.md', texto), []);
});

test('importsDe: import() com comentário antes do caminho', () => {
  assert.deepEqual(importsDe('a.ts', 'const p = import(/* webpackChunkName: "x" */ \'./x.js\');\n'), ['./x.js']);
});

test('ligações: tipo que só existe em .d.ts', () => {
  const lig = montarLigacoes(falso({
    'src/tipos.d.ts': 'export type X = string;\n',
    'src/a.ts': "import type { X } from './tipos';\n",
    'src/b.ts': "import type { X } from './tipos.js';\n",
  }));
  assert.deepEqual(dependentes(lig, 'src/tipos.d.ts').diretos, ['src/a.ts', 'src/b.ts']);
});

test('ligações: ./a.js acha a.ts', () => {
  const lig = montarLigacoes(falso({
    'src/a.ts': 'export const a = 1;\n',
    'src/b.mjs': "import { a } from './a.js';\n",
  }));
  assert.deepEqual([...lig.usa.get('src/b.mjs')], ['src/a.ts']);
});

test('ligações: sem extensão e pasta com index', () => {
  const lig = montarLigacoes(falso({
    'src/a.ts': 'export const a = 1;\n',
    'src/b.mjs': "import './a';\n",
    'src/p/index.ts': 'export const p = 1;\n',
    'src/c.mjs': "import './p';\n",
  }));
  assert.deepEqual([...lig.usa.get('src/b.mjs')], ['src/a.ts']);
  assert.deepEqual([...lig.usa.get('src/c.mjs')], ['src/p/index.ts']);
});

test('ligações: pacote do próprio projeto', () => {
  const lig = montarLigacoes(falso({
    'package.json': JSON.stringify({ name: 'minha-lib', main: './src/index.ts' }),
    'src/index.ts': 'export const x = 1;\n',
    'src/u.mjs': "import { x } from 'minha-lib';\n",
  }));
  assert.deepEqual([...lig.usa.get('src/u.mjs')], ['src/index.ts']);
});

test('ligações: biblioteca de fora é ignorada', () => {
  const lig = montarLigacoes(falso({
    'src/u.mjs': "import fs from 'node:fs';\nimport x from 'lodash';\nimport y from './nao-existe.mjs';\n",
  }));
  assert.equal(lig.usa.get('src/u.mjs'), undefined);
  assert.equal(lig.usadoPor.size, 0);
});

test('usos Delphi: ignora comentário e texto entre aspas, lê CRLF e não diferencia maiúsculas', () => {
  const texto = [
    '{ uses Escondido; }',
    '(* uses Outro; *)',
    '// uses Tambem;',
    "uses SysUtils, minhaunit in 'MinhaUnit.pas',",
    '  UnitDois ;',
  ].join('\r\n');
  assert.deepEqual(importsDe('src/Principal.pas', texto), ['SysUtils', 'minhaunit', 'UnitDois']);
  const lig = montarLigacoes(falso({
    'src/MinhaUnit.pas': 'unit MinhaUnit;\ninterface\nuses SysUtils;\n',
    'src/Principal.pas': texto,
  }));
  assert.deepEqual([...lig.usa.get('src/Principal.pas')], ['src/MinhaUnit.pas']);
});

test('dependentes: A→B→C dá B direto e A indireto', () => {
  const lig = montarLigacoes(falso({
    'a.mjs': 'export const a = 1;\n',
    'b.mjs': "import { a } from './a.mjs';\n",
    'c.mjs': "import { b } from './b.mjs';\n",
  }));
  assert.deepEqual(dependentes(lig, 'a.mjs'), { diretos: ['b.mjs'], indiretos: ['c.mjs'] });
});

test('dependentes: import circular termina', () => {
  const lig = montarLigacoes(falso({
    'a.mjs': "import { b } from './b.mjs';\n",
    'b.mjs': "import { a } from './a.mjs';\n",
  }));
  assert.deepEqual(dependentes(lig, 'a.mjs'), { diretos: ['b.mjs'], indiretos: [] });
});

test('índice: a 2ª consulta não relê arquivo e dá o mesmo resultado', (t) => {
  const { abrir } = usar(t, { 'a.mjs': "import './b.mjs';\n", 'b.mjs': 'export const b = 1;\n' });
  const rels = ['a.mjs', 'b.mjs'];
  const lidos = contarLeituras(t);
  const primeira = montarLigacoes(abrir(rels));
  assert.deepEqual(lidos.codigo(), ['a.mjs', 'b.mjs']);
  const segunda = montarLigacoes(abrir(rels));
  assert.deepEqual(lidos.codigo(), []);
  assert.deepEqual(segunda, primeira);
});

test('índice: arquivo novo passa a ser o destino de quem não mudou', (t) => {
  const { p, abrir } = usar(t, { 'a.mjs': "import './b';\n", 'b/index.mjs': 'export const b = 1;\n' });
  const lidos = contarLeituras(t);
  const antes = montarLigacoes(abrir(['a.mjs', 'b/index.mjs']));
  assert.deepEqual([...antes.usa.get('a.mjs')], ['b/index.mjs']);

  fs.writeFileSync(path.join(p.raiz, 'b.mjs'), 'export const b = 2;\n');
  lidos.codigo();
  const depois = montarLigacoes(abrir(['a.mjs', 'b/index.mjs', 'b.mjs']));
  assert.deepEqual([...depois.usa.get('a.mjs')], ['b.mjs']);
  assert.ok(!lidos.codigo().includes('a.mjs'));
});

test('índice: índice de versão antiga é refeito', (t) => {
  const { p, abrir } = usar(t, { 'a.mjs': "import './b.mjs';\n", 'b.mjs': 'export const b = 1;\n' });
  const rels = ['a.mjs', 'b.mjs'];
  assert.deepEqual(abrir(rels).importa('a.mjs'), ['./b.mjs']);

  const pasta = path.join(p.raiz, '.kit', 'indice');
  const arquivo = path.join(pasta, fs.readdirSync(pasta).find((f) => f.endsWith('.idx')));
  const salvo = v8.deserialize(fs.readFileSync(arquivo));
  salvo.versao = 'antiga';
  salvo.arquivos.get('a.mjs').importa = ['./errado.mjs'];
  fs.writeFileSync(arquivo, v8.serialize(salvo));

  const lidos = contarLeituras(t);
  const novo = abrir(rels);
  assert.deepEqual(novo.importa('a.mjs'), ['./b.mjs']);
  assert.ok(lidos.codigo().includes('a.mjs'));
});
