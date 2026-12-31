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
import { checarDiff } from '../nucleo/revisao-rapida.mjs';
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

test('pacote: task com teste próprio em PRONTO deixa a suíte inteira para o fechamento', (t) => {
  const p = usar(t);
  const pacote = (agente, pronto) => {
    fs.writeFileSync(path.join(p.raiz, 'docs/planos/cfop.md'), `# Plano\n\n${TASK_BAIXO.replace('`npm test` verde', pronto)}`);
    return montar({ cfg: p.cfg, ia: 'claude', agente, task: acharTask(p.cfg, 'T-012'), cli: 'kit' });
  };
  const aviso = /"npm test" é a suíte inteira: o kit roda uma vez no fechamento/;
  const proprio = '`node --test tests/cfop.test.mjs` e `npm test` verdes';
  assert.match(pacote('programador', proprio), aviso);
  assert.match(pacote('testador', proprio), aviso);
  assert.doesNotMatch(pacote('verificador', proprio), aviso);
  // Sem comando do teste da task, a suíte é a única prova que o agente tem.
  assert.doesNotMatch(pacote('programador', '`npm test` verde'), aviso);
  assert.doesNotMatch(pacote('programador', '`npx tsc --noEmit` e `npm test` verdes'), aviso);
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

test('prova da suíte gravada com testReport diferente de test é reaproveitada, e só enquanto nada mudou', (t) => {
  const log = path.join(os.tmpdir(), `kit-prova-${Date.now()}-${Math.random().toString(36).slice(2)}.log`);
  t.after(() => fs.rmSync(log, { force: true }));
  const p = usar(t, {
    config: { comandos: { test: 'node prova-t.mjs', testReport: 'node prova-t.mjs {dir}' } },
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO.replace('`npm test` verde', 'suíte verde')}`,
      'src/cfop.mjs': 'export const a = 1;\n',
      'prova-t.mjs': `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, 'T\\n');\n`,
    },
  });
  const rodadas = () => fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).length;

  assert.equal(executarVerificacaoDireta(p.cfg, { taskId: 'T-012' }).reaproveitouSuite, false);
  assert.equal(executarVerificacaoDireta(p.cfg, { taskId: 'T-012' }).reaproveitouSuite, true);
  assert.equal(rodadas(), 1, 'a segunda verificação não deveria rodar a suíte de novo');

  // Comando de teste trocado na config: a prova antiga não vale.
  const outra = { ...p.cfg, comandos: { ...p.cfg.comandos, test: 'node outra.mjs', testReport: 'node outra.mjs {dir}' } };
  assert.equal(provaFresca(outra, p.raiz, 'suite'), null);

  registrarEdicao(p.cfg, path.join(p.raiz, 'src/cfop.mjs'), 's1');
  assert.equal(executarVerificacaoDireta(p.cfg, { taskId: 'T-012' }).reaproveitouSuite, false);
  assert.equal(rodadas(), 2);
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

test('leitura grande pelo shell: despejar o arquivo inteiro bloqueia; recorte, redirecionamento e citação passam', (t) => {
  const p = usar(t, {
    arquivos: {
      'src/medio.txt': 'a'.repeat(45 * 1024),
      'src/grande.txt': 'a'.repeat(70 * 1024),
      'src/com espaco.txt': 'a'.repeat(70 * 1024),
    },
  });
  const shell = (comando, extra) => antes({ cfg: p.cfg, ia: 'claude', acao: 'shell', comando, dir: p.raiz, ...extra });
  const abs = path.join(p.raiz, 'src/grande.txt');

  for (const c of [
    'cat src/grande.txt',
    'cat -n ./src/grande.txt 2>/dev/null',
    'cat src/medio.txt src/grande.txt',
    'cat "src/com espaco.txt"',
    'git status; cat src/grande.txt || true',
    'cd src && cat grande.txt',
    `cd "${p.raiz}/src" && cat grande.txt`,
    'Get-Content src\\grande.txt',
    'Get-Content -Path src/grande.txt -Raw -Encoding utf8',
    'gc src/medio.txt,src/grande.txt',
    'type src\\grande.txt',
    'rtk proxy cat src/grande.txt',
    `cat "${abs}"`,
    ...(process.platform === 'win32' ? [`cat ${abs.replace(/\\/g, '/').replace(/^([A-Z]):/, (_, d) => `/${d.toLowerCase()}`)}`] : []),
  ]) assert.match(shell(c) || 'PASSOU', /grande\.txt: 70 KB\. Não leia inteiro|com espaco\.txt: 70 KB\. Não leia inteiro/, c);

  for (const c of [
    'cat src/medio.txt',
    'cat src/nao-existe.txt',
    'cat src/grande.txt | head -50',
    'cat src/grande.txt > copia.txt',
    'head -50 src/grande.txt',
    'Get-Content src/grande.txt -TotalCount 50',
    'Get-Content src/grande.txt -Tail 50',
    'Get-Content src/grande.txt | Select-Object -First 50',
    'grep -n erro src/grande.txt',
    'wc -c src/grande.txt',
    'type node',
    'echo "leia; cat src/grande.txt"',
    'git commit -m "troca\ncat src/grande.txt\npor busca"',
    "cat > rodar.sh <<'EOF'\ncat src/grande.txt\nEOF",
  ]) assert.equal(shell(c), null, c);

  // Mesmo limite da ferramenta de leitura, e subagente segue com as regras da task.
  const com = (kb) => ({ cfg: { ...p.cfg, limites: { ...p.cfg.limites, kbLeituraOrquestrador: kb } } });
  assert.match(shell('cat src/medio.txt', com(30)), /Não leia inteiro/);
  assert.equal(shell('cat src/grande.txt', com(0)), null);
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

test('T-009: cli.mjs ler aceita faixa com espaço, dois-pontos e hífen no hook e CLI; sintaxe inválida devolve dica clara', (t) => {
  const linhas = Array.from({ length: 30 }, (_, i) => `linha ${i + 1}`).join('\n');
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'src/cfop.mjs': `${linhas}\n`,
    },
  });
  const task = acharTask(p.cfg, 'T-012');

  // Hook aceita "ler arq 1-10", "ler arq 1 10" e "ler arq 1:10" para revisor.
  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit ler src/cfop.mjs 1-10', dir: p.raiz, cli: 'kit' }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit ler src/cfop.mjs 1 10', dir: p.raiz, cli: 'kit' }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit ler src/cfop.mjs 1:10', dir: p.raiz, cli: 'kit' }), null);

  // Sintaxe inválida de "kit ler" inclui dica de sintaxe válida do kit.
  const err = decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit ler src/cfop.mjs --lines 1-10', dir: p.raiz, cli: 'kit' });
  assert.match(err, /Sintaxe válida do kit: kit ler <arquivo> <início>-<fim>/);

  // CLI real `ler` lê corretamente tanto com espaço quanto com dois-pontos.
  const rEspaco = spawnSync(process.execPath, [CLI, 'ler', 'src/cfop.mjs', '5', '7'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(rEspaco.status, 0);
  assert.match(rEspaco.stdout, /5: linha 5/);
  assert.match(rEspaco.stdout, /7: linha 7/);
  assert.doesNotMatch(rEspaco.stdout, /8: linha 8/);

  const rPontos = spawnSync(process.execPath, [CLI, 'ler', 'src/cfop.mjs', '10:12'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(rPontos.status, 0);
  assert.match(rPontos.stdout, /10: linha 10/);
  assert.match(rPontos.stdout, /12: linha 12/);
});

test('T-010: revisão em lote une ARQ de todas as tasks, escala teto padrão do revisor e ignora arquivos de tasks concluídas sem commit', (t) => {
  const task1 = TASK_BAIXO;
  const task2 = TASK_BAIXO
    .replace('T-012', 'T-013')
    .replace('src/cfop.mjs', 'src/outro.mjs')
    .replace('tests/cfop.test.mjs (novo, teste)', 'tests/outro.test.mjs (novo, teste)');
  const taskConcluida = TASK_BAIXO
    .replace('T-012', 'T-011')
    .replace('- [ ] Concluída', '- [x] Concluída')
    .replace('src/cfop.mjs', 'src/antigo.mjs')
    .replace('tests/cfop.test.mjs (novo, teste)', 'tests/antigo.test.mjs (novo, teste)');

  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskConcluida}\n${task1}\n${task2}`,
      'src/antigo.mjs': 'export const old = 1;\n',
      'src/cfop.mjs': 'export const a = 1;\n',
      'src/outro.mjs': 'export const b = 1;\n',
      'tests/antigo.test.mjs': 'export const t0 = 1;\n',
      'tests/cfop.test.mjs': 'export const t1 = 1;\n',
      'tests/outro.test.mjs': 'export const t2 = 1;\n',
    },
  });

  // Arquivo de task já concluída (T-011) ainda sujo sem commit + edições do lote T-012/T-013.
  fs.writeFileSync(path.join(p.raiz, 'src/antigo.mjs'), 'export const old = 999;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const b = 2;\n');

  const prep = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012, T-013\nRevise o lote.', ia: 'antigravity', cli: 'kit' });
  assert.equal(prep.negar, undefined);
  // CHECAGEM AUTOMÁTICA não acusa src/outro.mjs nem src/antigo.mjs como bloqueante fora de ARQ!
  assert.doesNotMatch(prep.prompt, /BLOQUEANTES \(sem LLM\)/);
  assert.match(prep.prompt, /outra\(s\) task\(s\) sem commit.*src\/antigo\.mjs/);

  // Com teto padrão desligado (0), o revisor não toma bloqueio duro por número de leituras; quando configurado (6), escala para 9 em lote de 2 tasks.
  assert.ok(vincular(p.cfg, 'rev-sem-teto', 'revisor', prep.prompt));
  for (let i = 0; i < 12; i++) {
    assert.equal(conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'rev-sem-teto', agente: 'revisor', acao: 'ler', caminho: 'src/cfop.mjs', dir: p.raiz, cli: 'kit' }), null);
  }
  const cfgComTeto = { ...p.cfg, limites: { ...p.cfg.limites, maxAcoesRevisor: 6 } };
  const prepTeto = preparar({ cfg: cfgComTeto, agente: 'revisor', prompt: 'TASK: T-012, T-013\nRevise o lote.', ia: 'antigravity', cli: 'kit' });
  assert.ok(vincular(cfgComTeto, 'rev-escala', 'revisor', prepTeto.prompt));
  for (let i = 0; i < 9; i++) {
    assert.equal(conferir({ cfg: cfgComTeto, ia: 'antigravity', agenteId: 'rev-escala', agente: 'revisor', acao: 'ler', caminho: 'src/cfop.mjs', dir: p.raiz, cli: 'kit' }), null);
  }
  const bloq10 = conferir({ cfg: cfgComTeto, ia: 'antigravity', agenteId: 'rev-escala', agente: 'revisor', acao: 'ler', caminho: 'src/cfop.mjs', dir: p.raiz, cli: 'kit' });
  assert.match(bloq10, /teto de 9 leituras\/buscas do revisor atingido/);
});

test('T-011: checarDiff em Delphi ignora método private/protected/implementation e detecta alteração de assinatura public', (t) => {
  const unitAntes = [
    'unit Relatorio.Builder;',
    'interface',
    'type',
    '  TRelatorioBuilder = class',
    '  private',
    '    procedure HelperPrivado(A: Integer);',
    '  protected',
    '    function AuxiliarProtegido: Boolean;',
    '  public',
    '    procedure Gerar(const Titulo: string);',
    '  end;',
    'implementation',
    'procedure TRelatorioBuilder.HelperPrivado(A: Integer);',
    'begin',
    'end;',
    'function TRelatorioBuilder.AuxiliarProtegido: Boolean;',
    'begin',
    '  Result := True;',
    'end;',
    'procedure TRelatorioBuilder.Gerar(const Titulo: string);',
    'begin',
    'end;',
    'end.',
    '',
  ].join('\r\n');

  const taskDelphi = TASK_BAIXO
    .replace('src/cfop.mjs', 'src/Relatorio.Builder.pas')
    .replace('tests/cfop.test.mjs (novo, teste)', 'tests/cfop.test.mjs');

  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskDelphi}`,
      'src/Relatorio.Builder.pas': unitAntes,
      'tests/cfop.test.mjs': 'export const ok = 1;\n',
    },
  });

  // 1) Alterar assinatura private + implementation NÃO deve disparar ASSINATURAS ALTERADAS.
  const unitPrivado = unitAntes
    .replace('procedure HelperPrivado(A: Integer);', 'procedure HelperPrivado(A, B: Integer);')
    .replace('procedure TRelatorioBuilder.HelperPrivado(A: Integer);', 'procedure TRelatorioBuilder.HelperPrivado(A, B: Integer);');
  fs.writeFileSync(path.join(p.raiz, 'src/Relatorio.Builder.pas'), unitPrivado);
  const rPriv = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rPriv.ok, true);
  assert.deepEqual(rPriv.assinaturasAlteradas, []);
  assert.equal(rPriv.precisaRevisorLlm, false);

  // 2) Alterar assinatura public na seção interface DEVE disparar ASSINATURAS ALTERADAS.
  const unitPublico = unitPrivado
    .replace('procedure Gerar(const Titulo: string);', 'procedure Gerar(const Titulo: string; Logo: Boolean);')
    .replace('procedure TRelatorioBuilder.Gerar(const Titulo: string);', 'procedure TRelatorioBuilder.Gerar(const Titulo: string; Logo: Boolean);');
  fs.writeFileSync(path.join(p.raiz, 'src/Relatorio.Builder.pas'), unitPublico);
  const rPub = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rPub.ok, true);
  assert.deepEqual(rPub.assinaturasAlteradas, ['Gerar']);
  assert.equal(rPub.precisaRevisorLlm, true);
});

test('T-012: pacote do leitor instrui cli ler para Windows-1252 e pacote Delphi do programador cita cli formato', (t) => {
  const p = usar(t, {
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'SgMat.dproj': '<Project/>\n',
      'src/cfop.mjs': 'export const a = 1;\n',
    },
  });
  const task = acharTask(p.cfg, 'T-012');

  const pktLeitor = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'leitor', cli: 'kit' });
  assert.match(pktLeitor, /WINDOWS-1252 \/ BINÁRIO/);
  assert.match(pktLeitor, /kit ler <arquivo> <início>-<fim>/);

  const pktProg = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, cli: 'kit' });
  assert.match(pktProg, /kit formato <arquivo>/);
});

test('T-013: checarDiff ignora arquivo pré-existente fora de ARQ quando estado.sujo rastreia edições da task', (t) => {
  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'src/cfop.mjs': 'export function validarCfop(c) {\n  return c;\n}\n',
      'src/preexistente.mjs': 'export const velho = 1;\n',
      'src/antiga-sessao.mjs': 'export const antes = 1;\n',
      'tests/cfop.test.mjs': 'export const ok = 1;\n',
    },
  });

  // Arquivo já sujo antes da task (sem registro no sujo) + arquivo editado em sessão anterior (timestamp antigo no sujo).
  fs.writeFileSync(path.join(p.raiz, 'src/preexistente.mjs'), 'export const velho = 2;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/antiga-sessao.mjs'), 'export const antes = 2;\n');
  const agora = Date.now();
  atualizar(p.raiz, (e) => {
    e.sujo[path.join(p.raiz, 'src/antiga-sessao.mjs').replace(/\\/g, '/')] = agora - 60000;
    e.agentes['prog-1'] = { id: 'p1', agente: 'programador', task: 'T-012', escreve: true, inicio: agora - 10000 };
  });

  // Task T-012 edita apenas src/cfop.mjs (em ARQ) e registra no sujo.
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(c) {\n  return c || "";\n}\n');
  registrarEdicao(p.cfg, path.join(p.raiz, 'src/cfop.mjs'), 'prog-1');

  const r = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(r.ok, true, r.texto);
  assert.deepEqual(r.arquivosForaArq, []);
  assert.ok(r.arquivosPreExistentes.includes('src/preexistente.mjs'));
  assert.ok(r.arquivosPreExistentes.includes('src/antiga-sessao.mjs'));
  assert.match(r.texto, /pré-existente\(s\) não alterado\(s\) nesta task/);

  // Se a própria task editar um arquivo fora de ARQ depois do início, continua sendo bloqueante!
  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const invasor = 1;\n');
  registrarEdicao(p.cfg, path.join(p.raiz, 'src/outro.mjs'), 'prog-1');
  const rInvasor = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(rInvasor.ok, false);
  assert.ok(rInvasor.arquivosForaArq.includes('src/outro.mjs'));
});

test('T-014: saída truncada do harness (.system_generated/steps/*/output.txt) e shell somente-leitura (git diff, Select-String | Select-Object) passam sem bloqueio', (t) => {
  const longo = Array.from({ length: 900 }, (_, i) => `linha ${i + 1}`).join('\n');
  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'src/cfop.mjs': `${longo}\n`,
      'src/outro.mjs': 'export const a = 1;\n',
    },
  });
  const harnessDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-harness-'));
  const stepDir = path.join(harnessDir, '.system_generated', 'steps', '4');
  fs.mkdirSync(stepDir, { recursive: true });
  const outFile = path.join(stepDir, 'output.txt');
  fs.writeFileSync(outFile, longo);
  t.after(() => fs.rmSync(harnessDir, { recursive: true, force: true, maxRetries: 3 }));

  const task = acharTask(p.cfg, 'T-012');
  const d = (agente, acao, extra) => decidir({ cfg: p.cfg, ia: 'antigravity', agente, task, acao, dir: p.raiz, cli: 'kit', ...extra });

  // 1) output.txt do próprio harness (passado via saida pelo hook) passa inteiro mesmo acima de 800 linhas; sem saida (outra conversa) continua bloqueado.
  assert.equal(d('revisor', 'ler', { caminho: outFile, saida: outFile }), null);
  assert.equal(d('programador', 'ler', { caminho: outFile, saida: outFile, linhasLidas: 99999 }), null);
  assert.match(d('revisor', 'ler', { caminho: outFile }), /fora de/);

  // 2) Shell somente-leitura (git diff, git show, git log, Select-String com Select-Object -ExpandProperty) liberado para revisor/programador/testador.
  for (const agente of ['revisor', 'programador', 'testador']) {
    assert.equal(d(agente, 'shell', { comando: 'git diff src/cfop.mjs src/outro.mjs' }), null, agente);
    assert.equal(d(agente, 'shell', { comando: 'Select-String -Path "src/cfop.mjs" -Pattern "linha 1" | Select-Object -ExpandProperty Line' }), null, agente);
    assert.equal(d(agente, 'shell', { comando: 'kit formato src/cfop.mjs src/outro.mjs' }), null, agente);
  }

  // 3) Comandos com escrita/injeção/segredo/config git -c continuam bloqueados!
  for (const ruim of [
    'git -c core.hooksPath=/dev/null diff src/cfop.mjs',
    'git diff src/cfop.mjs > out.txt',
    'Select-String -Path "src/cfop.mjs" -Pattern "x" | ForEach-Object { $_.Line }',
    'git diff .env',
    'git diff src/cfop.mjs; rm -rf .',
  ]) assert.ok(d('revisor', 'shell', { comando: ruim }), ruim);
});

test('T-015: checarDiff ignora markdown deletado na análise de assinaturas, reconhece plano arquivado, suporta --ignorar e conta docs de ARQ no cabeçalho', (t) => {
  const planoArquivado = TASK_BAIXO
    .replace('T-012', 'T-010')
    .replace('- [ ] Concluída', '- [x] Concluída')
    .replace('src/cfop.mjs', 'src/arquivado.mjs')
    .replace('tests/cfop.test.mjs (novo, teste)', 'tests/arquivado.test.mjs');

  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${TASK_BAIXO}`,
      'docs/planos/velho.md': '# Plano velho\n\n```delphi\nprocedure AssinaturaFalsaNoMarkdown(A: Integer);\n```\n',
      'docs/arquivo/2026-12-velho.md': `# Arquivado\n\n${planoArquivado}`,
      'src/cfop.mjs': 'export function validarCfop(c) {\n  return c;\n}\n',
      'src/arquivado.mjs': 'export const old = 1;\n',
      'src/manual.mjs': 'export const m = 1;\n',
      'tests/cfop.test.mjs': 'export const ok = 1;\n',
    },
  });

  // 1) Deleta docs/planos/velho.md (gera +++ /dev/null com "procedure AssinaturaFalsaNoMarkdown") + altera src/cfop.mjs + arquivo de plano arquivado.
  fs.rmSync(path.join(p.raiz, 'docs/planos/velho.md'));
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(c) {\n  return c || "";\n}\n');
  fs.writeFileSync(path.join(p.raiz, 'src/arquivado.mjs'), 'export const old = 2;\n');

  const r1 = checarDiff(p.cfg, { taskId: 'T-012' });
  assert.equal(r1.ok, true, r1.texto);
  assert.deepEqual(r1.assinaturasAlteradas, []);
  assert.deepEqual(r1.arquivosForaArq, []);
  assert.ok(r1.arquivosOutrasTasks.includes('src/arquivado.mjs'));

  // 2) Arquivo pré-existente fora de qualquer task bloqueia por padrão, mas passa com --ignorar, cfg.ignorarNoDiff ou IGNORAR: no revisor.
  fs.writeFileSync(path.join(p.raiz, 'src/manual.mjs'), 'export const m = 2;\n');
  assert.equal(checarDiff(p.cfg, { taskId: 'T-012' }).ok, false);

  const cliIgn = spawnSync(process.execPath, [CLI, 'checar-diff', 'T-012', '--ignorar', 'src/manual.mjs'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(cliIgn.status, 0, cliIgn.stdout + cliIgn.stderr);
  assert.match(cliIgn.stdout, /MODO: APROVADO SEM LLM/);

  const cfgIgn = { ...p.cfg, ignorarNoDiff: ['src/manual.mjs'] };
  assert.equal(checarDiff(cfgIgn, { taskId: 'T-012' }).ok, true);

  const prepRev = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nIGNORAR: src/manual.mjs\nRevise.', ia: 'antigravity', cli: 'kit' });
  assert.match(prepRev.negar, /T-012 já aprovada\(s\) pelo checar-diff sem LLM/);
  const semIgnorar = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nRevise.', ia: 'antigravity', cli: 'kit' });
  assert.match(semIgnorar.negar, /revisão prévia reprovou[\s\S]*src\/manual\.mjs/);

  // 3) Task que altera apenas documento listado em ARQ conta 1 arquivo(s) no cabeçalho (nunca 0 arquivo(s)).
  const taskDoc = [
    '### T-099: Atualizar tarefas',
    '- [ ] Concluída',
    '- TIPO: docs · DEP: nenhuma · RISCO: baixo',
    '- OBJ: atualizar docs/TASKS.md',
    '- ARQ: docs/TASKS.md',
    '- FAZER: marcar item',
    '- TESTES: nenhum',
    '- PRONTO: `manual: conferido`',
  ].join('\n');
  const pDoc = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskDoc}`,
      'docs/TASKS.md': '# Tasks\n- [ ] item\n',
    },
  });
  fs.writeFileSync(path.join(pDoc.raiz, 'docs/TASKS.md'), '# Tasks\n- [x] item\n');
  const rDoc = checarDiff(pDoc.cfg, { taskId: 'T-099' });
  assert.equal(rDoc.ok, true, rDoc.texto);
  assert.match(rDoc.texto, /DIFF \(T-099\): 1 arquivo\(s\) · \+1 \/ -1 linhas/);
});

test('T-016: pacote prioriza faixas explícitas de LER antes de arquivo inteiro grande, lida com casing no Windows e tolera +1 linha inclusiva no ler', (t) => {
  const specGrande = Array.from({ length: 180 }, (_, i) => `Regra ${i + 1}: ${'x'.repeat(55)}`).join('\n');
  const codigoGrande = Array.from({ length: 900 }, (_, i) => `// linha ${i + 1}`).join('\n');
  const taskLer = TASK_BAIXO
    .replace('src/cte.mjs', 'docs/SPEC.md · src/grande.mjs:50-60')
    .replace('src/cfop.mjs', 'docs/planos/nota.md');
  const p = usar(t, {
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskLer}`,
      'docs/SPEC.md': `${specGrande}\n`,
      'src/grande.mjs': `${codigoGrande}\n`,
      'Docs/planos/nota.md': 'linha original\n',
    },
  });

  // 1) Faixa explícita (src/grande.mjs:50-60) entra antes de docs/SPEC.md mesmo listada depois em LER.
  const task = acharTask(p.cfg, 'T-012');
  const pkt = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, cli: 'kit' });
  assert.match(pkt, /## src\/grande\.mjs:50-60[\s\S]*\/\/ linha 55/);

  // 2) No Windows, diff de Docs/planos/nota.md funciona mesmo quando ARQ usa docs/planos/nota.md em minúsculo.
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(p.raiz, 'Docs/planos/nota.md'), 'linha alterada\n');
    const pktDiff = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, cli: 'kit' });
    assert.match(pktDiff, /# DIFF[\s\S]*\+linha alterada/);
  }

  // 3) Leitura por faixa aceita off-by-one inclusivo (1-801 com limite 800) e bloqueia 1-802 com dica do cli ler.
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'shell', comando: 'kit ler src/grande.mjs 1-801', dir: p.raiz, cli: 'kit' }), null);
  const err802 = decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'shell', comando: 'kit ler src/grande.mjs 1-802', dir: p.raiz, cli: 'kit' });
  assert.match(err802, /kit ler src\/grande\.mjs 1-800/);
  assert.doesNotMatch(err802, /StartLine e EndLine/);
});
