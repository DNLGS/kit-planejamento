import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projeto, TASK } from './apoio.mjs';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { inspecionarFormato, normalizarDelphi } from '../nucleo/ansi.mjs';
import { travaDoBuild } from '../nucleo/build.mjs';
import { temGit, temSvn } from '../nucleo/caminhos.mjs';
import { conferir, encerrar, preparar, vincular } from '../nucleo/despacho.mjs';
import { decidir } from '../nucleo/escopo.mjs';
import { travar } from '../nucleo/estado.mjs';
import { depoisDeEditar } from '../nucleo/eventos.mjs';
import { criarGitLocal } from '../nucleo/git-local.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { acharTask } from '../nucleo/tarefas.mjs';
import { travaDosTestes } from '../nucleo/testes.mjs';
import { concluir } from '../nucleo/andamento.mjs';
import { atualizar } from '../nucleo/estado.mjs';

const CLI = path.resolve('cli.mjs');

function lerJsonl(f) {
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

test('antigravity Stop: não cobra nem encerra subagente enquanto build/suíte roda em segundo plano', (t) => {
  const p = projeto({ config: { comandos: { test: 'node -e 0', build: 'node -e 0' } } });
  t.after(p.fim);
  const base = { cwd: p.raiz, workspacePaths: [p.raiz] };
  const cli = 'node C:/kit/cli.mjs';
  const prep = preparar({ cfg: p.cfg, agente: 'construtor', prompt: 'TASK: T-012\nCompile.', ia: 'ollama', cli, sessao: 'main' });
  vincular(p.cfg, 'sub-c1', 'construtor', prep.prompt);
  atualizar(p.raiz, (e) => { e.agentes['sub-c1'].ia = 'antigravity'; });

  // 1) fullyIdle: false ou continuationActive: true → allow sem cobrar vigia.
  assert.deepEqual(tratarAgy({ ...base, conversationId: 'sub-c1', hookEventName: 'Stop', fullyIdle: false }), { decision: 'allow' });
  assert.deepEqual(tratarAgy({ ...base, conversationId: 'sub-c1', hookEventName: 'Stop', continuationActive: true }), { decision: 'allow' });

  // 2) Mesmo com fullyIdle omitido, se build.lock está ativo (compilação em background), não dispara vigia.
  const travaB = travaDoBuild(p.raiz);
  fs.mkdirSync(path.dirname(travaB), { recursive: true });
  const soltarB = travar(travaB);
  t.after(() => soltarB?.());
  assert.deepEqual(tratarAgy({ ...base, conversationId: 'sub-c1', hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }), { decision: 'allow' });
  // Vigia também impede rodar compilar de novo enquanto build.lock está ativo.
  const bloqB = conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'sub-c1', agente: 'construtor', acao: 'shell', comando: `${cli} compilar`, dir: p.raiz, cli });
  assert.match(bloqB, /já está rodando agora em segundo plano/);
  soltarB();

  // 3) Mesmo para verificador com testes.lock ativo.
  const prepV = preparar({ cfg: p.cfg, agente: 'verificador', prompt: 'TASK: T-012\nVerifique.', ia: 'ollama', cli, sessao: 'main' });
  vincular(p.cfg, 'sub-v1', 'verificador', prepV.prompt);
  atualizar(p.raiz, (e) => { e.agentes['sub-v1'].ia = 'antigravity'; });
  const travaT = travaDosTestes(p.raiz);
  fs.mkdirSync(path.dirname(travaT), { recursive: true });
  const soltarT = travar(travaT);
  t.after(() => soltarT?.());
  assert.deepEqual(tratarAgy({ ...base, conversationId: 'sub-v1', hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }), { decision: 'allow' });
  const bloqT = conferir({ cfg: p.cfg, ia: 'antigravity', agenteId: 'sub-v1', agente: 'verificador', acao: 'shell', comando: `${cli} testar`, dir: p.raiz, cli });
  assert.match(bloqT, /já está rodando agora em segundo plano/);
  soltarT();
});

test('encerrar: send_message seguido de Stop não duplica fim, custo, ANOTAR nem sugestão', (t) => {
  const p = projeto();
  t.after(p.fim);
  const prep = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nRevise.', ia: 'antigravity', cli: 'kit', sessao: 'main' });
  vincular(p.cfg, 'sub-r1', 'revisor', prep.prompt);
  const msg = 'Conferido.\nANOTAR: padrao: sempre validar UF\nANOTAR: kit: ajustar busca\nVEREDITO: APROVADO';

  // PostToolUse(send_message)
  encerrar(p.cfg, 'sub-r1', msg);
  // Stop logo em seguida (com o mesmo texto ou resumo)
  encerrar(p.cfg, 'sub-r1', `${msg}\nRevisão enviada.`, { cobrar: true });

  const casa = process.env.KIT_CASA;
  const custos = lerJsonl(path.join(casa, '.kit-agentes', 'custo.jsonl')).filter((x) => x.projeto === path.basename(p.raiz));
  const fins = lerJsonl(path.join(casa, '.kit-agentes', 'atividade.jsonl')).filter((x) => x.projeto === path.basename(p.raiz) && x.tipo === 'fim');
  const fila = lerJsonl(path.join(p.raiz, '.kit', 'fila', 'aprendizados.jsonl'));
  const mel = lerJsonl(path.join(casa, '.kit-agentes', 'melhorias.jsonl')).filter((x) => x.projeto === path.basename(p.raiz) && x.tipo === 'sugestao');

  assert.equal(custos.length, 1);
  assert.equal(fins.length, 1);
  assert.equal(fila.length, 1);
  assert.equal(mel.length, 1);
});

test('projeto sem git: revisor recebe # DIFF via snapshot, usa comando de busca real e concluir limpa .kit/base', (t) => {
  const p = projeto({
    config: { comandos: { test: 'node -e 0', build: '' } },
    arquivos: {
      'src/cfop.mjs': 'export function validarCfop() {\n  return "antigo";\n}\n',
      'docs/planos/cfop.md': TASK.replace('src/cfop.mjs (novo)', 'src/cfop.mjs'),
    },
  });
  t.after(p.fim);

  // 1) preparar programador em projeto sem git cria snapshot em .kit/base/T-012.
  const prepProg = preparar({ cfg: p.cfg, agente: 'programador', prompt: 'TASK: T-012\nImplemente.', ia: 'antigravity', cli: 'kit' });
  assert.ok(prepProg.prompt);
  assert.equal(fs.existsSync(path.join(p.raiz, '.kit', 'base', 'T-012', 'src', 'cfop.mjs')), true);
  assert.equal(fs.existsSync(path.join(p.raiz, '.kit', 'base', 'T-012', 'tests', 'cfop.test.mjs.ausente')), true);

  // 2) Edita o existente e cria o novo (em Windows-1252).
  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop() {\n  return "novo";\n}\n');
  fs.mkdirSync(path.join(p.raiz, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), Buffer.from('// Emiss\xe3o testada\n', 'latin1'));

  // 3) Revisor recebe # DIFF real (unificado + novo) e no Windows não recebe "busca: git grep".
  const pacRev = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'revisor', task: acharTask(p.cfg, 'T-012'), cli: 'kit' });
  assert.match(pacRev, /# DIFF \(completo; não releia inteiros/);
  assert.match(pacRev, /-  return "antigo";\n\+  return "novo";/);
  assert.match(pacRev, /--- novo: tests\/cfop\.test\.mjs\n\/\/ Emissão testada/);
  assert.match(pacRev, /projeto sem git/);
  if (process.platform === 'win32') {
    assert.match(pacRev, /busca: Select-String/);
    assert.doesNotMatch(pacRev, /busca: git grep/);
  }

  // 4) concluir remove .kit/base/T-012.
  atualizar(p.raiz, (e) => {
    e.testes = { status: 'PASSOU', inicio: Date.now() + 1, raiz: p.raiz };
    e.vereditos['T-012'] = { revisor: { veredito: 'APROVADO', quando: Date.now() } };
  });
  concluir(p.cfg, 'T-012');
  assert.equal(fs.existsSync(path.join(p.raiz, '.kit', 'base', 'T-012')), false);
});

test('leituraLivre absoluta libera busca e leitura somente leitura de biblioteca externa', (t) => {
  const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-ext-lib-'));
  const extFile = path.join(extDir, 'RLReport.pas');
  fs.writeFileSync(extFile, 'unit RLReport;\nproperty DrawKind;\n');
  t.after(() => fs.rmSync(extDir, { recursive: true, force: true }));

  const p = projeto({ config: { leituraLivre: [`${extDir.replaceAll('\\', '/')}/**`] } });
  t.after(p.fim);
  const task = acharTask(p.cfg, 'T-012');

  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: `Select-String -Path "${extFile}" -Pattern "DrawKind"`, dir: p.raiz }), null);
  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'ler', caminho: extFile, dir: p.raiz }), null);
  assert.ok(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'Select-String -Path "C:/Windows/win.ini" -Pattern "foo"', dir: p.raiz }));
});

test('delphi: depoisDeEditar normaliza CRLF e Windows-1252 automaticamente, preserva BOM e cli formato funciona', (t) => {
  const p = projeto({ arquivos: { 'App.dproj': '<Project/>', 'src/uNovo.pas': '' } });
  t.after(p.fim);

  // 1) Novo arquivo .pas salvo em UTF-8 + LF vira Windows-1252 + CRLF automaticamente.
  const pas = path.join(p.raiz, 'src/uNovo.pas');
  fs.writeFileSync(pas, "unit uNovo;\n// Emissão ação\nend.\n", 'utf8');
  assert.equal(depoisDeEditar(pas, 's1'), null);
  const meta1 = inspecionarFormato(pas);
  assert.equal(meta1.codificacao, 'Windows-1252');
  assert.equal(meta1.eol, 'CRLF');
  assert.equal(meta1.bom, false);

  // 2) Arquivo com UTF-8 BOM mantém BOM e normaliza para CRLF.
  const pasBom = path.join(p.raiz, 'src/uBom.pas');
  fs.writeFileSync(pasBom, '\uFEFFunit uBom;\n// Ação\nend.\n', 'utf8');
  assert.equal(depoisDeEditar(pasBom, 's1'), null);
  const metaBom = inspecionarFormato(pasBom);
  assert.equal(metaBom.codificacao, 'UTF-8-BOM');
  assert.equal(metaBom.eol, 'CRLF');
  assert.equal(metaBom.bom, true);

  // 3) Caractere fora de Windows-1252 não corrompe: mantém UTF-8 + CRLF e devolve aviso.
  const pasEmoji = path.join(p.raiz, 'src/uSetinha.pas');
  fs.writeFileSync(pasEmoji, 'unit uSetinha;\n// a → b\nend.\n', 'utf8');
  assert.match(depoisDeEditar(pasEmoji, 's1'), /fora de Windows-1252/);
  assert.equal(inspecionarFormato(pasEmoji).eol, 'CRLF');

  // 4) Pacote de programador em projeto Delphi avisa normalização automática e instrui kit ler direto para ANSI.
  const pacProg = montar({ cfg: p.cfg, ia: 'antigravity', agente: 'programador', task: acharTask(p.cfg, 'T-012'), liberados: [{ caminho: 'src/uNovo.pas', faixa: null }], cli: 'kit' });
  assert.match(pacProg, /DELPHI \(CRLF\/Windows-1252\): o kit normaliza automaticamente/);
  assert.match(pacProg, /NÃO tente read_file\/Read antes/);

  // 5) "kit formato <arquivo...>" aceita múltiplos arquivos; segredo e --corrigir em perfil somente-leitura ou fora de ARQ continuam bloqueados.
  const task = acharTask(p.cfg, 'T-012');
  assert.equal(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit formato src/cte.mjs src/outro.mjs', cli: 'kit', dir: p.raiz }), null);
  assert.match(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit formato .env', cli: 'kit', dir: p.raiz }), /segredo/);
  assert.match(decidir({ cfg: p.cfg, agente: 'revisor', task, acao: 'shell', comando: 'kit formato src/cte.mjs --corrigir', cli: 'kit', dir: p.raiz }), /não altera/);
  assert.match(decidir({ cfg: p.cfg, agente: 'programador', task, acao: 'shell', comando: 'kit formato src/outro.mjs --corrigir', cli: 'kit', dir: p.raiz }), /fora de ARQ/);

  // 6) CLI "formato" e "preparar" funcionam via linha de comando.
  const rFmt = spawnSync(process.execPath, [CLI, 'formato', 'src/uNovo.pas'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(rFmt.status, 0, rFmt.stderr);
  assert.match(rFmt.stdout, /Windows-1252 · CRLF/);

  const rPrep = spawnSync(process.execPath, [CLI, 'preparar', 'T-012'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(rPrep.status, 0, rPrep.stderr);
  assert.match(rPrep.stdout, /T-012 .* ok/);
  assert.match(rPrep.stdout, /Ambiente: sem git/);
});

test('svn: criarGitLocal cria git local seguro com .git/info/exclude, sem .gitignore, preservando CRLF e excluindo .svn/segredos/binários', (t) => {
  const p = projeto({
    arquivos: {
      '.svn/entries': '12\n',
      'App.exe': Buffer.from([0x4d, 0x5a, 0x00, 0x01]),
      'src/u.pas': Buffer.from('unit u;\r\n// Emiss\xe3o\r\nend.\r\n', 'latin1'),
    },
  });
  t.after(p.fim);

  assert.equal(temSvn(p.raiz), true);
  assert.equal(temGit(p.raiz), false);

  // 1) Simulação não cria .git.
  const sim = criarGitLocal(p.raiz, { simular: true });
  assert.equal(sim.simular, true);
  assert.equal(temGit(p.raiz), false);

  // 2) Criação real configura core.autocrlf=false, .git/info/exclude, commit base e publicarAoConcluir=false.
  const r = criarGitLocal(p.raiz);
  assert.equal(r.criado, true);
  assert.equal(temGit(p.raiz), true);
  assert.equal(fs.existsSync(path.join(p.raiz, '.gitignore')), false);

  const autocrlf = spawnSync('git', ['-C', p.raiz, 'config', '--get', 'core.autocrlf'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  assert.equal(autocrlf, 'false');

  const rastreados = spawnSync('git', ['-C', p.raiz, 'ls-files'], { encoding: 'utf8', windowsHide: true }).stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(rastreados.includes('src/u.pas'));
  assert.equal(rastreados.some((f) => f.startsWith('.svn/') || f === '.env' || f === 'App.exe'), false);
  // Bytes Windows-1252 + CRLF permanecem intactos.
  assert.deepEqual(fs.readFileSync(path.join(p.raiz, 'src/u.pas')), Buffer.from('unit u;\r\n// Emiss\xe3o\r\nend.\r\n', 'latin1'));
  // publicarAoConcluir vira false para não tentar PR/push em projeto SVN.
  assert.equal(JSON.parse(fs.readFileSync(path.join(p.raiz, '.kit/config.json'), 'utf8')).publicarAoConcluir, false);

  // 3) Idempotente se chamado de novo.
  assert.equal(criarGitLocal(p.raiz).jaExistia, true);
});

test('svn: cli iniciar e cli preparar criam git local automaticamente em cópia SVN', (t) => {
  // 1) cli iniciar em pasta SVN virgem.
  const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-svn-init-'));
  t.after(() => fs.rmSync(dir1, { recursive: true, force: true, maxRetries: 3 }));
  fs.mkdirSync(path.join(dir1, '.svn'), { recursive: true });
  fs.writeFileSync(path.join(dir1, 'README.md'), '# Projeto SVN\n');
  const rInit = spawnSync(process.execPath, [CLI, 'iniciar'], { cwd: dir1, encoding: 'utf8', windowsHide: true });
  assert.equal(rInit.status, 0, rInit.stderr);
  assert.match(rInit.stdout, /git local sobre cópia SVN/);
  assert.equal(temGit(dir1), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir1, '.kit/config.json'), 'utf8')).publicarAoConcluir, false);

  // 2) cli preparar em projeto SVN já iniciado mas ainda sem .git.
  const p = projeto({ arquivos: { '.svn/wc.db': 'sqlite' } });
  t.after(p.fim);
  assert.equal(temGit(p.raiz), false);
  const rPrep = spawnSync(process.execPath, [CLI, 'preparar', 'T-012'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  assert.equal(rPrep.status, 0, rPrep.stderr);
  assert.match(rPrep.stdout, /Git local criado sobre cópia SVN/);
  assert.match(rPrep.stdout, /Ambiente: git local \(sobre SVN\)/);
  assert.equal(temGit(p.raiz), true);
});
