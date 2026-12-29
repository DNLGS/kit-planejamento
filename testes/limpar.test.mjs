import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lerConfig } from '../nucleo/config.mjs';
import { donoAtual } from '../nucleo/estado.mjs';
import { limpar } from '../nucleo/limpar.mjs';
import { listarMelhorias, registrar, resolverMelhorias, rotacionarMelhorias } from '../nucleo/melhorias.mjs';
import { criar } from '../nucleo/paralelo.mjs';
import { projeto } from './apoio.mjs';

test('rotacionarMelhorias: mantém marcas resolvido/normal e limita tamanho dos eventos', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-rot-'));
  const antesCasa = process.env.KIT_CASA;
  const antesSem = process.env.KIT_SEM_REGISTRO;
  process.env.KIT_CASA = casa;
  delete process.env.KIT_SEM_REGISTRO;
  t.after(() => {
    if (antesCasa === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antesCasa;
    if (antesSem !== undefined) process.env.KIT_SEM_REGISTRO = antesSem;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });

  const cfg = { principal: path.join(casa, 'proj'), raiz: path.join(casa, 'proj') };
  registrar(cfg, { tipo: 'bloqueio', texto: 'bloqueio normal conhecido', alvo: 'src/a.js', ia: 'claude' });
  const [m] = listarMelhorias();
  resolverMelhorias([m.chave], { normal: true });
  for (let i = 0; i < 40; i++) {
    registrar(cfg, { tipo: 'sugestao', texto: `sugestao numerada ${i} ${'x'.repeat(120)}`, alvo: 'a', ia: 'claude' });
  }
  const r = rotacionarMelhorias({ maxBytes: 1000, manterBytes: 1500 });
  assert.equal(r.rotacionado, true);
  assert.ok(r.depois < r.antes);
  assert.ok(r.removidas > 0);
  // A marca normal precisa sobreviver à rotação e impedir nova adição do mesmo bloqueio.
  assert.equal(registrar(cfg, { tipo: 'bloqueio', texto: 'bloqueio normal conhecido', alvo: 'src/b.js', ia: 'claude' }), false);
  assert.deepEqual(listarMelhorias().filter((x) => x.chave === m.chave), []);
});

test('limpar: simula e remove temp antigo e worktree órfã sem apagar trava ativa', (t) => {
  const p = projeto({ git: true, arquivos: { '.env': null } });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-limpar-tmp-'));
  t.after(() => {
    p.fim();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  });

  // Temp antigo sem lock -> deve remover; temp antigo com lock do processo atual -> deve preservar.
  const velho = path.join(tmp, 'kit-testes-velho');
  const travado = path.join(tmp, 'kit-build', 'ativo');
  fs.mkdirSync(velho, { recursive: true });
  fs.mkdirSync(travado, { recursive: true });
  fs.writeFileSync(path.join(velho, 'log.txt'), 'x'.repeat(500));
  fs.writeFileSync(path.join(travado, 'build.lock'), JSON.stringify(donoAtual()));
  const ontem = new Date(Date.now() - 48 * 3600e3);
  fs.utimesSync(velho, ontem, ontem);
  fs.utimesSync(travado, ontem, ontem);

  // Cria worktree de T-012 e conclui T-012 manualmente no arquivo de tasks -> vira órfã elegível.
  const cfg = lerConfig(p.raiz);
  const wt = criar(cfg, 'T-012');
  assert.equal(fs.existsSync(wt), true);
  const taskArq = path.join(p.raiz, 'docs/planos/cfop.md');
  fs.writeFileSync(taskArq, fs.readFileSync(taskArq, 'utf8').replace('- [ ]', '- [x]'));

  const sim = limpar(cfg, { worktrees: true, temp: true, simular: true, tmpDir: tmp });
  assert.match(sim.texto, /SIMULAÇÃO/);
  assert.match(sim.texto, /worktree órfã T-012/);
  assert.match(sim.texto, /kit-testes-velho/);
  assert.doesNotMatch(sim.texto, /ativo/);
  assert.equal(fs.existsSync(wt), true);
  assert.equal(fs.existsSync(velho), true);

  const real = limpar(cfg, { worktrees: true, temp: true, simular: false, tmpDir: tmp });
  assert.match(real.texto, /removida worktree órfã T-012/);
  assert.equal(fs.existsSync(wt), false);
  assert.equal(fs.existsSync(velho), false);
  assert.equal(fs.existsSync(travado), true);
});
