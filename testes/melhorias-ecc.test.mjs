import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { analisarMetricas, formatarAnalise } from '../nucleo/analisar.mjs';
import { decidir } from '../nucleo/escopo.mjs';
import { depoisDeEditar, formatarPendentes, verificarPressaoContexto } from '../nucleo/eventos.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { perigo } from '../nucleo/seguranca.mjs';
import { acharTask } from '../nucleo/tarefas.mjs';
import { projeto } from './apoio.mjs';

const TASK_BASE = `### T-012: Validar CFOP
- [ ] Concluída
- TIPO: api
- OBJ: validar CFOP
- ARQ: src/cfop.mjs · eslint.config.mjs
- LER: src/grande.mjs:1-60
- FAZER: 1) validar
- TESTES: caso valido e invalido
- PRONTO: \`npm test\` verde
`;

const linhas = (n) => Array.from({ length: n }, (_, i) => `export const l${i + 1} = ${i + 1};`).join('\n');

test('escopo [4d81c5]: Select-String aceita -CaseSensitive:$false/$true em busca livre e escopada, mas bloqueia variável arbitrária', (t) => {
  const p = projeto({
    arquivos: {
      'docs/planos/cfop.md': TASK_BASE,
      'src/cfop.mjs': 'export const x = 1;\n',
      'src/grande.mjs': 'select * from empresa\n',
    },
  });
  t.after(p.fim);
  const task = acharTask(p.cfg, 'T-012');

  // Revisor (busca livre) com Set-Location + -CaseSensitive:$false
  const okRev = decidir({
    cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', dir: p.raiz,
    comando: `Set-Location "${p.raiz}"; Select-String -Path "src/grande.mjs" -Pattern "select \\* from empresa" -CaseSensitive:$false`,
  });
  assert.equal(okRev, null);

  // Programador (busca escopada) em arquivo do escopo com -CaseSensitive:$true
  const okProg = decidir({
    cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'shell', dir: p.raiz,
    comando: 'Select-String -Path "src/cfop.mjs" -Pattern "export" -CaseSensitive:$true',
  });
  assert.equal(okProg, null);

  // Variável PowerShell arbitrária continua barrada em ambos
  assert.ok(decidir({
    cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', dir: p.raiz,
    comando: 'Select-String -Path "src/grande.mjs" -Pattern "x" -CaseSensitive:$env:FLAG',
  }));
  assert.ok(decidir({
    cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'shell', dir: p.raiz,
    comando: 'rg -n "x" $HOME',
  }));
});

test('escopo [630edc/21e238]: subagentes de código leem faixas adicionais e outros arquivos do projeto, mantendo limite por leitura, teto e bloqueio de escrita fora de ARQ', (t) => {
  const p = projeto({
    config: { limites: { linhasPorLeitura: 200 } },
    arquivos: {
      'docs/planos/cfop.md': TASK_BASE,
      'src/grande.mjs': linhas(500),
      'src/outro.mjs': linhas(50),
    },
  });
  t.after(p.fim);
  const task = acharTask(p.cfg, 'T-012');

  // Revisor e programador leem faixas adicionais e outros arquivos do projeto dentro de linhasPorLeitura
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini: 150, qtd: 100 } }), null);
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'ler', caminho: 'src/outro.mjs' }), null);
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'ler', caminho: 'src/grande.mjs', faixa: { ini: 150, qtd: 50 } }), null);
  assert.equal(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'ler', caminho: 'src/outro.mjs' }), null);
  // Ler arquivo grande inteiro (> linhasPorLeitura) continua barrado
  assert.match(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task, acao: 'ler', caminho: 'src/grande.mjs' }), /Leia por faixa/);
  // Escrita fora de ARQ continua estritamente barrada
  assert.match(decidir({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, acao: 'editar', caminho: 'src/outro.mjs' }), /fora de ARQ/);
});

test('pacote [6306a0]: informa busca livre por shell e escrita restrita a ARQ para o programador', (t) => {
  const p = projeto({ arquivos: { 'docs/planos/cfop.md': TASK_BASE } });
  t.after(p.fim);
  const task = acharTask(p.cfg, 'T-012');
  const pkt = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task, cli: 'kit' });
  assert.match(pkt, /Select-String\/rg\/grep\/git diff; escrita continua restrita a ARQ/);
});

test('seguranca: bloqueia git --no-verify, git commit -n e git -c core.hooksPath', () => {
  assert.match(perigo('git commit -m "fix" --no-verify'), /--no-verify/);
  assert.match(perigo('git push origin main --no-verify'), /--no-verify/);
  assert.match(perigo('git commit -n -m "fix"'), /commit -n/);
  assert.match(perigo('git commit -an -m "fix"'), /commit -n/);
  assert.match(perigo('git -c core.hooksPath=/dev/null commit -m "fix"'), /core\.hooksPath/);

  // Comandos legítimos continuam passando
  assert.equal(perigo('git commit -m "explica --no-verify no texto"'), null);
  assert.equal(perigo('git commit --amend --no-edit'), null);
  assert.equal(perigo('git push -n origin main'), null);
});

test('escopo (config-protection): protege configs de lint/format existentes em tasks comuns e libera em TIPO: config/infra ou criação nova', (t) => {
  const p = projeto({
    arquivos: {
      'docs/planos/cfop.md': TASK_BASE,
      'eslint.config.mjs': 'export default [];\n',
    },
  });
  t.after(p.fim);
  const taskApi = acharTask(p.cfg, 'T-012');

  // Mesmo listado em ARQ, arquivo existente de lint é protegido em TIPO: api
  assert.match(
    decidir({ cfg: p.cfg, agente: 'programador', task: taskApi, acao: 'editar', caminho: 'eslint.config.mjs' }),
    /configuração de lint\/formatador protegido/,
  );

  // Em task TIPO: config, edição é permitida
  const pCfg = projeto({
    arquivos: {
      'docs/planos/cfop.md': TASK_BASE.replace('TIPO: api', 'TIPO: config'),
      'eslint.config.mjs': 'export default [];\n',
    },
  });
  t.after(pCfg.fim);
  const taskCfg = acharTask(pCfg.cfg, 'T-012');
  assert.equal(decidir({ cfg: pCfg.cfg, agente: 'programador', task: taskCfg, acao: 'editar', caminho: 'eslint.config.mjs' }), null);

  // Criação inicial (arquivo ainda não existe) em ARQ também é permitida
  const pNovo = projeto({
    arquivos: { 'docs/planos/cfop.md': TASK_BASE },
  });
  t.after(pNovo.fim);
  const taskNovo = acharTask(pNovo.cfg, 'T-012');
  assert.equal(decidir({ cfg: pNovo.cfg, agente: 'programador', task: taskNovo, acao: 'criar', caminho: 'eslint.config.mjs' }), null);
});

test('eventos: formatação em lote acumula edições e roda uma única vez no formatarPendentes', (t) => {
  const log = path.join(os.tmpdir(), `kit-fmt-${Date.now()}-${Math.random().toString(36).slice(2)}.log`);
  t.after(() => fs.rmSync(log, { force: true }));
  const p = projeto({
    config: { comandos: { test: 'npm test', format: 'node fmt.mjs' } },
    arquivos: {
      'fmt.mjs': `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join('|') + '\\n');\n`,
      'src/a.mjs': 'const a=1\n',
      'src/b.mjs': 'const b=2\n',
    },
  });
  t.after(p.fim);

  // Duas edições em a.mjs e uma em b.mjs -> nada executado ainda
  assert.equal(depoisDeEditar(path.join(p.raiz, 'src/a.mjs'), 'sess-1'), null);
  assert.equal(depoisDeEditar(path.join(p.raiz, 'src/a.mjs'), 'sess-1'), null);
  assert.equal(depoisDeEditar(path.join(p.raiz, 'src/b.mjs'), 'sess-1'), null);
  assert.equal(fs.existsSync(log), false);

  // No Stop, roda uma única chamada com os 2 arquivos únicos
  assert.equal(formatarPendentes(p.cfg, 'sess-1'), null);
  const linhasLog = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(linhasLog.length, 1);
  assert.match(linhasLog[0], /src\/a\.mjs/);
  assert.match(linhasLog[0], /src\/b\.mjs/);

  // Segunda chamada sem novas edições é no-op
  assert.equal(formatarPendentes(p.cfg, 'sess-1'), null);
  assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
});

test('eventos + adaptadores: monitor de pressão de contexto sugere /compact por degrau e re-arma após compactar', (t) => {
  const p = projeto({ config: { limites: { alertaContexto: 100000, intervaloAlertaContexto: 40000 } } });
  t.after(p.fim);

  // Abaixo do limiar: silêncio
  assert.equal(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 80000 }), null);
  // Cruzou 100k: avisa 1x
  assert.match(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 105000 }), /\/compact/);
  // Pouco crescimento (+15k < 40k): não repete
  assert.equal(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 120000 }), null);
  // Novo degrau (+40k): avisa novamente
  assert.match(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 150000 }), /150k tokens/);
  // Após /compact (cai abaixo de 100k): re-arma e volta a avisar ao subir de novo
  assert.equal(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 30000 }), null);
  assert.match(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 102000 }), /102k tokens/);

  // Integração via PostToolUse do Antigravity e do Claude no orquestrador
  const trAgy = path.join(p.raiz, 'agy.jsonl');
  fs.writeFileSync(trAgy, `${JSON.stringify({ source: 'MODEL', input_tokens: 40000, cache_read_tokens: 75000 })}\n`);
  const resAgy = tratarAgy({ hookEventName: 'PostToolUse', cwd: p.raiz, conversationId: 'orq-agy', transcriptPath: trAgy, toolCall: { name: 'read_file', args: { Path: 'src/a.mjs' } } });
  assert.equal(resAgy?.injectSteps, undefined);
  assert.match(resAgy?.overwriteResult || '', /\/compact/);

  const trCl = path.join(p.raiz, 'cl.jsonl');
  fs.writeFileSync(trCl, `${JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 20000, cache_read_input_tokens: 90000 } } })}\n`);
  const resCl = tratarClaude({ hook_event_name: 'PostToolUse', cwd: p.raiz, session_id: 'orq-cl', transcript_path: trCl, tool_name: 'Read', tool_input: { file_path: 'src/a.mjs' } });
  assert.match(resCl?.hookSpecificOutput?.additionalContext || '', /\/compact/);
});

test('eventos: sem config, o aviso de contexto sai em 100 mil tokens e sugere conversa nova', (t) => {
  const p = projeto();
  t.after(p.fim);
  assert.equal(verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 99000 }), null);
  const aviso = verificarPressaoContexto(p.cfg, { sessao: 's1', tokens: 100000 });
  assert.match(aviso, /100k tokens/);
  assert.match(aviso, /conversa nova/);
  assert.match(aviso, /\/compact/);
});

test('analisar: exibe horário de instalação no fuso local em vez de UTC cru', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-tz-'));
  const antesCasa = process.env.KIT_CASA;
  const antesSem = process.env.KIT_SEM_REGISTRO;
  process.env.KIT_CASA = casa;
  delete process.env.KIT_SEM_REGISTRO;
  t.after(() => {
    if (antesCasa === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antesCasa;
    if (antesSem !== undefined) process.env.KIT_SEM_REGISTRO = antesSem;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });

  const p = projeto();
  t.after(p.fim);
  const instDate = new Date(2026, 11, 29, 14, 53, 0);
  const dirInst = path.join(casa, '.kit-agentes');
  fs.mkdirSync(dirInst, { recursive: true });
  fs.writeFileSync(path.join(dirInst, 'instalado.json'), JSON.stringify({ quando: instDate.toISOString(), ias: ['antigravity'] }));
  const proj = path.basename(p.raiz);
  fs.writeFileSync(path.join(dirInst, 'custo.jsonl'), [
    JSON.stringify({ id: 'a', quando: new Date(instDate.getTime() - 60000).toISOString(), projeto: proj, task: 'T-001', agente: 'revisor', ia: 'antigravity', ms: 1000, veredito: 'APROVADO' }),
    JSON.stringify({ id: 'b', quando: new Date(instDate.getTime() + 60000).toISOString(), projeto: proj, task: 'T-002', agente: 'revisor', ia: 'antigravity', ms: 1000, veredito: 'APROVADO' }),
  ].join('\n'));

  const txt = formatarAnalise(analisarMetricas({ projeto: proj }));
  assert.match(txt, /ANTES vs DEPOIS DA ÚLTIMA INSTALAÇÃO \(2026-12-29 14:53\)/);
});

test('doutor: checa .gitignore para .env e limite de linhas dos docs', (t) => {
  const p = projeto({ arquivos: { '.env': 'SECRET=1\n', 'docs/SPEC.md': 'ok\n' } });
  t.after(p.fim);
  execFileSync('git', ['-C', p.raiz, 'init', '-q'], { windowsHide: true });

  const cli = path.resolve(import.meta.dirname, '..', 'cli.mjs');
  const rodar = () => {
    try {
      return execFileSync(process.execPath, [cli, 'doutor'], { cwd: p.raiz, encoding: 'utf8', env: { ...process.env, KIT_SEM_REGISTRO: '1' }, windowsHide: true });
    } catch (e) {
      return `${e.stdout || ''}${e.stderr || ''}`;
    }
  };

  // Sem .gitignore e com .env presente -> FALHA
  const out1 = rodar();
  assert.match(out1, /FALHA \.env presente no projeto e não ignorado pelo \.gitignore/);
  assert.match(out1, /OK\s+docs dentro do limite de 400 linhas/);

  // Com .gitignore protegendo .env -> OK
  fs.writeFileSync(path.join(p.raiz, '.gitignore'), '.env\n.env.*\n');
  const out2 = rodar();
  assert.match(out2, /OK\s+\.gitignore protege \.env/);
});
