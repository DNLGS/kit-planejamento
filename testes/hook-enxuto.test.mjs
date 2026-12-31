import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { projeto } from './apoio.mjs';
import { lerPendencias } from '../nucleo/estado.mjs';
import { detectarIa, verificarIa } from '../nucleo/ias.mjs';
import * as rodar from '../nucleo/rodar.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROIBIDOS = ['rodar.mjs', 'local.mjs', 'partes.mjs', 'corrigir.mjs', 'pesquisa.mjs', 'autocorrigir.mjs'];

function alcance(entrada, vistos = new Set()) {
  if (vistos.has(entrada)) return vistos;
  vistos.add(entrada);
  const texto = fs.readFileSync(entrada, 'utf8');
  for (const m of texto.matchAll(/(?:from\s+|import\s*\(?\s*)['"](\.[^'"]+)['"]/g)) {
    const alvo = path.resolve(path.dirname(entrada), m[1]);
    if (fs.existsSync(alvo)) alcance(alvo, vistos);
  }
  return vistos;
}

for (const hook of ['claude', 'antigravity']) {
  test(`hook ${hook} não carrega o executor autônomo nem o Ollama`, () => {
    const nomes = [...alcance(path.join(RAIZ, 'adaptadores', hook, 'hook.mjs'))].map((f) => path.basename(f));
    for (const p of PROIBIDOS) assert.ok(!nomes.includes(p), `${hook} carrega ${p}`);
  });
}

test('rodar.mjs reexporta as mesmas funções', () => {
  assert.equal(rodar.detectarIa, detectarIa);
  assert.equal(rodar.verificarIa, verificarIa);
  assert.equal(rodar.lerPendencias, lerPendencias);
});

test('lerPendencias sem arquivo ou com JSON inválido devolve []', () => {
  const p = projeto();
  assert.deepEqual(lerPendencias(p.raiz), []);
  fs.mkdirSync(path.join(p.raiz, '.kit'), { recursive: true });
  fs.writeFileSync(path.join(p.raiz, '.kit', 'pendencias.json'), '{ruim');
  assert.deepEqual(lerPendencias(p.raiz), []);
});
