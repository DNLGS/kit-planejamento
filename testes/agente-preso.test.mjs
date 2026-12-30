// Agente interrompido, checkout atrasado e trava que muda de código: o kit não pode parar o trabalho por causa deles.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { mockOllama, projeto, TASK } from './apoio.mjs';
import { resumo } from '../nucleo/andamento.mjs';
import { INSTALADO, lerConfig } from '../nucleo/config.mjs';
import { preparar } from '../nucleo/despacho.mjs';
import { decidir } from '../nucleo/escopo.mjs';
import { atualizar, donoAtual, lerEstado } from '../nucleo/estado.mjs';
import { executarLocal, prazoDoComando } from '../nucleo/local.mjs';
import { listarMelhorias, registrar } from '../nucleo/melhorias.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { rodarFila } from '../nucleo/rodar.mjs';
import { acharTask, marcarFeitas } from '../nucleo/tarefas.mjs';

const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };
const pidMorto = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
const DUAS = `${TASK}\n${TASK.replace('T-012', 'T-013').replaceAll('cfop', 'ncm')}`;

test('agente preso: processo morto ou task concluída não barra outra task; agente vivo barra', (t) => {
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': DUAS } });
  const f = path.join(p.raiz, 'docs/planos/cfop.md');
  const preso = (dono) => atualizar(p.raiz, (e) => {
    e.agentes.a = { id: '1', agente: 'testador', ia: 'ollama', task: 'T-012', escreve: true, inicio: Date.now(), linhas: 0, ...(dono && { dono }) };
  });
  const pedir = () => preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-013', ia: 'claude', cli: 'kit' }).negar;

  preso(null);
  assert.match(pedir(), /T-012 ainda está em andamento/);
  preso(donoAtual());
  assert.match(pedir(), /T-012 ainda está em andamento/);
  assert.match(resumo(p.cfg), /Em andamento: testador T-012/);

  preso({ ...donoAtual(), pid: pidMorto() });
  assert.equal(pedir(), undefined);
  assert.doesNotMatch(resumo(p.cfg), /Em andamento/);
  // PID de outra máquina não diz nada: continua valendo o prazo de 2 h.
  preso({ ...donoAtual(), pid: pidMorto(), onde: 'outro/lugar' });
  assert.match(pedir(), /ainda está em andamento/);

  preso(null);
  fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), ['T-012']).md);
  assert.equal(pedir(), undefined);
});

test('agente preso: o agente local grava o próprio processo no estado', async (t) => {
  const p = usar(t, { config: { local: { ativo: true, modelo: 'x' } } });
  const { fetchFn } = mockOllama([{ message: { role: 'assistant', content: 'VEREDITO: APROVADO' } }]);
  await executarLocal({ cfg: lerConfig(p.raiz), agente: 'verificador', pedido: 'TASK: T-012\nVerifique', fetchFn });
  assert.equal(Object.values(lerEstado(p.raiz).agentes)[0].dono.pid, process.pid);
});

// Remoto em disco. A "sessão" conclui a task num outro clone e envia, como faz o publicar rodado na worktree.
function comRemoto(t) {
  const p = usar(t, { git: true });
  const pasta = fs.mkdtempSync(path.join(process.env.TEMP, 'remoto-'));
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true, maxRetries: 3 }));
  const em = (dir) => (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  const g = em(p.raiz);
  g('clone', '-q', '--bare', p.raiz, path.join(pasta, 'r.git'));
  g('remote', 'add', 'origin', path.join(pasta, 'r.git'));
  g('fetch', '-q', 'origin');
  g('branch', '-q', '--set-upstream-to=origin/main', 'main');
  const outro = path.join(pasta, 'outro');
  g('clone', '-q', path.join(pasta, 'r.git'), outro);
  const concluirFora = () => {
    const f = path.join(outro, 'docs/planos/cfop.md');
    fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), ['T-012']).md);
    em(outro)('commit', '-qam', 'T-012');
    em(outro)('push', '-q', 'origin', 'HEAD:main');
    return { status: 0, saida: 'T-012 concluída' };
  };
  return { ...p, g, concluirFora };
}

test('rodar: task concluída e publicada de outra pasta não vira pendência', (t) => {
  const p = comRemoto(t);
  const r = rodarFila(p.cfg, { ia: 'claude', executarSessao: p.concluirFora });
  assert.deepEqual(r.concluidas.map((x) => x.id), ['T-012']);
  assert.deepEqual(r.pendencias, []);
});

test('rodar: checkout com mudança sem commit ou com commit próprio não é tocado', (t) => {
  const p = comRemoto(t);
  const f = path.join(p.raiz, 'src/cte.mjs');
  fs.writeFileSync(f, 'meu');
  const antes = p.g('rev-parse', 'HEAD');
  const r = rodarFila(p.cfg, { ia: 'claude', executarSessao: p.concluirFora });
  assert.equal(r.pendencias.length, 1);
  assert.equal(p.g('rev-parse', 'HEAD'), antes);
  assert.equal(fs.readFileSync(f, 'utf8'), 'meu');

  const q = comRemoto(t);
  fs.writeFileSync(path.join(q.raiz, 'src/cte.mjs'), 'meu');
  q.g('commit', '-qam', 'meu');
  const ponta = q.g('rev-parse', 'HEAD');
  rodarFila(q.cfg, { ia: 'claude', executarSessao: q.concluirFora });
  assert.equal(q.g('rev-parse', 'HEAD'), ponta);
});

test('pacote: construtor é avisado de que compilar já roda o build citado em PRONTO', (t) => {
  const p = usar(t);
  const pacote = (agente, cfg = p.cfg) => montar({ cfg, ia: 'ollama', agente, cli: 'kit', task: acharTask(cfg, 'T-012') });
  assert.match(pacote('construtor'), /"build" já roda npm run build: não rode à parte, mesmo que o pedido ou PRONTO cite/);
  assert.doesNotMatch(pacote('programador'), /já roda npm run build/);
  const semBuild = usar(t, { config: { comandos: { test: 'npm test' } } });
  assert.doesNotMatch(pacote('construtor', semBuild.cfg), /"build" já roda/);
});

test('leitura: faixas cujas folgas se encostam podem ser lidas de uma vez no planejador; as distantes, não', (t) => {
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': TASK.replace('src/grande.mjs:400-480', 'src/grande.mjs:347-384 · :413-438 · :500-520') } });
  const task = acharTask(p.cfg, 'T-012');
  const ler = (ini, fim) => decidir({ cfg: p.cfg, agente: 'planejador', liberados: task.leitura, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini, qtd: fim - ini + 1 } });
  assert.equal(ler(347, 438), null);
  assert.equal(ler(327, 458), null);
  assert.match(ler(347, 459), /leia só 347-384 ou 413-438 ou 500-520/);
  assert.match(ler(413, 520), /leia só/);
});

test('local: comando do kit que compila ou testa tem o prazo do próprio kit; o resto, 2 min', () => {
  const cli = 'node C:/Users/x/.kit-agentes/cli.mjs';
  for (const c of [`${cli} compilar`, `cd "E:/p" && ${cli} testar`, `${cli.replaceAll('/', '\\')} compilar`]) assert.ok(prazoDoComando(c) > 9 * 60e3, c);
  for (const c of ['npm test', `${cli} ler src/compilar.mjs`, 'npm run compilar']) assert.equal(prazoDoComando(c), 120e3, c);
});

test('melhorias: a trava de faixa é uma só, com qualquer quantidade de faixas', (t) => {
  const p = usar(t);
  // Os testes de cima também registram bloqueio na mesma caixa.
  const limpar = () => fs.rmSync(path.join(INSTALADO(), 'melhorias.jsonl'), { force: true });
  limpar();
  t.after(limpar);
  const dica = '(use início e quantidade de linhas; uma por leitura)';
  for (const f of ['1-5', '1-5 ou 20-30', '1-5 ou 20-30 ou 47-51']) registrar(p.cfg, { tipo: 'bloqueio', texto: `banco/a.sql: leia só ${f} ${dica}` });
  assert.deepEqual(listarMelhorias().map((g) => g.vezes), [3]);
  registrar(p.cfg, { tipo: 'bloqueio', texto: 'teto de 1500 linhas lidas nesta task' });
  assert.equal(listarMelhorias().length, 2);
});
