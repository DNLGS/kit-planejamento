import { projeto } from './apoio.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ESTOUROU, executarComLimite } from '../nucleo/comlimite.mjs';
import { ehFalhaDeAmbiente } from '../nucleo/corrigir.mjs';
import { executarSessaoCli, lerPendencias, rodarFila } from '../nucleo/rodar.mjs';
import { rodarSuite } from '../nucleo/testes.mjs';

const node = process.execPath;
const dormir = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('limite: programa que termina a tempo devolve saída, entrada e código', () => {
  const eco = "process.stdin.on('data', (d) => process.stdout.write('eco ' + d)).on('end', () => { console.error('aviso'); process.exitCode = 3; });";
  const r = executarComLimite(node, ['-e', eco], { minutos: 1, input: 'oi', encoding: 'utf8', windowsHide: true });
  assert.deepEqual([r.status, r.stdout, r.stderr.trim()], [3, 'eco oi', 'aviso']);
  assert.notEqual(executarComLimite('programa-que-nao-existe', [], { minutos: 1, encoding: 'utf8' }).status, 0);
});

test('limite: estourou, encerra também o processo neto', async (t) => {
  const p = projeto();
  t.after(p.fim);
  const pulso = path.join(p.raiz, 'pulso.txt');
  const neto = path.join(p.raiz, 'neto.cjs');
  const filho = path.join(p.raiz, 'filho.cjs');
  // Os dois param sozinhos em 30 s, para um teste que falhe não deixar processo para trás.
  fs.writeFileSync(neto, `setInterval(() => require('fs').appendFileSync(${JSON.stringify(pulso)}, '.'), 50); setTimeout(() => process.exit(), 30000);`);
  fs.writeFileSync(filho, `require('child_process').spawn(process.execPath, [${JSON.stringify(neto)}], { stdio: 'inherit', windowsHide: true }); setTimeout(() => process.exit(), 30000);`);
  const r = executarComLimite(node, [filho], { minutos: 2 / 60, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, ESTOUROU);
  assert.match(r.stderr, /passou do limite/);
  const antes = fs.statSync(pulso).size;
  assert.ok(antes > 0);
  await dormir(500);
  assert.equal(fs.statSync(pulso).size, antes);
});

test('suíte: estourou o limite, reprova por ambiente e não deixa teste rodando sem dono', async (t) => {
  const p = projeto({ config: { comandos: { test: 'node filho.cjs' } } });
  t.after(p.fim);
  const pulso = path.join(p.raiz, 'pulso.txt');
  fs.writeFileSync(path.join(p.raiz, 'neto.cjs'), `setInterval(() => require('fs').appendFileSync(${JSON.stringify(pulso)}, '.'), 50); setTimeout(() => process.exit(), 30000);`);
  fs.writeFileSync(path.join(p.raiz, 'filho.cjs'), "require('child_process').spawn(process.execPath, ['neto.cjs'], { stdio: 'inherit', windowsHide: true }); setTimeout(() => process.exit(), 30000);");
  const r = rodarSuite(p.cfg, { minutos: 2 / 60 });
  assert.equal(r.status, 'FALHOU');
  assert.equal(ehFalhaDeAmbiente(r.texto), true, r.texto);
  const antes = fs.statSync(pulso).size;
  assert.ok(antes > 0);
  await dormir(500);
  assert.equal(fs.statSync(pulso).size, antes);
});

test('rodar: o limite chega à sessão, e a que estoura vira pendência sem parar a fila', (t) => {
  for (const ia of ['antigravity', 'claude', 'opencode']) {
    let op;
    executarSessaoCli({ ia, prompt: 'x', cwd: '.', minutos: 7, executar: (_b, _a, o) => { op = o; return { status: 0, stdout: '' }; } });
    assert.equal(op.minutos, 7, ia);
  }
  const p = projeto();
  t.after(p.fim);
  assert.equal(p.cfg.limites.minutosPorSessao, 180);
  const vistos = [];
  const sessao = (o) => { vistos.push(o.minutos); return { status: ESTOUROU, saida: 'KIT: a sessão passou do limite de 180 min e foi encerrada.' }; };
  rodarFila(p.cfg, { ia: 'claude', executarSessao: sessao });
  assert.match(lerPendencias(p.raiz)[0].motivo, /código 124.*passou do limite/);
  fs.rmSync(path.join(p.raiz, '.kit', 'pendencias.json'));
  rodarFila(p.cfg, { ia: 'claude', minutos: 5, executarSessao: sessao });
  assert.deepEqual(vistos, [180, 5]);
});

test('rodar: o Claude espera o subagente em segundo plano até o limite da sessão, e o ajuste do usuário vence', (t) => {
  const VAR = 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS';
  const antes = process.env[VAR];
  t.after(() => { if (antes === undefined) delete process.env[VAR]; else process.env[VAR] = antes; });
  delete process.env[VAR];
  const espera = (minutos) => {
    let op;
    executarSessaoCli({ ia: 'claude', prompt: 'x', cwd: '.', minutos, executar: (_b, _a, o) => { op = o; return { status: 0, stdout: '' }; } });
    return op.env[VAR];
  };
  assert.equal(espera(180), '10800000');
  assert.equal(espera(0), '0', 'sessão sem limite: espera sem limite');
  process.env[VAR] = '600000';
  assert.equal(espera(180), '600000');
});
