import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checarDiff } from '../nucleo/revisao-rapida.mjs';
import { projeto } from './apoio.mjs';

const ANTES = 'export function calcularFrete(valor) {\n  return valor;\n}\n';
const DEPOIS = 'export function calcularFrete(valor, uf) {\n  return valor;\n}\n';

// Projeto com git e a assinatura de src/frete.mjs já alterada; devolve o projeto pronto para checarDiff.
function criar(t, arquivos = {}) {
  const p = projeto({ git: true, arquivos: { 'src/frete.mjs': ANTES, '.env': null, ...arquivos } });
  t.after(p.fim);
  fs.writeFileSync(path.join(p.raiz, 'src/frete.mjs'), DEPOIS);
  return p;
}

const chamadoresDe = (r, simbolo = 'calcularFrete') => r.chamadores.find((c) => c.simbolo === simbolo);

test('chamadores: quem importa direto fica em locais e quem só cita o nome fica em citam', (t) => {
  const p = criar(t, {
    'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n",
    'src/citador.mjs': '// calcularFrete\n',
  });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.deepEqual(c.locais, ['src/nota.mjs:1', 'src/nota.mjs:2']);
  assert.deepEqual(c.citam, ['src/citador.mjs:1']);
  assert.ok(r.texto.includes('  chamadores de calcularFrete: src/nota.mjs:1, src/nota.mjs:2 · só citam o nome: src/citador.mjs:1'));
});

test('chamadores: quem importa pelo index entra em locais, não em citam', (t) => {
  const p = criar(t, {
    'src/index.mjs': "export * from './frete.mjs';\n",
    'src/pedido.mjs': "import { calcularFrete } from './index.mjs';\nexport const total = calcularFrete(10);\n",
  });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.ok(c.locais.some((l) => l.startsWith('src/pedido.mjs:')));
  assert.equal(c.citam.some((l) => l.startsWith('src/pedido.mjs:')), false);
});

test('chamadores: documento que cita o nome não entra em locais nem em citam', (t) => {
  const p = criar(t, {
    'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n",
    'docs/frete.md': '# Frete\n\ncalcularFrete(valor, uf)\n',
    'src/LEIA.md': 'Explica calcularFrete aqui.\n',
  });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.ok(c.locais.some((l) => l.startsWith('src/nota.mjs:')));
  const todos = [...c.locais, ...c.citam];
  assert.equal(todos.some((l) => l.startsWith('docs/frete.md') || l.startsWith('src/LEIA.md')), false);
});

test('chamadores: mais de 10 citações não escondem quem importa', (t) => {
  const arquivos = { 'src/z.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n" };
  for (let i = 0; i < 15; i++) arquivos[`src/a${String(i).padStart(2, '0')}.mjs`] = '// calcularFrete\n';
  const p = criar(t, arquivos);
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.ok(c.locais.some((l) => l.startsWith('src/z.mjs:')));
  assert.equal(c.citam.length, 10);
});

test('chamadores: sem quem importe, o texto diz nenhum externo encontrado e lista quem só cita', (t) => {
  const p = criar(t, { 'src/citador.mjs': '// calcularFrete\n' });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.deepEqual(c.locais, []);
  assert.deepEqual(c.citam, ['src/citador.mjs:1']);
  assert.ok(r.texto.includes('nenhum externo encontrado · só citam o nome: src/citador.mjs:1'));
});

test('chamadores: sem quem só cite o nome, o texto não mostra o trecho de citações', (t) => {
  const p = criar(t, {
    'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n",
  });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  assert.equal(r.texto.includes('só citam'), false);
  assert.ok(r.texto.includes('  chamadores de calcularFrete: src/nota.mjs:1, src/nota.mjs:2'));
});

test('chamadores: linguagem sem ligações (C#) mantém tudo em locais', (t) => {
  const cs = (params) => `public class Frete\n{\n    public decimal CalcularFrete(decimal ${params})\n    {\n        return valor;\n    }\n}\n`;
  const p = criar(t, {
    'src/Frete.cs': cs('valor'),
    'src/Nota.cs': 'CalcularFrete(10);\n',
    'docs/frete.md': '# Frete\n\nCalcularFrete(valor)\n',
  });
  fs.writeFileSync(path.join(p.raiz, 'src/Frete.cs'), cs('valor, string uf'));
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r, 'CalcularFrete');
  assert.ok(c.locais.includes('src/Nota.cs:1'));
  assert.ok(c.locais.includes('docs/frete.md:3'));
  assert.deepEqual(c.citam, []);
});

test('chamadores: arquivo de origem apagado mantém quem importa em locais', (t) => {
  const p = criar(t, {
    'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n",
  });
  fs.rmSync(path.join(p.raiz, 'src/frete.mjs'));
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.ok(c.locais.some((l) => l.startsWith('src/nota.mjs:')));
  assert.deepEqual(c.citam, []);
});

test('chamadores: se o índice não abre, a checagem não falha e volta ao modo de hoje', (t) => {
  const p = criar(t, {
    'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n",
    'src/citador.mjs': '// calcularFrete\n',
  });
  const original = fs.existsSync;
  t.mock.method(fs, 'existsSync', (f) => {
    if (f === path.join(p.cfg.principal, '.kit')) throw new Error('preso');
    return original(f);
  });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  const c = chamadoresDe(r);
  assert.ok(c.locais.includes('src/nota.mjs:1'));
  assert.ok(c.locais.includes('src/citador.mjs:1'));
  assert.deepEqual(c.citam, []);
});

test('chamadores: separar quem importa não muda ok, precisaRevisorLlm nem assinaturasAlteradas', (t) => {
  const p = criar(t, {
    'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = calcularFrete(10);\n",
    'src/citador.mjs': '// calcularFrete\n',
  });
  const r = checarDiff(p.cfg, { gravarEstado: false });
  assert.equal(r.ok, true, r.bloqueantes.join('; '));
  assert.equal(r.precisaRevisorLlm, true);
  assert.deepEqual(r.assinaturasAlteradas, ['calcularFrete']);
});
