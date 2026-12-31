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
