// Índice do procurar em disco: só relê o que mudou e nunca muda a resposta.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checar, marcaTs } from '../nucleo/checar.mjs';
import { abrirIndice } from '../nucleo/indice.mjs';
import { procurar, procurarDireto } from '../nucleo/procurar.mjs';
import { acharTypeScript, arquivosDoTs, projeto } from './apoio.mjs';

const ts = acharTypeScript();

const PERGUNTA = 'calcularFrete e valor da nota';
const ARQUIVOS = {
  'src/frete.mjs': 'export function calcularFrete(valor) {\n  return valor + 18;\n}\n',
  'src/nota.mjs': "import { calcularFrete } from './frete.mjs';\nexport const total = (v) => calcularFrete(v);\n",
};
function usar(t, op = {}) {
  const p = projeto({ git: true, ...op, arquivos: { ...ARQUIVOS, ...op.arquivos } });
  t.after(p.fim);
  p.git = (...a) => execFileSync('git', ['-C', p.raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  p.pasta = path.join(p.raiz, '.kit/indice');
  p.em = (f) => path.join(p.raiz, f);
  return p;
}
const buscar = (cfg, consulta = PERGUNTA) => procurarDireto(cfg, { consulta, registrarNoEstado: false });
const semIndice = (raiz, consulta) => buscar({ raiz }, consulta);
// Arquivo recém-escrito é sempre relido: adianta o relógio para o teste ver o índice valendo.
function adiantar(t) {
  const agora = Date.now;
  t.mock.method(Date, 'now', () => agora() + 3600e3);
}
function contarLeituras(t) {
  const lidos = [];
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (...a) => {
    lidos.push(path.basename(String(a[0])));
    return original(...a);
  });
  return { codigo: () => lidos.splice(0).filter((f) => /\.(mjs|md|pas)$/.test(f)).sort() };
}

test('índice: a 2ª busca não abre arquivo nenhum e, com um alterado, só relê esse', (t) => {
  const p = usar(t);
  adiantar(t);
  const lidos = contarLeituras(t);
  const primeira = buscar(p.cfg);
  assert.ok(lidos.codigo().includes('frete.mjs'));
  assert.deepEqual(buscar(p.cfg), primeira);
  assert.deepEqual(lidos.codigo(), []);

  fs.appendFileSync(p.em('src/nota.mjs'), 'export const outro = calcularFrete(1);\n');
  assert.match(buscar(p.cfg).texto, /calcularFrete → 4 linha\(s\): .*src\/nota\.mjs:3/);
  assert.deepEqual(lidos.codigo(), ['nota.mjs']);
});

test('índice: depois de cada mudança, a resposta é a mesma de uma busca sem índice', (t) => {
  const p = usar(t);
  adiantar(t);
  const novo = p.em('src/novo.mjs');
  const velha = new Date('2020-01-01');
  const passos = {
    inicio: () => {},
    'arquivo novo fora do git': () => fs.writeFileSync(novo, 'export function calcularFreta() {}\n'),
    'mesmo tamanho': () => fs.writeFileSync(novo, 'export function calcularFrete() {}\n'),
    'data antiga': () => fs.utimesSync(novo, velha, velha),
    'mesmo tamanho e mesma data': () => { fs.writeFileSync(novo, 'export function calcularFreto() {}\n'); fs.utimesSync(novo, velha, velha); },
    renomeado: () => fs.renameSync(novo, p.em('src/outro-nome.mjs')),
    apagado: () => fs.rmSync(p.em('src/outro-nome.mjs')),
    'Windows-1252': () => fs.writeFileSync(p.em('src/u.pas'), Buffer.from('procedure calcularFrete; // cálculo do valor\r\n', 'latin1')),
    binario: () => fs.writeFileSync(p.em('src/b.mjs'), 'calcularFrete\0valor'),
    'ignorado pelo git': () => fs.writeFileSync(p.em('.gitignore'), 'src/u.pas\n'),
    commit: () => { p.git('add', 'src'); p.git('commit', '-qm', 'b'); },
    'volta ao commit antigo': () => p.git('checkout', '-q', 'HEAD~1'),
    'volta para a main': () => p.git('checkout', '-q', 'main'),
  };
  for (const [nome, mudar] of Object.entries(passos)) {
    mudar();
    for (const q of [PERGUNTA, 'onde fica o calculo em src/']) assert.deepEqual(buscar(p.cfg, q), semIndice(p.raiz, q), `${nome}: ${q}`);
  }
});

test('índice: arquivo recém-escrito não é dado como conferido', (t) => {
  const p = usar(t);
  // Data à frente do relógio: continua "recente" mesmo que a máquina demore entre as duas buscas.
  const logo = new Date(Date.now() + 3600e3);
  fs.utimesSync(p.em('src/frete.mjs'), logo, logo);
  const lidos = contarLeituras(t);
  buscar(p.cfg);
  lidos.codigo();
  buscar(p.cfg);
  assert.ok(lidos.codigo().includes('frete.mjs'));
});

test('índice: cortado, com lixo ou de outra versão é refeito, com a mesma resposta', (t) => {
  const p = usar(t);
  adiantar(t);
  const certa = buscar(p.cfg);
  const arquivo = path.join(p.pasta, fs.readdirSync(p.pasta).find((f) => f.endsWith('.idx')));
  const bom = fs.readFileSync(arquivo);
  for (const ruim of [bom.subarray(0, 40), Buffer.from('lixo'), Buffer.alloc(0)]) {
    fs.writeFileSync(arquivo, ruim);
    assert.deepEqual(buscar(p.cfg), certa);
    assert.ok(fs.statSync(arquivo).size > 100);
  }
});

test('índice: fica fora do git, sem segredo, e só existe em projeto com kit', (t) => {
  const p = usar(t);
  buscar(p.cfg);
  assert.ok(fs.readdirSync(p.pasta).some((f) => f.endsWith('.idx')));
  assert.doesNotMatch(p.git('status', '--porcelain', '-uall'), /indice/);
  const tudo = fs.readdirSync(p.pasta).map((f) => fs.readFileSync(path.join(p.pasta, f), 'latin1')).join('');
  assert.match(tudo, /calcularFrete/);
  assert.doesNotMatch(tudo, /SEGREDO=1/);

  fs.rmSync(p.em('.kit'), { recursive: true });
  semIndice(p.raiz);
  assert.equal(fs.existsSync(p.em('.kit')), false);
});

test('índice: o da worktree fica no checkout principal, e o sem uso há 7 dias sai', (t) => {
  const p = usar(t);
  const wt = p.em('.worktrees/T-012');
  p.git('worktree', 'add', '-q', '-b', 'wt', wt);
  fs.writeFileSync(path.join(wt, 'src/so-aqui.mjs'), 'export function soNaWorktree() {}\n');
  fs.mkdirSync(p.pasta, { recursive: true });
  const velho = path.join(p.pasta, 'velho.idx');
  fs.writeFileSync(velho, 'x');
  fs.utimesSync(velho, new Date('2020-01-01'), new Date('2020-01-01'));

  assert.equal(buscar(p.cfg, 'soNaWorktree').totalExatos, 0);
  assert.equal(buscar({ ...p.cfg, raiz: wt }, 'soNaWorktree').totalExatos, 1);
  assert.equal(fs.readdirSync(p.pasta).filter((f) => f.endsWith('.idx')).length, 2);
  assert.equal(fs.existsSync(velho), false);

  // Em uso e sem mudança: a validade é renovada.
  const idx = fs.readdirSync(p.pasta).filter((f) => f.endsWith('.idx')).map((f) => path.join(p.pasta, f));
  adiantar(t);
  buscar(p.cfg);
  for (const f of idx) fs.utimesSync(f, new Date('2020-01-01'), new Date('2020-01-01'));
  buscar(p.cfg);
  assert.equal(idx.filter((f) => fs.statSync(f).mtimeMs > Date.now() - 24 * 3600e3).length, 1);
  assert.equal(fs.existsSync(path.join(wt, '.kit/indice')), false);
});

test('índice: TypeScript instalado depois faz reler só o que depende dele', (t) => {
  const p = usar(t);
  adiantar(t);
  const lidos = contarLeituras(t);
  buscar(p.cfg);
  fs.mkdirSync(p.em('src/node_modules/typescript'), { recursive: true });
  fs.writeFileSync(p.em('src/node_modules/typescript/index.js'), 'module.exports = {};\n');
  lidos.codigo();
  buscar(p.cfg);
  const relidos = lidos.codigo();
  assert.ok(relidos.includes('frete.mjs'));
  assert.ok(!relidos.some((f) => f.endsWith('.md')));
});

test('índice: TypeScript instalado, trocado e removido com o processo aberto → igual a um processo novo sem índice', { skip: ts ? false : 'nenhum TypeScript nesta máquina' }, (t) => {
  const p = usar(t, { arquivos: { 'src/caixa.mjs': 'export class Caixa {\n  abrir(valor) {\n    return valor;\n  }\n}\n' } });
  adiantar(t);
  const q = 'abrir caixa';
  const modulo = new URL('../nucleo/procurar.mjs', import.meta.url).href;
  const codigo = `import { procurarDireto } from ${JSON.stringify(modulo)};
    console.log(JSON.stringify(procurarDireto({ raiz: process.argv[1] }, { consulta: process.argv[2], registrarNoEstado: false })));`;
  const processoNovo = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', codigo, p.raiz, q], { encoding: 'utf8', windowsHide: true }));
  const pasta = p.em('src/node_modules/typescript');
  const instalar = (texto) => { fs.mkdirSync(pasta, { recursive: true }); fs.writeFileSync(path.join(pasta, 'index.js'), texto); };
  const real = `module.exports = require(${JSON.stringify(ts)});`;
  const passos = [
    ['sem TypeScript', false, () => {}],
    ['instalado', true, () => instalar(real)],
    ['trocado por um que não serve', false, () => instalar('module.exports = {};')],
    ['trocado de volta', true, () => instalar(`${real}\n`)],
    ['removido', false, () => fs.rmSync(pasta, { recursive: true })],
  ];
  for (const [nome, comTs, mudar] of passos) {
    mudar();
    const r = buscar(p.cfg, q);
    assert.deepEqual(r, processoNovo(), nome);
    assert.equal(/Caixa\.abrir/.test(r.texto), comTs, nome);
  }
});

test('TypeScript trocado com o processo aberto: a conferência de tipos não reaproveita o que o antigo montou', { skip: ts ? false : 'nenhum TypeScript nesta máquina' }, (t) => {
  const p = usar(t, { arquivos: { ...arquivosDoTs(ts), 'src/a.ts': "export const a: number = 'x';\n" } });
  globalThis.kitReuso = [];
  t.after(() => { delete globalThis.kitReuso; });
  // Anota se o createProgram recebeu programa de uma conferência anterior.
  const instalar = (nome) => fs.writeFileSync(p.em('node_modules/typescript/index.js'), `const ts = require(${JSON.stringify(ts)});
module.exports = { ...ts, createProgram: (o) => { globalThis.kitReuso.push('${nome}:' + Boolean(o.oldProgram)); return ts.createProgram(o); } };\n`);
  const conferir = () => assert.ok(checar(p.raiz, p.em('src/a.ts')).some((e) => e.codigo === 2322));
  instalar('antigo');
  conferir();
  conferir();
  instalar('mais novo');
  marcaTs(p.em('src'));
  conferir();
  assert.deepEqual(globalThis.kitReuso, ['antigo:false', 'antigo:true', 'mais novo:false']);
});

test('índice: acima do teto não guarda o texto, e responde igual', (t) => {
  const p = usar(t);
  const lista = ['src/frete.mjs', 'src/nota.mjs'].map((rel) => ({ rel, st: fs.statSync(p.em(rel)) }));
  const declaracoes = (rel, texto) => [{ rel, nome: 'tudo', linha: 1, fim: 2, nota: '', comentario: '', corpo: texto.split('\n').slice(0, 2).join('\n') }];
  const abrir = (teto) => abrirIndice({ raiz: p.raiz, lista, declaracoes, teto });
  const cheio = abrir(1e6);
  const apertado = abrir(5);
  for (const { rel } of lista) {
    assert.equal(apertado.texto(rel), cheio.texto(rel));
    assert.deepEqual(apertado.itens(rel), cheio.itens(rel));
  }
  assert.equal(cheio.podeTer('src/frete.mjs', ['inexistente']), false);
  assert.equal(apertado.podeTer('src/frete.mjs', ['inexistente']), true);
  fs.rmSync(p.em('src/frete.mjs'));
  assert.deepEqual(apertado.itens('src/frete.mjs'), []);
});

test('índice: 6 processos juntos respondem certo e não deixam sobra', async (t) => {
  const p = usar(t);
  const modulo = new URL('../nucleo/procurar.mjs', import.meta.url).href;
  const codigo = `import { procurarDireto } from ${JSON.stringify(modulo)};
    const cfg = { raiz: process.argv[1], principal: process.argv[1], ativo: true };
    for (let i = 0; i < 3; i++) console.log(JSON.stringify(procurarDireto(cfg, { consulta: ${JSON.stringify(PERGUNTA)}, registrarNoEstado: false })));`;
  const rodar = () => new Promise((ok) => {
    const f = spawn(process.execPath, ['--input-type=module', '-e', codigo, p.raiz], { windowsHide: true });
    let saida = '';
    f.stdout.on('data', (d) => { saida += d; });
    f.stderr.on('data', (d) => { saida += d; });
    f.on('close', () => ok(saida.trim().split('\n')));
  });
  const certa = JSON.stringify(semIndice(p.raiz));
  const respostas = (await Promise.all(Array.from({ length: 6 }, rodar))).flat();
  assert.deepEqual(respostas, Array(18).fill(certa));
  assert.deepEqual(fs.readdirSync(p.pasta).filter((f) => f.endsWith('.tmp')), []);
});

test('índice: o leitor local usa o mesmo índice e recebe a mesma lista', async (t) => {
  const p = usar(t);
  adiantar(t);
  const perguntar = (principal) => {
    const pedidos = [];
    return procurar({ dir: p.raiz, principal, pedido: 'onde calcularFrete soma o valor?', perguntar: async (m) => { pedidos.push(m); return null; } }).then((r) => ({ r, pedidos }));
  };
  const sem = await perguntar('');
  assert.ok(sem.pedidos.length);
  assert.deepEqual(await perguntar(p.raiz), sem);
  const lidos = contarLeituras(t);
  assert.deepEqual(await perguntar(p.raiz), sem);
  assert.deepEqual(lidos.codigo(), []);
});
