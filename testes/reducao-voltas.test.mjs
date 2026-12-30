import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { analisarMetricas, formatarAnalise } from '../nucleo/analisar.mjs';
import { concluir, faltasDe } from '../nucleo/andamento.mjs';
import { registrarAtividade } from '../nucleo/atividade.mjs';
import { registrarExecucao } from '../nucleo/custo.mjs';
import { conferir, encerrar, preparar, registrarEdicao, vincular } from '../nucleo/despacho.mjs';
import { decidir } from '../nucleo/escopo.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { antes } from '../nucleo/eventos.mjs';
import { fecharLote } from '../nucleo/fechar.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { checarDiff, ehPrivadaDelphi } from '../nucleo/revisao-rapida.mjs';
import { promptDoLote, rodarFila, selecionarBloco } from '../nucleo/rodar.mjs';
import { acharTask, marcarFeitas, semTestador } from '../nucleo/tarefas.mjs';
import { executarBuildDireto, executarVerificacaoDireta } from '../nucleo/verificar.mjs';
import { provaFresca, registrarProvaComando } from '../nucleo/vigia.mjs';
import { projeto, TASK } from './apoio.mjs';

const CLI = path.resolve('cli.mjs');
const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };

const TASK_BAIXO = TASK
  .replace('RISCO: fiscal', 'RISCO: baixo')
  .replace('src/cfop.mjs (novo)', 'src/cfop.mjs');

test('T-001: TDD integrado em RISCO baixo no perfil padrão; RISCO fiscal, TDD separado e perfil rigoroso mantêm testador separado', (t) => {
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}\n${TASK.replace('T-012', 'T-013')}\n${TASK_BAIXO.replace('T-012', 'T-014').replace('RISCO: baixo', 'RISCO: baixo · TDD: separado')}`,
      'src/cfop.mjs': 'export const ok = true;\n',
    },
  });

  const tBaixo = acharTask(p.cfg, 'T-012');
  const tFiscal = acharTask(p.cfg, 'T-013');
  const tSep = acharTask(p.cfg, 'T-014');

  assert.equal(semTestador(tBaixo, p.cfg), true);
  assert.equal(semTestador(tFiscal, p.cfg), false);
  assert.equal(semTestador(tSep, p.cfg), false);

  // Programador pode criar/editar o teste em RISCO: baixo no perfil padrão.
  assert.equal(decidir({ cfg: p.cfg, agente: 'programador', task: tBaixo, acao: 'criar', caminho: 'tests/cfop.test.mjs' }), null);
  // Mas em RISCO: fiscal ou TDD: separado continua bloqueado no arquivo de teste.
  assert.match(decidir({ cfg: p.cfg, agente: 'programador', task: tFiscal, acao: 'criar', caminho: 'tests/cfop.test.mjs' }), /não altera teste/);
  assert.match(decidir({ cfg: p.cfg, agente: 'programador', task: tSep, acao: 'criar', caminho: 'tests/cfop.test.mjs' }), /não altera teste/);

  // Perfil rigoroso restaura testador separado mesmo em RISCO: baixo.
  const cfgRigoroso = { ...p.cfg, execucao: { ...p.cfg.execucao, perfil: 'rigoroso' } };
  assert.equal(semTestador(tBaixo, cfgRigoroso), false);
  assert.match(decidir({ cfg: cfgRigoroso, agente: 'programador', task: tBaixo, acao: 'criar', caminho: 'tests/cfop.test.mjs' }), /não altera teste/);

  // Pacote informa TDD integrado ao programador em RISCO: baixo.
  const pkt = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task: tBaixo, cli: 'kit' });
  assert.match(pkt, /# TDD INTEGRADO \(RISCO BAIXO\)/);
});

test('T-002: checarDiff aprova diff pequeno em RISCO baixo sem LLM, detecta arquivo fora de ARQ e localiza chamadores de assinatura alterada', (t) => {
  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) {\n  return cfop ? "" : "erro";\n}\n',
      'src/consumidor.mjs': 'import { validarCfop } from "./cfop.mjs";\nexport const r = validarCfop("5353");\n',
      'tests/cfop.test.mjs': 'export const t = 1;\n',
    },
  });

  // 1) Alteração pequena só no corpo (sem mudar assinatura) dentro de ARQ → APROVADO SEM LLM.
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(cfop) {\n  return cfop && cfop.length === 4 ? "" : "erro";\n}\n');
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), 'export const t = 2;\n');
  const rOk = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.precisaRevisorLlm, false);
  assert.match(rOk.texto, /MODO: APROVADO SEM LLM/);

  // Com suíte e build verdes, `concluir` aceita a revisão rápida sem exigir revisor LLM.
  atualizar(p.raiz, (e) => {
    e.testes = { status: 'PASSOU', inicio: Date.now() + 10, raiz: p.raiz };
    e.build = { status: 'PASSOU', inicio: Date.now() + 10, raiz: p.raiz };
  });
  assert.deepEqual(faltasDe(p.cfg, acharTask(p.cfg, 'T-012')), []);

  // 2) Mudança na assinatura pública exportada → detecta chamador sem LLM e escala para revisor LLM.
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(cfop, ufOrig, ufDest) {\n  return cfop && ufOrig === ufDest ? "" : "erro";\n}\n');
  const rAss = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rAss.ok, true);
  assert.equal(rAss.precisaRevisorLlm, true);
  assert.deepEqual(rAss.assinaturasAlteradas, ['validarCfop']);
  assert.ok(rAss.chamadores.some((c) => c.simbolo === 'validarCfop' && c.locais.some((l) => l.startsWith('src/consumidor.mjs:'))));
  assert.match(rAss.texto, /ESCALAR PARA REVISOR LLM/);
  assert.match(faltasDe(p.cfg, acharTask(p.cfg, 'T-012')).join(';'), /sem revisão/);

  // 3) Arquivo alterado fora de ARQ → bloqueante determinístico.
  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const x = 999;\n');
  const rFora = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rFora.ok, false);
  assert.ok(rFora.arquivosForaArq.includes('src/outro.mjs'));
  assert.match(rFora.texto, /VEREDITO: REPROVADO/);
});

test('T-003: revisor suporta lote (múltiplas tasks), recebe contexto UTF-8 + checar-diff e respeita teto maxAcoesRevisor', (t) => {
  const task2 = TASK_BAIXO
    .replace('T-012', 'T-013')
    .replace('src/cfop.mjs', 'src/outro.mjs')
    .replace('tests/cfop.test.mjs (novo, teste)', 'tests/outro.test.mjs (novo, teste)');
  const p = usar(t, {
    git: true,
    config: { limites: { maxAcoesRevisor: 2 } },
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}\n${task2}`,
      'src/cfop.mjs': 'export const a = 1;\n',
      'tests/cfop.test.mjs': 'export const t1 = 1;\n',
      'tests/outro.test.mjs': 'export const t2 = 1;\n',
    },
  });

  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const x = 2;\n');

  const prep = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012, T-013\nRevise o lote.', ia: 'antigravity', cli: 'kit' });
  assert.equal(prep.negar, undefined);
  assert.match(prep.prompt, /# TASKS DO LOTE \(T-012, T-013\)/);
  assert.match(prep.prompt, /# CONTEXTO DE LER/);
  assert.match(prep.prompt, /# CHECAGEM AUTOMÁTICA E CHAMADORES/);

  assert.ok(vincular(p.cfg, 'rev-lote', 'revisor', prep.prompt));
  // 2 leituras dentro do teto passam; a 3ª dispara o vigia de limite do revisor.
  assert.equal(conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'rev-lote', agente: 'revisor', acao: 'ler', caminho: 'src/cte.mjs', dir: p.raiz, cli: 'kit' }), null);
  assert.equal(conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'rev-lote', agente: 'revisor', acao: 'ler', caminho: 'src/outro.mjs', dir: p.raiz, cli: 'kit' }), null);
  const bloq = conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'rev-lote', agente: 'revisor', acao: 'ler', caminho: 'src/cfop.mjs', dir: p.raiz, cli: 'kit' });
  assert.match(bloq, /teto de 2 leituras\/buscas do revisor atingido/);

  // Reprovação específica em BLOQUEANTE: T-013 aprova T-012 e reprova só T-013.
  encerrar(p.cfg, 'rev-lote', 'BLOQUEANTE: T-013 src/outro.mjs:1 — valor incorreto\nVEREDITO: REPROVADO');
  const est = lerEstado(p.raiz);
  assert.equal(est.vereditos['T-012']?.revisor?.veredito, 'APROVADO');
  assert.equal(est.vereditos['T-013']?.revisor?.veredito, 'REPROVADO');
  assert.equal(est.rodadas['T-012'] || 0, 0);
  assert.equal(est.rodadas['T-013'], 1);
});

test('T-004: pacote pronto-para-editar usa teto nuvem (32k), mantém 8k no Ollama e pré-injeta código UTF-8 e Windows-1252', (t) => {
  const bytesAnsi = Buffer.concat([
    Buffer.from('unit uAnsi;\r\n// valida'),
    Buffer.from([0xE7, 0xE3]),
    Buffer.from('o\r\nend.\r\n'),
  ]);
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'src/cfop.mjs': 'export function validarCfop(c) {\n  return c;\n}\n',
      'src/uAnsi.pas': bytesAnsi,
    },
  });
  const task = acharTask(p.cfg, 'T-012');

  const pktNuvem = montar({
    cfg: p.cfg, ia: 'antigravity', agente: 'programador', task,
    liberados: [{ caminho: 'src/uAnsi.pas', faixa: [1, 3] }], cli: 'kit',
  });
  assert.match(pktNuvem, /# CÓDIGO NO ESCOPO \(já carregado em UTF-8/);
  assert.match(pktNuvem, /export function validarCfop\(c\)/);
  assert.match(pktNuvem, /\/\/ validação/);

  // No Ollama não pré-injeta o bloco grande de nuvem e respeita teto menor.
  const pktLocal = montar({ cfg: p.cfg, ia: 'ollama', agente: 'programador', task, cli: 'kit' });
  assert.doesNotMatch(pktLocal, /# CÓDIGO NO ESCOPO/);
});

test('T-005: prova fresca de teste/build do programador é reaproveitada em verificar/compilar e invalidada após nova edição', (t) => {
  const log = path.join(os.tmpdir(), `kit-prova-${Date.now()}-${Math.random().toString(36).slice(2)}.log`);
  t.after(() => fs.rmSync(log, { force: true }));
  const cmdTest = 'node prova-t.mjs';
  const cmdBuild = 'node prova-b.mjs';
  const p = usar(t, {
    config: { comandos: { test: cmdTest, build: cmdBuild } },
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO.replace('`npm test` verde', 'suíte verde')}`,
      'src/cfop.mjs': 'export const a = 1;\n',
      'prova-t.mjs': `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, 'T\\n');\n`,
      'prova-b.mjs': `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, 'B\\n');\n`,
    },
  });

  // 1) Hook PostToolUse do Antigravity registra prova quando comando exato da suíte/build sai com código 0.
  tratarAgy({
    hookEventName: 'PostToolUse',
    cwd: p.raiz,
    conversationId: 'sub-p1',
    toolCall: { name: 'run_command', args: { CommandLine: `Set-Location "${p.raiz}"; ${cmdTest}` } },
    toolResult: { output: 'Command exited with code 0.\nok' },
  });
  assert.ok(provaFresca(p.cfg, p.raiz, 'suite'));

  // Comando que falhou (exit 1) NÃO registra prova de build!
  tratarAgy({
    hookEventName: 'PostToolUse',
    cwd: p.raiz,
    conversationId: 'sub-p1',
    toolCall: { name: 'run_command', args: { CommandLine: cmdBuild } },
    toolResult: { output: 'Command exited with code 1.\nerro' },
  });
  assert.equal(provaFresca(p.cfg, p.raiz, 'build'), null);

  // Hook PostToolUse do Claude registra prova de build quando exitCode=0.
  tratarClaude({
    hook_event_name: 'PostToolUse',
    cwd: p.raiz,
    session_id: 'cl-1',
    tool_name: 'Bash',
    tool_input: { command: cmdBuild },
    tool_response: { exitCode: 0, stdout: 'ok' },
  });
  assert.ok(provaFresca(p.cfg, p.raiz, 'build'));

  // 2) executarBuildDireto e executarVerificacaoDireta reaproveitam a prova sem rodar o shell!
  const b1 = executarBuildDireto(p.cfg, { taskId: 'T-012' });
  assert.equal(b1.status, 'PASSOU');
  assert.equal(b1.reaproveitado, true);
  assert.match(b1.texto, /reaproveitado/);

  const v1 = executarVerificacaoDireta(p.cfg, { taskId: 'T-012' });
  assert.equal(v1.veredito, 'APROVADO');
  assert.equal(v1.reaproveitouSuite, true);
  assert.equal(fs.existsSync(log), false, 'nenhum comando externo deveria ter sido re-executado');

  // 3) Nova edição invalida imediatamente a prova e força re-execução real.
  registrarEdicao(p.cfg, path.join(p.raiz, 'src/cfop.mjs'), 's1');
  assert.equal(provaFresca(p.cfg, p.raiz, 'build'), null);
  assert.equal(provaFresca(p.cfg, p.raiz, 'suite'), null);

  const b2 = executarBuildDireto(p.cfg, { taskId: 'T-012' });
  assert.equal(b2.reaproveitado, undefined);
  const v2 = executarVerificacaoDireta(p.cfg, { taskId: 'T-012' });
  assert.equal(v2.reaproveitouSuite, false);
  const chamadas = fs.readFileSync(log, 'utf8').trim().split(/\r?\n/);
  assert.deepEqual(chamadas, ['B', 'T']);
});

test('T-006: kit fechar executa todo o pós-lote em 1 passo (checar-diff, build, verificar, concluir, arquivar, commit explícito)', (t) => {
  const p = usar(t, {
    git: true,
    config: { comandos: { test: 'node -e "console.log(\'ok\')"', build: 'node -e "console.log(\'build ok\')"' } },
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO.replace('`npm test` verde', 'suíte verde')}`,
      'src/cfop.mjs': 'export function validarCfop(c) {\n  return c;\n}\n',
      'tests/cfop.test.mjs': 'export const ok = true;\n',
    },
  });

  // Edita dentro de ARQ e registra prova fresca (como se o programador tivesse rodado o build).
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(c) {\n  return c ? "" : "vazio";\n}\n');
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), 'export const ok = 2;\n');
  registrarProvaComando(p.cfg, { comando: p.cfg.comandos.build, raiz: p.raiz, sessao: 's1' });

  // Arquivo não relacionado fica fora do commit explícito.
  fs.writeFileSync(path.join(p.raiz, 'solto.txt'), 'nao commitar\n');

  const r = fecharLote(p.cfg, { ids: ['T-012'], commitMsg: 'feat: fecha T-012' });
  assert.equal(r.ok, true, r.texto);
  assert.equal(r.build?.reaproveitado, true);
  assert.deepEqual(r.concluidas, ['T-012']);
  assert.equal(r.arquivados.length, 1);
  assert.ok(r.commit?.sha);
  assert.equal(r.commit.arquivos.includes('solto.txt'), false);
  assert.ok(r.commit.ignorados.includes('solto.txt'));

  // CLI `fechar --help` e `checar-diff --help` funcionam.
  const h = spawnSync(process.execPath, [CLI, 'fechar', '--help'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(h.status, 0);
  assert.match(h.stdout, /uso: fechar/);
});

test('T-007: kbLeituraOrquestrador padrão 60 KB libera 45 KB e bloqueia 70 KB; respeita configuração', (t) => {
  const p = usar(t, {
    arquivos: {
      'src/medio.txt': 'a'.repeat(45 * 1024),
      'src/grande.txt': 'a'.repeat(70 * 1024),
    },
  });
  assert.equal(antes({ cfg: p.cfg, ia: 'antigravity', acao: 'ler', caminho: path.join(p.raiz, 'src/medio.txt') }), null);
  assert.match(antes({ cfg: p.cfg, ia: 'antigravity', acao: 'ler', caminho: path.join(p.raiz, 'src/grande.txt') }), /Não leia inteiro/);

  const cfg30 = { ...p.cfg, limites: { ...p.cfg.limites, kbLeituraOrquestrador: 30 } };
  assert.match(antes({ cfg: cfg30, ia: 'antigravity', acao: 'ler', caminho: path.join(p.raiz, 'src/medio.txt') }), /Não leia inteiro/);
});

test('T-008: rodarFila agrupa cadeia sequencial de RISCO baixo na mesma sessão e analisar exibe métricas de voltas/task', (t) => {
  const mk = (id, dep, arq, risco = 'baixo') => `### ${id}: Task ${id}\n- [ ] Concluída\n- TIPO: api · DEP: ${dep} · RISCO: ${risco}\n- ARQ: ${arq}\n`;
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': null,
      'docs/planos/cadeia.md': mk('T-001', 'nenhuma', 'src/a.mjs')
        + mk('T-002', 'T-001', 'src/a.mjs')
        + mk('T-003', 'T-002', 'src/a.mjs')
        + mk('T-004', 'T-003', 'src/a.mjs', 'fiscal'),
    },
  });

  // 1) selecionarBloco agrupa T-001 -> T-002 -> T-003 (RISCO baixo) e para antes de T-004 (RISCO fiscal).
  const bloco = selecionarBloco(p.cfg, { maxTasks: 4 });
  assert.deepEqual(bloco.map((x) => x.id), ['T-001', 'T-002', 'T-003']);
  assert.match(promptDoLote(bloco, { cli: 'kit' }), /T-001 → T-002 → T-003/);
  assert.match(promptDoLote(bloco, { cli: 'kit' }), /kit fechar T-001 T-002 T-003/);

  // 2) rodarFila executa T-001..T-003 em 1 sessão e T-004 em outra isolada = 2 sessões em vez de 4.
  const sessoes = [];
  const r = rodarFila(p.cfg, {
    ia: 'claude',
    executarSessao: ({ prompt }) => {
      const ids = prompt.match(/\/kit-executar ([^\n]+)/)[1].trim().split(/\s+/);
      sessoes.push(ids);
      const f = path.join(p.raiz, 'docs/planos/cadeia.md');
      fs.writeFileSync(f, marcarFeitas(fs.readFileSync(f, 'utf8'), ids).md);
      return { status: 0, saida: 'ok' };
    },
  });
  assert.deepEqual(sessoes, [['T-001', 'T-002', 'T-003'], ['T-004']]);
  assert.equal(r.concluidas.length, 4);

  // 3) analisarMetricas calcula subagentes/task, ações/task, tempo médio/task, revisões sem LLM e provas reaproveitadas.
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-voltas-'));
  const antesCasa = process.env.KIT_CASA;
  const antesSem = process.env.KIT_SEM_REGISTRO;
  process.env.KIT_CASA = casa;
  delete process.env.KIT_SEM_REGISTRO;
  t.after(() => {
    if (antesCasa === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antesCasa;
    if (antesSem !== undefined) process.env.KIT_SEM_REGISTRO = antesSem;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });

  const proj = path.basename(p.raiz);
  registrarExecucao(p.cfg, { id: 'e1', task: 'T-001', agente: 'programador', ia: 'antigravity', inicio: Date.now() - 30000 }, {});
  registrarExecucao(p.cfg, { id: 'e2', task: 'T-002', agente: 'programador', ia: 'antigravity', inicio: Date.now() - 20000 }, {});
  registrarAtividade(p.cfg, { tipo: 'acao', ia: 'antigravity', agente: 'programador', task: 'T-001', detalhe: 'editar' });
  registrarAtividade(p.cfg, { tipo: 'acao', ia: 'antigravity', agente: 'orquestrador', task: 'T-001', detalhe: 'fechar' });
  registrarAtividade(p.cfg, { tipo: 'revisao-rapida', task: 'T-001', detalhe: 'APROVADO SEM LLM', extra: { ok: true, precisaRevisorLlm: false } });
  registrarAtividade(p.cfg, { tipo: 'build', task: 'T-001', detalhe: 'PASSOU (reaproveitado)', extra: { status: 'PASSOU', reaproveitado: true } });

  const d = analisarMetricas({ projeto: proj });
  assert.equal(d.resumo.subagentesPorTask, 1);
  assert.equal(d.resumo.acoesPorTask, 1);
  assert.equal(d.resumo.revisoesSemLlm, 1);
  assert.equal(d.resumo.provasReaproveitadas, 1);
  const txt = formatarAnalise(d);
  assert.match(txt, /voltas\/task: 1 subagentes\/task · 1 ações\/task/);
  assert.match(txt, /economia sem LLM: 1 revisão\(ões\) sem LLM · 1 prova\(s\) reaproveitada\(s\)/);
});

test('autocorrecao [be7301]: revisor pode rodar cli ler com faixa "1 400" (espaco) ou "1-400" (hifen) e mantem travas', (t) => {
  const linhas = Array.from({ length: 120 }, (_, i) => `linha ${i + 1}`).join('\n');
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'src/cfop.mjs': `${linhas}\n`,
    },
  });
  const task = acharTask(p.cfg, 'T-012');
  const cli = 'node C:/kit/cli.mjs';

  // Aceita hífen e espaço para arquivo no escopo.
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', comando: `${cli} ler src/cfop.mjs 1-40`, dir: p.raiz, cli }), null);
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', comando: `${cli} ler src/cfop.mjs 1 40`, dir: p.raiz, cli }), null);
  // Continua bloqueando fora do escopo e segredos.
  assert.match(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', comando: `${cli} ler .env 1 10`, dir: p.raiz, cli }), /segredo/);
  assert.match(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', comando: `${cli} ler src/outro.mjs 1 10`, dir: p.raiz, cli }), /fora do escopo/);

  // CLI real aceita "ler <arq> 1 5" e devolve apenas as 5 linhas pedidas.
  const r = spawnSync(process.execPath, [CLI, 'ler', path.join(p.raiz, 'src/cfop.mjs'), '2', '4'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /linha 2/);
  assert.match(r.stdout, /linha 4/);
  assert.doesNotMatch(r.stdout, /linha 5/);
});

test('autocorrecao [751af1]/[ba459a]: ehPrivadaDelphi e checarDiff ignoram metodos private/implementation em .pas', (t) => {
  const unitAntes = [
    'unit Relatorio.Builder;',
    'interface',
    'type',
    '  TBuilder = class',
    '  private',
    '    procedure HelperPrivado;',
    '  strict private',
    '    function CalcInterno: Integer;',
    '  public',
    '    procedure GerarPublico;',
    '  end;',
    'implementation',
    'procedure HelperLocal;',
    'begin',
    'end;',
    'end.',
  ];
  assert.equal(ehPrivadaDelphi(unitAntes, 6), true);
  assert.equal(ehPrivadaDelphi(unitAntes, 8), true);
  assert.equal(ehPrivadaDelphi(unitAntes, 10), false);
  assert.equal(ehPrivadaDelphi(unitAntes, 13), true);

  const taskPas = TASK_BAIXO.replace('src/cfop.mjs', 'src/Builder.pas').replace('tests/cfop.test.mjs (novo, teste)', 'tests/cfop.test.mjs');
  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskPas}`,
      'src/Builder.pas': `${unitAntes.join('\n')}\n`,
      'tests/cfop.test.mjs': 'export const ok = true;\n',
    },
  });
  const unitDepois = unitAntes.map((l) => (l.includes('HelperPrivado;') ? '    procedure HelperPrivadoNovo;' : l)).join('\n');
  fs.writeFileSync(path.join(p.raiz, 'src/Builder.pas'), `${unitDepois}\n`);
  const rPriv = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rPriv.ok, true);
  assert.deepEqual(rPriv.assinaturasAlteradas, []);

  const unitPub = unitAntes.map((l) => (l.includes('GerarPublico;') ? '    procedure GerarPublico(const AOpcao: string);' : l)).join('\n');
  fs.writeFileSync(path.join(p.raiz, 'src/Builder.pas'), `${unitPub}\n`);
  const rPub = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rPub.ok, true);
  assert.deepEqual(rPub.assinaturasAlteradas, ['GerarPublico']);
});

test('autocorrecao [22b80d]/[34ccce]: revisao em lote usa ARQ combinado no checarDiff e escala teto padrao do revisor', (t) => {
  const task2 = TASK_BAIXO
    .replace('T-012', 'T-013')
    .replace('src/cfop.mjs', 'src/outro.mjs')
    .replace('tests/cfop.test.mjs (novo, teste)', 'tests/outro.test.mjs (novo, teste)');
  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}\n${task2}`,
      'src/cfop.mjs': 'export const a = 1;\n',
      'src/outro.mjs': 'export const b = 1;\n',
      'tests/cfop.test.mjs': 'export const t1 = 1;\n',
      'tests/outro.test.mjs': 'export const t2 = 1;\n',
    },
  });
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const b = 2;\n');

  const prep = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012, T-013\nRevise o lote.', ia: 'antigravity', cli: 'kit' });
  assert.equal(prep.negar, undefined);
  assert.doesNotMatch(prep.prompt, /arquivo\(s\) fora de ARQ/);
  assert.ok(vincular(p.cfg, 'rev-lote-esc', 'revisor', prep.prompt));
  // Teto padrão em lote de 2 tasks = 6 + 2 = 8 leituras permitidas.
  for (let i = 0; i < 8; i++) {
    assert.equal(conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'rev-lote-esc', agente: 'revisor', acao: 'ler', caminho: 'src/cfop.mjs', dir: p.raiz, cli: 'kit' }), null);
  }
  const bloq = conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'rev-lote-esc', agente: 'revisor', acao: 'ler', caminho: 'src/cfop.mjs', dir: p.raiz, cli: 'kit' });
  assert.match(bloq, /teto de 8 leituras\/buscas do revisor atingido/);
});
