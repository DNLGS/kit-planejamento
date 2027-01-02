import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tratar as tratarAntigravity } from '../adaptadores/antigravity/hook.mjs';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { concluir, faltasDe } from '../nucleo/andamento.mjs';
import { conferir, encerrar, preparar, registrarEdicao, vincular } from '../nucleo/despacho.mjs';
import { atualizar, dormir, lerEstado } from '../nucleo/estado.mjs';
import { criar, integrar } from '../nucleo/paralelo.mjs';
import { acharTask } from '../nucleo/tarefas.mjs';
import { rodarSuite } from '../nucleo/testes.mjs';
import { projeto } from './apoio.mjs';

const VENCIDA = /houve edição depois da revisão/;
const JA_APROVADA = /já aprovada\(s\) pelo revisor sem edição posterior/;
const SEM_VEREDITO = 'Li o arquivo e volto depois.';
const REPROVADO = 'VEREDITO: REPROVADO\nBLOQUEANTE: T-001 e T-002 com valor errado';
const APROVADO = 'VEREDITO: APROVADO';

const plano = (id, arq) => `# Plano ${id}\n\n### ${id}: Task ${id}\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: fiscal\n- OBJ: mudar o arquivo\n- LIB: nenhuma\n- ARQ: ${arq}\n- LER: src/cte.mjs\n- FAZER: 1) mudar\n- TESTES: ok\n- NUNCA: nada\n- PRONTO: ok\n`;

function comTask(t, { arq = 'src/a.mjs', arquivos = {} } = {}) {
  const p = projeto({
    git: true,
    config: { comandos: { test: `"${process.execPath}" -e "process.exit(0)"`, build: '' } },
    arquivos: {
      '.env': null,
      'docs/planos/lote.md': plano('T-001', arq),
      'src/a.mjs': 'export const a = 1;\n',
      'src/b.mjs': 'export const b = 1;\n',
      ...arquivos,
    },
  });
  t.after(p.fim);
  return p;
}

function editar(p, rel, texto, raiz = p.raiz) {
  dormir(20);
  fs.writeFileSync(path.join(raiz, rel), texto);
  registrarEdicao(p.cfg, path.join(raiz, rel), 's');
  dormir(20);
}

const editarOutro = (p) => editar(p, 'src/outro.mjs', 'export const x = 2;\n');

function suiteVerde(p) {
  dormir(20);
  const r = rodarSuite(p.cfg, { sessao: 's' });
  assert.notEqual(r.status, 'FALHOU', r.texto);
  assert.deepEqual(lerEstado(p.cfg.principal).sujo, {});
}

const faltas = (p, id = 'T-001') => faltasDe(p.cfg, acharTask(p.cfg, id));
const delegarRevisor = (p, campos = 'TASK: T-001') => preparar({ cfg: p.cfg, agente: 'revisor', prompt: `${campos}\nRevise.`, ia: 'claude', cli: 'kit' });

// Primeira passada do revisor: termina com o texto dado e pode ser retomado.
// O arquivo de ARQ já muda antes dela: sem diff, a revisão prévia compara o último commit e nega a delegação.
function revisar(p, texto, campos, raiz = p.raiz) {
  fs.writeFileSync(path.join(raiz, 'src/a.mjs'), 'export const a = 10;\n');
  const prep = delegarRevisor(p, campos);
  assert.ok(prep.prompt, prep.negar);
  assert.ok(vincular(p.cfg, 'rev-1', 'revisor', prep.prompt));
  dormir(20);
  encerrar(p.cfg, 'rev-1', texto);
}

const agir = (p, acao, rel, { faixa, inteiro, raiz = p.raiz } = {}) => {
  dormir(20);
  const motivo = conferir({ cfg: p.cfg, ia: 'claude', agenteId: 'rev-1', agente: 'revisor', acao, caminho: path.join(raiz, rel), faixa, inteiro });
  dormir(20);
  return motivo;
};
// Sem faixa, a ferramenta devolve o arquivo todo: é o que o hook informa em "inteiro".
const ler = (p, rel, opcoes = {}) => assert.equal(agir(p, 'ler', rel, { inteiro: !opcoes.faixa, ...opcoes }), null);

function lerPeloAntigravity(p, name, args) {
  dormir(20);
  const r = tratarAntigravity({ hookEventName: 'PreToolUse', conversationId: 'rev-1', workspacePaths: [p.raiz], toolCall: { name, args } });
  dormir(20);
  assert.notEqual(r?.decision, 'deny', r?.reason);
}

function lerPeloClaude(p, rel, extra = {}) {
  dormir(20);
  const r = tratarClaude({
    hook_event_name: 'PreToolUse', agent_id: 'rev-1', agent_type: 'revisor', cwd: p.raiz,
    tool_name: 'Read', tool_input: { file_path: path.join(p.raiz, rel), ...extra },
  }, { projeto: p.raiz });
  dormir(20);
  assert.notEqual(r?.hookSpecificOutput?.permissionDecision, 'deny', r?.hookSpecificOutput?.permissionDecisionReason);
}

// Revisor reprovou e o ARQ foi corrigido: falta ele reler e aprovar.
function reprovadaEEditada(t, texto = 'export const a = 2;\n') {
  const p = comTask(t);
  revisar(p, REPROVADO);
  editar(p, 'src/a.mjs', texto);
  return p;
}

function aprovar(p, id = 'T-001') {
  encerrar(p.cfg, 'rev-1', APROVADO);
  assert.equal(lerEstado(p.cfg.principal).vereditos[id]?.revisor?.veredito, 'APROVADO');
}

function confereVencida(p, id) {
  suiteVerde(p);
  assert.match(faltas(p, id).join('; '), VENCIDA);
}

test('sem veredito, ARQ e outro arquivo editados, retomado que só lista aprova: vencida', (t) => {
  const p = comTask(t);
  revisar(p, SEM_VEREDITO);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  editarOutro(p);
  assert.equal(agir(p, 'listar', 'src'), null);
  aprovar(p);
  confereVencida(p);
});

test('revisor iniciado há 3 h, ARQ e outro arquivo editados, retomado que só lista aprova: vencida', (t) => {
  const p = comTask(t);
  revisar(p, SEM_VEREDITO);
  atualizar(p.cfg.principal, (e) => { e.agentes['rev-1'].inicio = Date.now() - 3 * 3600e3; });
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  editarOutro(p);
  assert.equal(agir(p, 'listar', 'src'), null);
  aprovar(p);
  confereVencida(p);
});

test('reprovou, ARQ editado, retomado relê inteiro e aprova: vale, concluir passa e revisor novo é negado', (t) => {
  const p = comTask(t);
  revisar(p, REPROVADO);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  ler(p, 'src/a.mjs');
  aprovar(p);
  suiteVerde(p);
  assert.deepEqual(faltas(p), []);
  assert.match(delegarRevisor(p).negar || '', JA_APROVADA);
  assert.doesNotThrow(() => concluir(p.cfg, 'T-001'));
  assert.equal(acharTask(p.cfg, 'T-001').feita, true);
});

test('reprovou, ARQ editado, retomado lê só outro arquivo e aprova: vencida', (t) => {
  const p = comTask(t);
  revisar(p, REPROVADO);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  ler(p, 'src/cte.mjs');
  aprovar(p);
  confereVencida(p);
});

test('ARQ editado, retomado sem ação nenhuma aprova: vencida', (t) => {
  const p = comTask(t);
  revisar(p, SEM_VEREDITO);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  editarOutro(p);
  aprovar(p);
  confereVencida(p);
});

test('ARQ editado, retomado relê só uma faixa e aprova: vencida', (t) => {
  const p = comTask(t);
  revisar(p, SEM_VEREDITO);
  editar(p, 'src/a.mjs', 'export const a = 2;\nexport const c = 3;\n');
  editarOutro(p);
  ler(p, 'src/a.mjs', { faixa: { ini: 1, qtd: 1 } });
  aprovar(p);
  confereVencida(p);
});

test('ARQ relido inteiro e editado de novo antes do veredito: vencida', (t) => {
  const p = comTask(t);
  revisar(p, SEM_VEREDITO);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  ler(p, 'src/a.mjs');
  editar(p, 'src/a.mjs', 'export const a = 3;\n');
  editarOutro(p);
  aprovar(p);
  confereVencida(p);
});

test('dois arquivos de ARQ editados e só um relido: vencida', (t) => {
  const p = comTask(t, { arq: 'src/a.mjs · src/b.mjs' });
  revisar(p, SEM_VEREDITO);
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  editar(p, 'src/b.mjs', 'export const b = 2;\n');
  editarOutro(p);
  ler(p, 'src/a.mjs');
  aprovar(p);
  confereVencida(p);
});

test('lote com duas tasks editadas e só o arquivo de T-001 relido: T-001 vale e T-002 vence', (t) => {
  const p = comTask(t, { arquivos: { 'docs/planos/segundo.md': plano('T-002', 'src/b.mjs') } });
  revisar(p, REPROVADO, 'TASK: T-001, T-002');
  editar(p, 'src/a.mjs', 'export const a = 2;\n');
  editar(p, 'src/b.mjs', 'export const b = 2;\n');
  ler(p, 'src/a.mjs');
  aprovar(p);
  aprovar(p, 'T-002');
  suiteVerde(p);
  assert.deepEqual(faltas(p), []);
  assert.match(faltas(p, 'T-002').join('; '), VENCIDA);
});

test('worktree editada e relido só o arquivo de mesmo nome do checkout principal: integrar recusa', (t) => {
  const p = comTask(t);
  const wt = criar(p.cfg, 'T-001');
  revisar(p, SEM_VEREDITO, `TASK: T-001\nPASTA: ${wt}`, wt);
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);
  // Edição sem relação com a task, só registrada: o checkout principal segue limpo.
  registrarEdicao(p.cfg, path.join(p.raiz, 'src/outro.mjs'), 's');
  // O kit pode bloquear esta leitura; liberada ou não, ela não conta para a worktree.
  agir(p, 'ler', 'src/a.mjs', { inteiro: true });
  aprovar(p);

  assert.throws(() => integrar(p.cfg, 'T-001', { sessao: 's' }), VENCIDA);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/a.mjs'), 'utf8'), 'export const a = 1;\n');
});

test('hook do Antigravity: view_file_outline do ARQ editado e aprova: vencida', (t) => {
  const p = reprovadaEEditada(t);
  lerPeloAntigravity(p, 'view_file_outline', { AbsolutePath: path.join(p.raiz, 'src/a.mjs') });
  aprovar(p);
  confereVencida(p);
});

test('hook do Antigravity: view_code_item do ARQ editado e aprova: vencida', (t) => {
  const p = reprovadaEEditada(t);
  lerPeloAntigravity(p, 'view_code_item', { File: path.join(p.raiz, 'src/a.mjs'), NodePath: 'a' });
  aprovar(p);
  confereVencida(p);
});

test('hook do Antigravity: view_file do ARQ editado e aprova: vale', (t) => {
  const p = reprovadaEEditada(t);
  lerPeloAntigravity(p, 'view_file', { AbsolutePath: path.join(p.raiz, 'src/a.mjs') });
  aprovar(p);
  suiteVerde(p);
  assert.deepEqual(faltas(p), []);
});

test('hook do Claude: Read do ARQ editado e aprova: vale', (t) => {
  const p = reprovadaEEditada(t);
  lerPeloClaude(p, 'src/a.mjs');
  aprovar(p);
  suiteVerde(p);
  assert.deepEqual(faltas(p), []);
});

test('hook do Claude: Read com limit do ARQ editado e aprova: vencida', (t) => {
  const p = reprovadaEEditada(t);
  lerPeloClaude(p, 'src/a.mjs', { limit: 1 });
  aprovar(p);
  confereVencida(p);
});

test('ARQ editado com 41.000 bytes em 500 linhas, relido inteiro e aprovado: vencida', (t) => {
  const texto = `// ${'x'.repeat(78)}\n`.repeat(500);
  assert.equal(Buffer.byteLength(texto), 41000);
  const p = reprovadaEEditada(t, texto);
  ler(p, 'src/a.mjs');
  aprovar(p);
  confereVencida(p);
});

test('ARQ editado com linha de 2.001 caracteres, relido inteiro e aprovado: vencida', (t) => {
  const p = reprovadaEEditada(t, `export const a = 2;\n// ${'x'.repeat(1998)}\n`);
  ler(p, 'src/a.mjs');
  aprovar(p);
  confereVencida(p);
});

test('ARQ editado e relido sem a ferramenta informar inteiro: vencida', (t) => {
  const p = reprovadaEEditada(t);
  ler(p, 'src/a.mjs', { inteiro: undefined });
  aprovar(p);
  confereVencida(p);
});

// Revisor reprova na worktree e o ARQ é corrigido lá.
function worktreeReprovadaEEditada(t) {
  const p = comTask(t);
  const wt = criar(p.cfg, 'T-001');
  revisar(p, REPROVADO, `TASK: T-001\nPASTA: ${wt}`, wt);
  editar(p, 'src/a.mjs', 'export const a = 2;\n', wt);
  return { p, wt };
}

test('worktree relida inteira, mas ARQ também editado no checkout principal: integrar recusa', (t) => {
  const { p, wt } = worktreeReprovadaEEditada(t);
  editar(p, 'src/a.mjs', 'export const a = 3;\n');
  ler(p, 'src/a.mjs', { raiz: wt });
  aprovar(p);

  assert.throws(() => integrar(p.cfg, 'T-001', { sessao: 's' }), VENCIDA);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/a.mjs'), 'utf8'), 'export const a = 3;\n');
});

test('worktree relida inteira, sem edição no checkout principal: integrar aceita', (t) => {
  const { p, wt } = worktreeReprovadaEEditada(t);
  ler(p, 'src/a.mjs', { raiz: wt });
  aprovar(p);

  assert.match(integrar(p.cfg, 'T-001', { sessao: 's' }), /T-001 integrada/);
  // O autocrlf da máquina pode trocar o fim de linha no cherry-pick.
  assert.match(fs.readFileSync(path.join(p.raiz, 'src/a.mjs'), 'utf8'), /^export const a = 2;\r?\n$/);
});

test('sessão em .claude/worktrees: ARQ também editado no checkout principal durante a revisão, aprovação vence', (t) => {
  const { p, wt } = worktreeReprovadaEEditada(t);
  const sessao = path.join(p.raiz, '.claude/worktrees/x');
  fs.mkdirSync(sessao, { recursive: true });
  fs.cpSync(path.join(p.raiz, 'docs'), path.join(sessao, 'docs'), { recursive: true });
  editar(p, 'src/a.mjs', 'export const a = 3;\n');
  ler(p, 'src/a.mjs', { raiz: wt });
  encerrar({ ...p.cfg, raiz: sessao }, 'rev-1', APROVADO);
  assert.throws(() => integrar(p.cfg, 'T-001', { sessao: 's' }), VENCIDA);
});

test('revisor de task já commitada recebe SEM DIFF, não REPROVADO', (t) => {
  const p = comTask(t);
  execFileSync('git', ['-C', p.raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'outro trabalho'], { windowsHide: true });
  const prep = delegarRevisor(p);
  assert.equal(prep.negar, undefined);
  assert.match(prep.prompt, /SEM DIFF: nenhuma alteração encontrada para T-001/);
  assert.doesNotMatch(prep.prompt, /VEREDITO: REPROVADO \(corrija/);
});
