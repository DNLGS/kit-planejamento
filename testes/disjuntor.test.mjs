import { projeto } from './apoio.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { INSTALADO } from '../nucleo/config.mjs';
import { disjuntor, listarMelhorias, registrar, resolverMelhorias } from '../nucleo/melhorias.mjs';

const HORA = 3600e3;
function usar(t) {
  const p = projeto();
  t.after(() => { p.fim(); fs.rmSync(path.join(INSTALADO(), 'melhorias.jsonl'), { force: true }); });
  const chave = (texto) => listarMelhorias().find((g) => g.texto === texto).chave;
  return {
    cfg: p.cfg,
    chave,
    vezes(n, tipo, texto) { for (let i = 0; i < n; i++) registrar(p.cfg, { tipo, texto: typeof texto === 'function' ? texto(i) : texto }); },
    // Como se tivesse acontecido há tantas horas.
    antigos(n, texto, horas) {
      const linha = { quando: new Date(Date.now() - horas * HORA).toISOString(), tipo: 'bloqueio', projeto: path.basename(p.raiz), ia: 'claude', agente: '', kit: '?', texto, alvo: '' };
      fs.mkdirSync(INSTALADO(), { recursive: true });
      fs.appendFileSync(path.join(INSTALADO(), 'melhorias.jsonl'), `${JSON.stringify(linha)}\n`.repeat(n));
    },
  };
}
const LETRAS = 'abcdefghijklmnopqrstuvwxyz';

test('disjuntor: bloqueios de motivos variados são trava funcionando e não somam atrito', (t) => {
  const p = usar(t);
  p.vezes(20, 'bloqueio', (i) => `motivo ${LETRAS[i]}`);
  assert.equal(listarMelhorias().length, 20);
  assert.equal(disjuntor(p.cfg), null);
});

test('disjuntor: sugestão não dispara o disjuntor; falta de veredito e defeito que voltou somam atrito', (t) => {
  const p = usar(t);
  p.vezes(25, 'sugestao', (i) => `ideia ${LETRAS[i]}`);
  assert.equal(disjuntor(p.cfg), null);
  p.vezes(1, 'bloqueio', 'trava errada');
  resolverMelhorias([p.chave('trava errada')]);
  p.vezes(10, 'bloqueio', 'trava errada');
  p.vezes(9, 'sem veredito', 'terminou sem VEREDITO');
  p.vezes(3, 'bloqueio', (i) => `trava boa ${LETRAS[i]}`);
  assert.equal(disjuntor(p.cfg), null);
  p.vezes(1, 'sem veredito', 'mais uma');
  assert.match(disjuntor(p.cfg).motivos.join(), /^20 atritos/);
});

test('disjuntor: mesmo bloqueio só para o trabalho quando se repete em pouco tempo', (t) => {
  const p = usar(t);
  p.antigos(30, 'teto de linhas', 3);
  p.vezes(9, 'bloqueio', 'teto de linhas');
  assert.equal(disjuntor(p.cfg), null);
  p.vezes(1, 'bloqueio', 'teto de linhas');
  assert.match(disjuntor(p.cfg).motivos.join(), /bloqueio repetido 10x/);
});

test('disjuntor: trava marcada como normal não conta mais, nem quando age de novo', (t) => {
  const p = usar(t);
  p.vezes(10, 'bloqueio', 'arquivo de segredo');
  assert.ok(disjuntor(p.cfg));
  resolverMelhorias([p.chave('arquivo de segredo')], { normal: true });
  p.vezes(20, 'bloqueio', 'arquivo de segredo');
  assert.equal(disjuntor(p.cfg), null);
  const g = listarMelhorias()[0];
  assert.equal(g.normal, true);
  assert.equal(g.voltou, undefined);

  // Reclassificada como defeito corrigido: volta a contar.
  resolverMelhorias([g.chave]);
  p.vezes(10, 'bloqueio', 'arquivo de segredo');
  assert.ok(listarMelhorias()[0].voltou);
  assert.ok(disjuntor(p.cfg));
});

test('disjuntor: erro interno conta sempre nas últimas 24h, mesmo marcado como normal', (t) => {
  const p = usar(t);
  p.vezes(1, 'erro', 'boom');
  resolverMelhorias([p.chave('boom')], { normal: true });
  p.vezes(2, 'erro', 'boom');
  assert.equal(disjuntor(p.cfg), null);
  p.vezes(1, 'erro', 'boom');
  assert.match(disjuntor(p.cfg).motivos.join(), /3 erro/);
});
