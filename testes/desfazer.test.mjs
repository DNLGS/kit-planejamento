import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { concluir, desfazer } from '../nucleo/andamento.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { acharTask } from '../nucleo/tarefas.mjs';
import { projeto } from './apoio.mjs';

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }).trim();

test('desfazer: reverte commit da task com git revert e reabre checkbox no plano', (t) => {
  const p = projeto({ git: true, arquivos: { '.env': null } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  // Edita arquivo da task, commita citando T-012 e conclui forçando.
  const cfop = path.join(p.raiz, 'src/cfop.mjs');
  fs.writeFileSync(cfop, 'export const cfop = () => 5102;\n');
  concluir(cfg, 'T-012', { forcar: 'teste' });
  git(p.raiz, 'add', 'src/cfop.mjs', 'docs/planos/cfop.md');
  git(p.raiz, 'commit', '-m', 'T-012: implementa cfop');
  assert.equal(acharTask(cfg, 'T-012').feita, true);

  // Simulação não altera nada.
  const sim = desfazer(cfg, 'T-012', { simular: true });
  assert.match(sim, /SIMULAÇÃO/);
  assert.match(sim, /reverteria commit/);
  assert.equal(acharTask(cfg, 'T-012').feita, true);

  // Execução real reverte o código e reabre a task.
  const res = desfazer(cfg, 'T-012');
  assert.match(res, /T-012 desfeita e reaberta/);
  assert.match(res, /revert:/);
  assert.equal(acharTask(cfg, 'T-012').feita, false);
  assert.equal(fs.existsSync(cfop), false);
});

test('desfazer: recusa task aberta e suporta --sem-git', (t) => {
  const p = projeto({ git: true, arquivos: { '.env': null } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  assert.throws(() => desfazer(cfg, 'T-012'), /ainda não está concluída/);

  concluir(cfg, 'T-012', { forcar: 'teste' });
  assert.equal(acharTask(cfg, 'T-012').feita, true);
  // Checkout sujo bloqueia sem --sem-git, mas --sem-git só reabre a task.
  assert.throws(() => desfazer(cfg, 'T-012'), /alterações sem commit/);
  const r = desfazer(cfg, 'T-012', { semGit: true });
  assert.match(r, /T-012 desfeita e reaberta/);
  assert.equal(acharTask(cfg, 'T-012').feita, false);
});
