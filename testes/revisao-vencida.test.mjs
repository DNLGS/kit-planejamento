import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { concluir, faltasDe } from '../nucleo/andamento.mjs';
import { encerrar, preparar, registrarEdicao, vincular } from '../nucleo/despacho.mjs';
import { atualizar, dormir, lerEstado } from '../nucleo/estado.mjs';
import { fecharLote } from '../nucleo/fechar.mjs';
import { criar, integrar } from '../nucleo/paralelo.mjs';
import { checarDiff } from '../nucleo/revisao-rapida.mjs';
import { acharTask, direta } from '../nucleo/tarefas.mjs';
import { rodarSuite } from '../nucleo/testes.mjs';
import { projeto } from './apoio.mjs';

const VENCIDA = /houve edição depois da revisão/;
const JA_APROVADA = /já aprovada\(s\) pelo revisor sem edição posterior/;

const planoT002 = (arq, { nivel = '', risco = 'fiscal' } = {}) => `# Segundo\n${nivel && `NIVEL: ${nivel}\n`}\n### T-002: Segunda task\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: ${risco}\n- OBJ: mudar o arquivo\n- LIB: nenhuma\n- ARQ: ${arq}\n- LER: src/cte.mjs\n- FAZER: 1) mudar\n- TESTES: ok\n- NUNCA: nada\n- PRONTO: ok\n`;

function comTask(t, risco = 'fiscal', arquivos = {}) {
  const p = projeto({
    git: true,
    config: { comandos: { test: `"${process.execPath}" -e "process.exit(0)"`, build: '' } },
    arquivos: {
      '.env': null,
      'docs/planos/lote.md': `# Lote\n\n### T-001: Primeira task\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: ${risco}\n- OBJ: criar a\n- LIB: nenhuma\n- ARQ: src/a.mjs (novo)\n- LER: src/cte.mjs\n- FAZER: 1) criar a\n- TESTES: ok\n- NUNCA: nada\n- PRONTO: ok\n`,
      ...arquivos,
    },
  });
  t.after(p.fim);
  return p;
}

const escrever = (raiz, rel, texto) => fs.writeFileSync(path.join(raiz, rel), texto);

function editar(p, rel, texto, raiz = p.raiz) {
  escrever(raiz, rel, texto);
  registrarEdicao(p.cfg, path.join(raiz, rel), 's');
}

const aprovar = (p, quando, id = 'T-001') => atualizar(p.cfg.principal, (e) => {
  e.vereditos[id] = { revisor: { veredito: 'APROVADO', quando } };
});

// A suíte verde apaga "sujo": é o cenário em que a edição posterior deixava de ser vista.
function suiteVerde(p) {
  dormir(20);
  const r = rodarSuite(p.cfg, { sessao: 's' });
  assert.notEqual(r.status, 'FALHOU', r.texto);
  assert.deepEqual(lerEstado(p.cfg.principal).sujo, {});
}

const faltas = (p, id = 'T-001') => faltasDe(p.cfg, acharTask(p.cfg, id));
const delegarRevisor = (p) => preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-001\nRevise.', ia: 'claude', cli: 'kit' });

test('aprovada e editada em ARQ, com suíte verde depois: revisor liberado, faltasDe acusa e fecharLote para em revisor', (t) => {
  const p = comTask(t);
  escrever(p.raiz, 'src/a.mjs', 'export const a = 1;\n');
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  suiteVerde(p);

  const r = delegarRevisor(p);
  assert.equal(r.negar, undefined);
  assert.ok(r.prompt);
  assert.match(faltas(p).join('; '), VENCIDA);
  assert.throws(() => concluir(p.cfg, 'T-001'), VENCIDA);
  const f = fecharLote(p.cfg, { ids: ['T-001'], semCommits: true });
  assert.equal(f.ok, false, f.texto);
  assert.equal(f.etapaFalhou, 'revisor', f.texto);
});

test('aprovada sem edição depois: revisor negado e faltasDe vazio', (t) => {
  const p = comTask(t);
  escrever(p.raiz, 'src/a.mjs', 'export const a = 1;\n');
  aprovar(p, Date.now() - 60000);
  suiteVerde(p);

  assert.match(delegarRevisor(p).negar || '', JA_APROVADA);
  assert.deepEqual(faltas(p), []);
});

test('aprovada e editado arquivo fora de ARQ: aprovação vale em faltasDe', (t) => {
  const p = comTask(t);
  escrever(p.raiz, 'src/a.mjs', 'export const a = 1;\n');
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/outro.mjs', 'export const x = 2;\n');
  suiteVerde(p);

  assert.deepEqual(faltas(p), []);
});

test('aprovada de novo depois da edição: a nova aprovação vale', (t) => {
  const p = comTask(t);
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  suiteVerde(p);
  assert.match(faltas(p).join('; '), VENCIDA);

  aprovar(p, Date.now());
  assert.deepEqual(faltas(p), []);
  assert.match(delegarRevisor(p).negar || '', JA_APROVADA);
});

test('worktree editada depois da aprovação: integrar recusa e nada entra no checkout', (t) => {
  const p = comTask(t);
  const wt = criar(p.cfg, 'T-001');
  escrever(wt, 'src/a.mjs', 'export const a = 1;\n');
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);

  assert.throws(() => integrar(p.cfg, 'T-001', { sessao: 's' }), VENCIDA);
  assert.ok(fs.existsSync(path.join(wt, 'src/a.mjs')));
  assert.ok(!fs.existsSync(path.join(p.raiz, 'src/a.mjs')));
});

test('worktree sem edição depois da aprovação: integra e a aprovação continua valendo no checkout', (t) => {
  const p = comTask(t);
  const wt = criar(p.cfg, 'T-001');
  editar(p, 'src/a.mjs', 'export const a = 1;\n', wt);
  dormir(20);
  aprovar(p, Date.now());
  dormir(20);

  assert.match(integrar(p.cfg, 'T-001', { sessao: 's' }), /T-001 integrada/);
  assert.ok(fs.existsSync(path.join(p.raiz, 'src/a.mjs')));
  suiteVerde(p);
  assert.deepEqual(faltas(p), []);
  assert.match(delegarRevisor(p).negar || '', JA_APROVADA);
});

test('checar-diff aprovado e edição depois, com sujo limpo: faltasDe acusa sem revisão', (t) => {
  const p = comTask(t, 'baixo');
  escrever(p.raiz, 'src/a.mjs', 'export const a = 1;\n');
  const d = checarDiff(p.cfg, { taskId: 'T-001' });
  assert.equal(d.ok, true, d.texto);
  assert.equal(d.precisaRevisorLlm, false, d.texto);
  atualizar(p.cfg.principal, (e) => { e.revisoesRapidas['T-001'].quando = Date.now() - 60000; });
  assert.doesNotMatch(faltas(p).join('; '), /sem revisão/);

  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  suiteVerde(p);
  assert.match(faltas(p).join('; '), /sem revisão/);
});

test('integração forçada de aprovação vencida: segue vencida no checkout', (t) => {
  const p = comTask(t);
  const wt = criar(p.cfg, 'T-001');
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);

  assert.match(integrar(p.cfg, 'T-001', { forcar: 'x', sessao: 's' }), /T-001 integrada/);
  suiteVerde(p);
  assert.match(faltas(p).join('; '), VENCIDA);
});

test('T-002 revisada e integrada em arquivo que também é de T-001 aprovada: T-001 vence e T-002 não', (t) => {
  const p = comTask(t, 'fiscal', {
    'src/a.mjs': 'export const a = 1;\n',
    'docs/planos/segundo.md': planoT002('src/a.mjs'),
  });
  aprovar(p, Date.now() - 60000);
  const wt = criar(p.cfg, 'T-002');
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);
  dormir(20);
  aprovar(p, Date.now(), 'T-002');
  dormir(20);
  assert.doesNotMatch(faltas(p).join('; '), VENCIDA);

  assert.match(integrar(p.cfg, 'T-002', { sessao: 's' }), /T-002 integrada/);
  suiteVerde(p);
  assert.match(faltas(p).join('; '), VENCIDA);
  assert.deepEqual(faltas(p, 'T-002'), []);
});

test('T-002 direta integrada em arquivo que também é de T-001 aprovada: T-001 vence', (t) => {
  const p = comTask(t, 'fiscal', {
    'src/a.mjs': 'export const a = 1;\n',
    'docs/planos/segundo.md': planoT002('src/a.mjs', { nivel: 'direto', risco: 'baixo' }),
  });
  assert.equal(direta(acharTask(p.cfg, 'T-002')), true);
  aprovar(p, Date.now() - 60000);
  const wt = criar(p.cfg, 'T-002');
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);
  assert.doesNotMatch(faltas(p).join('; '), VENCIDA);

  assert.match(integrar(p.cfg, 'T-002', { sessao: 's' }), /T-002 integrada/);
  suiteVerde(p);
  assert.match(faltas(p).join('; '), VENCIDA);
});

test('ARQ editado enquanto o revisor lê, com outra edição fora de ARQ depois: a aprovação nasce vencida', (t) => {
  const p = comTask(t);
  escrever(p.raiz, 'src/a.mjs', 'export const a = 1;\n');
  const prep = delegarRevisor(p);
  assert.ok(prep.prompt, prep.negar);
  assert.ok(vincular(p.cfg, 'rev-1', 'revisor', prep.prompt));
  dormir(20);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  dormir(20);
  editar(p, 'src/outro.mjs', 'export const x = 2;\n');
  dormir(20);
  encerrar(p.cfg, 'rev-1', 'VEREDITO: APROVADO');
  assert.equal(lerEstado(p.cfg.principal).vereditos['T-001']?.revisor?.veredito, 'APROVADO');

  suiteVerde(p);
  assert.match(faltas(p).join('; '), VENCIDA);
});

test('fecharLote com worktree de aprovação vencida: para em revisor e mantém a worktree', (t) => {
  const p = comTask(t);
  const wt = criar(p.cfg, 'T-001');
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);

  const f = fecharLote(p.cfg, { ids: ['T-001'], semCommits: true, sessao: 's' });
  assert.equal(f.ok, false, f.texto);
  assert.equal(f.etapaFalhou, 'revisor', f.texto);
  assert.ok(fs.existsSync(path.join(wt, 'src/a.mjs')));
  assert.ok(!fs.existsSync(path.join(p.raiz, 'src/a.mjs')));
});

test('duas aprovações, uma antiga e uma nova: a edição que vence a antiga não some', (t) => {
  const p = comTask(t, 'fiscal', { 'docs/planos/segundo.md': planoT002('src/b.mjs (novo)') });
  aprovar(p, Date.now() - 60000);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  dormir(20);
  aprovar(p, Date.now(), 'T-002');
  dormir(20);
  editar(p, 'src/b.mjs', 'export const b = 1;\n');

  suiteVerde(p);
  assert.match(faltas(p).join('; '), VENCIDA);
});
