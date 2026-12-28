// Falhas vistas ao comparar modelos locais: esqueleto que nasce errado, chamada de ferramenta cortada e pensamento por papel.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checar } from '../nucleo/checar.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { exportadosNoContrato } from '../nucleo/partes.mjs';
import { acharTypeScript, arquivosDoTs, mockOllama, projeto, TASK } from './apoio.mjs';

const ts = acharTypeScript();
const op = { skip: ts ? false : 'nenhum TypeScript nesta máquina' };
const dizer = (content, extra = {}) => ({ message: { role: 'assistant', content }, ...extra });
const local = { ativo: true, modelo: 'principal:9b', fallback: 'reserva:8b' };
const comTs = (arquivos = {}, extra = {}) => projeto({ config: { local: { ...local, ...extra } }, arquivos: { ...arquivosDoTs(ts), ...arquivos } });
const rodar = async (p, respostas, agente = 'programador') => {
  const m = mockOllama(respostas);
  const r = await executarLocal({ cfg: p.cfg, agente, pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Implemente a task' }), fetchFn: m.fetchFn });
  return { ...r, pedidos: m.chamadas.map((c) => c.body) };
};
const cerca = (codigo) => dizer(`\`\`\`js\n${codigo}\n\`\`\``);
const BOM = cerca('export function validarCfop(cfop, ufOrig, ufDest) {}');
const CORPO = dizer("  return '';\n}");

test('checar: arquivo JS com sintaxe de TypeScript ou import relativo que não existe é acusado', op, (t) => {
  const p = comTs({
    'src/tipo.mjs': "import type { Cache } from './cte.mjs';\n\nexport const x = 1;\n",
    'src/anotado.mjs': 'export function f(a: string) {\n  return a;\n}\n',
    'src/inventou.mjs': "import { Fila } from './fila-que-nao-existe.mjs';\n\nexport const y = new Fila();\n",
    'src/reexporta.mjs': "export { z } from '../nada/z.mjs';\n",
    'src/certo.mjs': "import fs from 'node:fs';\nimport { emitir } from './cte.mjs';\nimport { soma } from './soma.js';\nimport pacote from 'pacote-qualquer';\n\nexport const w = [fs, emitir, soma, pacote];\n",
    'src/soma.ts': 'export const soma = 1;\n',
    'src/semextensao.js': "import { emitir } from './cte';\nimport icone from './icone.svg?raw';\nimport { a } from './pasta';\n\nexport const v = [emitir, icone, a];\n",
    'src/icone.svg': '<svg/>',
    'src/pasta/index.js': 'export const a = 1;\n',
    'src/tela.jsx': 'export const Tela = () => <p>oi</p>;\n',
    'tests/novo.test.mjs': "import { aindaNao } from '../src/ainda-nao.mjs';\n\naindaNao();\n",
  });
  t.after(p.fim);
  const ver = (f) => checar(p.raiz, path.join(p.raiz, f));
  assert.match(ver('src/tipo.mjs')[0].texto, /TypeScript/);
  assert.equal(ver('src/tipo.mjs')[0].linha, 1);
  assert.match(ver('src/anotado.mjs')[0].texto, /TypeScript/);
  assert.deepEqual([ver('src/inventou.mjs')[0].codigo, ver('src/inventou.mjs')[0].linha], [2307, 1]);
  assert.match(ver('src/inventou.mjs')[0].texto, /fila-que-nao-existe/);
  assert.equal(ver('src/reexporta.mjs')[0].codigo, 2307);
  // Teste nasce antes do código: import do que ainda não existe é o esperado.
  for (const f of ['src/certo.mjs', 'src/semextensao.js', 'src/tela.jsx', 'tests/novo.test.mjs']) assert.deepEqual(ver(f), [], f);
});

test('contrato: nomes exportados, sem os que só aparecem em prosa', () => {
  const task = (CONTRATO) => ({ campos: { CONTRATO } });
  assert.deepEqual(exportadosNoContrato(task('```js\nexport class Cache {\n  pegar(chave) // valor\n}\nexport async function ler(x) // y\nexport const LIMITE = 3\n```')), ['Cache', 'ler', 'LIMITE']);
  assert.deepEqual(exportadosNoContrato(task('fechar(pedido) // total')), []);
  assert.deepEqual(exportadosNoContrato({ campos: {} }), []);
});

test('esqueleto: recusa arquivo de teste no lugar do código e esqueleto sem o que o CONTRATO exporta', op, async (t) => {
  const p = comTs();
  t.after(p.fim);
  const r = await rodar(p, [
    cerca("import { describe, it } from 'node:test';\n\ndescribe('x', () => { it('y', () => {}); });"),
    cerca('export function outraCoisa() {}'),
    BOM,
    CORPO,
  ]);
  assert.match(r.pedidos[1].messages[1].content, /arquivo de teste/i);
  assert.match(r.pedidos[2].messages[1].content, /Falta exportar.*validarCfop/);
  assert.match(r.resposta, /^FEITO: escrito por partes: src\/cfop\.mjs \(1 função/);
});

test('esqueleto: import de arquivo inventado volta ao modelo com o erro', op, async (t) => {
  const p = comTs();
  t.after(p.fim);
  const r = await rodar(p, [cerca("import { Fila } from './fila.mjs';\n\nexport function validarCfop(cfop, ufOrig, ufDest) {}"), BOM, CORPO]);
  assert.match(r.pedidos[1].messages[1].content, /\.\/fila\.mjs/);
  assert.doesNotMatch(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8'), /fila/);
});

const EDICAO = { 'src/cfop.mjs': 'export const velho = 1;\n' };
const erro500 = async () => ({ ok: false, status: 500, async text() { return '{"error":"llama-server returned invalid tool call arguments for \\"editar_funcao\\": unexpected end of JSON input"}'; } });

test('chamada de ferramenta cortada: pede de novo ao mesmo modelo, sem trocar para o fallback; insistiu, desiste', async (t) => {
  const p = projeto({ config: { local }, arquivos: EDICAO });
  t.after(p.fim);
  const r = await rodar(p, [erro500, dizer('FALTA: parei')]);
  assert.equal(r.usouFallback, false);
  assert.equal(r.pedidos[1].model, 'principal:9b');
  assert.match(r.pedidos[1].messages.at(-1).content, /chamada de ferramenta veio cortada/i);
  await assert.rejects(rodar(p, [erro500, erro500, erro500, erro500]), /invalid tool call arguments/);
});

test('pensar por papel: lista liga só para quem está nela e dá mais espaço para a resposta', async (t) => {
  const p = projeto({ config: { local: { ...local, pensar: ['programar'], leitorPorMapa: false } }, arquivos: EDICAO });
  t.after(p.fim);
  const programador = await rodar(p, [dizer('FALTA: nada')]);
  assert.equal(programador.pedidos[0].think, true);
  assert.ok(programador.pedidos[0].options.num_predict > 4096);
  const m = mockOllama([dizer('NÃO ACHEI: nada')]);
  await executarLocal({ cfg: p.cfg, agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Ache x' }), fetchFn: m.fetchFn });
  assert.equal(m.chamadas[0].body.think, false);
  assert.equal(m.chamadas[0].body.options.num_predict, 4096);
});

test('FEITO depois de uma frase solta também é desmentido pelo kit', async (t) => {
  const p = projeto({ config: { local }, arquivos: EDICAO });
  t.after(p.fim);
  const r = await rodar(p, [dizer('Tudo certo por aqui.\n\nFEITO: ajustei tudo'), dizer('Tudo certo por aqui.\n\nFEITO: ajustei tudo')]);
  assert.match(r.resposta, /^FALTA: o relato diz FEITO, mas o kit conferiu: nenhum arquivo foi alterado/);
});
