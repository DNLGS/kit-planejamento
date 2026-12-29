import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projeto } from './apoio.mjs';
import {
  comandoDoPrompt,
  iniciarSessaoInterativa,
  modelosEquivalentes,
  montarComandoInterativo,
  resolverModeloCli,
  verificarModeloComando,
} from '../nucleo/sessao.mjs';

const CLI = path.resolve('cli.mjs');
const HOOK_AGY = path.resolve('adaptadores/antigravity/hook.mjs');
const HOOK_CLAUDE = path.resolve('adaptadores/claude/hook.mjs');

const MODELOS_AGY = [
  { id: 'gemini-4-neon-high', nome: 'Gemini Neon (High)' },
  { id: 'gemini-4-neon-xhigh', nome: 'Gemini Neon (XHigh)' },
  { id: 'gemini-4-neon-low', nome: 'Gemini Neon (Low)' },
  { id: 'gemini-helium-low', nome: 'Gemini Helium (Low)' },
  { id: 'gemini-pro-orchestrator-neon', nome: 'Orchestrator (Neon)' },
  { id: 'claude-opus-5-5-high', nome: 'Claude Opus 5.5 (High)' },
];

function casa(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-sessao-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const env = { ...process.env, KIT_CASA: dir };
  for (const v of ['CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'ANTIGRAVITY_CONFIG_DIR', 'CLAUDE_PROJECT_DIR', 'KIT_AUTOCORRECAO', 'ANTIGRAVITY_CONVERSATION_ID', 'ANTIGRAVITY_LS_ADDRESS', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'OPENCODE']) {
    delete env[v];
  }
  const rodar = (cwd, ...a) => {
    try {
      return { status: 0, tudo: execFileSync(process.execPath, [CLI, ...a], { cwd, env, encoding: 'utf8', windowsHide: true }) };
    } catch (e) {
      return { status: e.status ?? 1, tudo: `${e.stdout || ''}${e.stderr || ''}` };
    }
  };
  const hook = (script, entrada) => {
    const out = execFileSync(process.execPath, [script], { input: JSON.stringify(entrada), env, encoding: 'utf8', windowsHide: true }).trim();
    return out ? JSON.parse(out) : null;
  };
  return { dir, rodar, hookAgy: (e) => hook(HOOK_AGY, e), hookClaude: (e) => hook(HOOK_CLAUDE, e), p: (...x) => path.join(dir, ...x) };
}

test('comandoDoPrompt identifica comandos slash do kit, ignora texto comum e detecta --forcar', () => {
  assert.deepEqual(comandoDoPrompt('/kit-planejar criar login'), { comando: 'planejar', forcar: false });
  assert.deepEqual(comandoDoPrompt('/planejar corrigir bug'), { comando: 'planejar', forcar: false });
  assert.deepEqual(comandoDoPrompt('<USER_REQUEST>\n/kit-novo --forcar api\n</USER_REQUEST>'), { comando: 'novo', forcar: true });
  assert.deepEqual(comandoDoPrompt('  /kit-investigar erro 500 --ignorar-modelo'), { comando: 'investigar', forcar: true });
  assert.equal(comandoDoPrompt('quero planejar uma funcionalidade'), null);
  assert.equal(comandoDoPrompt('/kit-andamento'), null);
});

test('modelosEquivalentes compara nomes, IDs CLI, presets e nível mínimo de esforço', () => {
  assert.equal(modelosEquivalentes('antigravity', 'gemini-4-neon-high', 'Gemini Neon (High)'), true);
  assert.equal(modelosEquivalentes('antigravity', 'gemini-4-neon-xhigh', 'Gemini Neon (High)'), true);
  assert.equal(modelosEquivalentes('antigravity', 'gemini-4-neon-low', 'Gemini Neon (High)'), false);
  assert.equal(modelosEquivalentes('antigravity', 'gemini-helium-low', 'Gemini Neon (High)'), false);
  assert.equal(modelosEquivalentes('antigravity', 'auto', 'Gemini Neon (High)'), false);
  assert.equal(modelosEquivalentes('antigravity', 'gemini-4-neon-high', 'pro'), true);
  assert.equal(modelosEquivalentes('antigravity', 'gemini-helium-high', 'pro'), false);
  assert.equal(modelosEquivalentes('antigravity', 'gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'), true);
  assert.equal(modelosEquivalentes('antigravity', 'claude-opus-5-5-high', 'Claude Opus 5.5 (High)'), true);

  assert.equal(modelosEquivalentes('claude', 'claude-opus-4-6', 'opus#high'), true);
  assert.equal(modelosEquivalentes('claude', 'claude-haiku-4-5-20251001', 'opus'), false);
  assert.equal(modelosEquivalentes('claude', 'claude-sonnet-4-6', 'opus'), false);

  assert.equal(modelosEquivalentes('opencode', 'anthropic/claude-opus-4-6', 'anthropic/claude-opus-4-6#high'), true);
  assert.equal(modelosEquivalentes('opencode', 'anthropic/claude-haiku-4-5', 'anthropic/claude-opus-4-6#high'), false);
});

test('verificarModeloComando bloqueia comando de planejamento em modelo errado, libera com --forcar e avisa sem config', () => {
  const cfg = { ias: { antigravity: { planejar: 'Gemini Neon (High)' } } };
  const bloq = verificarModeloComando({ cfg, ia: 'antigravity', texto: '/kit-planejar nova tela', modeloAtual: 'gemini-helium-low' });
  assert.match(bloq?.bloquear || '', /Gemini Neon \(High\).*gemini-helium-low/);
  assert.equal(verificarModeloComando({ cfg, ia: 'antigravity', texto: '/kit-planejar nova tela', modeloAtual: 'gemini-4-neon-high' }), null);
  assert.equal(verificarModeloComando({ cfg, ia: 'antigravity', texto: '/kit-planejar --forcar nova tela', modeloAtual: 'gemini-helium-low' }), null);
  assert.equal(verificarModeloComando({ cfg, ia: 'antigravity', texto: '/kit-executar', modeloAtual: 'gemini-helium-low' }), null);

  const semCfg = { ias: { antigravity: {} } };
  assert.match(verificarModeloComando({ cfg: semCfg, ia: 'antigravity', texto: '/kit-planejar x', modeloAtual: 'gemini-helium-low' })?.aviso || '', /kit-configurar-global/);
});

test('resolverModeloCli e montarComandoInterativo traduzem display name para ID CLI e montam flags por IA', () => {
  assert.deepEqual(resolverModeloCli('antigravity', 'Gemini Neon (High)', { modelosAgy: MODELOS_AGY }), { modelo: 'gemini-4-neon-high', esforco: '' });
  assert.deepEqual(resolverModeloCli('antigravity', 'pro', { modelosAgy: MODELOS_AGY }), { modelo: 'gemini-4-neon-high', esforco: '' });

  const agy = montarComandoInterativo({ ia: 'antigravity', comando: 'planejar', pedido: 'criar api', modelo: 'Gemini Neon (High)', modelosAgy: MODELOS_AGY });
  assert.equal(agy.bin, 'agy');
  assert.deepEqual(agy.args, ['--model', 'gemini-4-neon-high', '-i', '/kit-planejar criar api']);

  const claude = montarComandoInterativo({ ia: 'claude', comando: 'novo', pedido: 'sistema', modelo: 'opus#high' });
  assert.equal(claude.bin, 'claude');
  assert.deepEqual(claude.args, ['--model', 'opus', '--effort', 'high', '/kit-novo sistema']);

  const oc = montarComandoInterativo({ ia: 'opencode', comando: 'executar', pedido: 'T-012', modelo: 'anthropic/claude-sonnet-4-6#medium' });
  assert.equal(oc.bin, 'opencode');
  assert.deepEqual(oc.args, ['--agent', 'orquestrador', '--model', 'anthropic/claude-sonnet-4-6#medium', '--prompt', '/kit-executar T-012']);
});

test('iniciarSessaoInterativa exige modelo configurado em planejar/novo/investigar e executa no modelo certo', () => {
  const semCfg = { ias: { antigravity: {} } };
  assert.throws(() => iniciarSessaoInterativa(semCfg, { comando: 'planejar', ia: 'antigravity', simular: true }), /nenhum modelo configurado para "planejar"/);

  const chamadas = [];
  const cfg = { ias: { antigravity: { planejar: 'Gemini Neon (High)', orquestrar: 'gemini-helium-low#low' } } };
  const r = iniciarSessaoInterativa(cfg, {
    comando: 'planejar',
    pedido: 'fluxo fiscal',
    ia: 'antigravity',
    modelosAgy: MODELOS_AGY,
    verificar: () => {},
    executar: (bin, args, opts) => { chamadas.push({ bin, args, opts }); return { status: 0 }; },
  });
  assert.equal(r.status, 0);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].bin, 'agy');
  assert.deepEqual(chamadas[0].args, ['--model', 'gemini-4-neon-high', '-i', '/kit-planejar fluxo fiscal']);
  assert.equal(chamadas[0].opts.stdio, 'inherit');
});

test('hooks do Antigravity e Claude travam /kit-planejar e /kit-novo quando a sessão está em modelo mais fraco', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  assert.equal(c.rodar(p.raiz, 'instalar').status, 0);
  assert.equal(c.rodar(p.raiz, 'configurar-global', 'antigravity', 'planejar', 'Gemini Neon (High)').status, 0);
  assert.equal(c.rodar(p.raiz, 'configurar-global', 'claude', 'planejar', 'opus#high').status, 0);

  // Antigravity PreInvocation: modelo fraco bloqueia antes da chamada (terminate + errorMessage).
  const agyBloq = c.hookAgy({
    cwd: p.raiz,
    conversationId: 'conv-1',
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    modelName: 'gemini-helium-low',
    lastUserInput: '/kit-planejar nova funcionalidade',
  });
  assert.equal(agyBloq.terminationBehavior, 'terminate');
  assert.match(agyBloq.injectSteps[0].errorMessage.userMessage, /Gemini Neon \(High\).*gemini-helium-low/);

  // Antigravity PreInvocation: modelo correto passa.
  const agyOk = c.hookAgy({
    cwd: p.raiz,
    conversationId: 'conv-1',
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    modelName: 'gemini-4-neon-high',
    lastUserInput: '/kit-planejar nova funcionalidade',
  });
  assert.equal(agyOk.terminationBehavior, undefined);

  // Antigravity PreInvocation fora de projeto com kit: /kit-novo também é protegido pelo padrao.json global!
  const pastaVazia = c.p('novo-proj');
  fs.mkdirSync(pastaVazia);
  const novoBloq = c.hookAgy({
    cwd: pastaVazia,
    conversationId: 'conv-2',
    hookEventName: 'PreInvocation',
    invocationNum: 0,
    modelName: 'auto',
    lastUserInput: '/kit-novo app de vendas',
  });
  assert.equal(novoBloq.terminationBehavior, 'terminate');
  assert.match(novoBloq.injectSteps[0].errorMessage.userMessage, /\/kit-novo exige/);

  // Claude UserPromptSubmit: bloqueia quando o modelo da transcrição é mais fraco e libera quando casa.
  const trFraco = c.p('claude-fraco.jsonl');
  fs.writeFileSync(trFraco, `${JSON.stringify({ message: { model: 'claude-haiku-4-5-20251001' } })}\n`);
  const claudeBloq = c.hookClaude({
    cwd: p.raiz,
    session_id: 's1',
    hook_event_name: 'UserPromptSubmit',
    transcript_path: trFraco,
    prompt: '/kit-planejar refatorar modulo',
  });
  assert.equal(claudeBloq.decision, 'block');
  assert.match(claudeBloq.reason, /opus#high.*claude-haiku-4-5-20251001/);

  const claudeOk = c.hookClaude({
    cwd: p.raiz,
    session_id: 's1',
    hook_event_name: 'UserPromptSubmit',
    model: 'claude-opus-4-6',
    prompt: '/kit-planejar refatorar modulo',
  });
  assert.equal(claudeOk, null);
});

test('CLI: configurar-global, configurar --global, configurar global e lançadores --simular funcionam ponta a ponta', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  assert.equal(c.rodar(p.raiz, 'instalar', '--ia', 'claude').status, 0);

  // configurar-global grava no padrao.json mesmo dentro de um projeto, sem alterar .kit/config.json.
  const cfgAntes = fs.readFileSync(path.join(p.raiz, '.kit/config.json'), 'utf8');
  const r1 = c.rodar(p.raiz, 'configurar-global', 'claude', 'planejar', 'opus#high');
  assert.equal(r1.status, 0, r1.tudo);
  assert.match(r1.tudo, /MÁQUINA:/);
  assert.equal(fs.readFileSync(path.join(p.raiz, '.kit/config.json'), 'utf8'), cfgAntes);
  assert.deepEqual(JSON.parse(fs.readFileSync(c.p('.kit-agentes/padrao.json'), 'utf8')), { ias: { claude: { planejar: 'opus#high' } } });

  // Aliases --global e "configurar global" também gravam no padrao.json.
  const r2 = c.rodar(p.raiz, 'configurar', '--global', 'claude', 'orquestrar', 'sonnet#low');
  assert.equal(r2.status, 0, r2.tudo);
  const r3 = c.rodar(p.raiz, 'configurar', 'global', 'claude', 'revisar', 'opus#medium');
  assert.equal(r3.status, 0, r3.tudo);
  assert.deepEqual(JSON.parse(fs.readFileSync(c.p('.kit-agentes/padrao.json'), 'utf8')), {
    ias: { claude: { planejar: 'opus#high', orquestrar: 'sonnet#low', revisar: 'opus#medium' } },
  });

  // Lançadores --simular usam o modelo certo para cada comando.
  const simPlan = c.rodar(p.raiz, 'planejar', 'tela de clientes', '--ia', 'claude', '--simular');
  assert.equal(simPlan.status, 0, simPlan.tudo);
  assert.match(simPlan.tudo, /papel planejar · modelo opus · esforço high/);
  assert.match(simPlan.tudo, /claude --model opus --effort high "\/kit-planejar tela de clientes"/);

  const simExec = c.rodar(p.raiz, 'executar', 'T-012', '--ia', 'claude', '--simular');
  assert.equal(simExec.status, 0, simExec.tudo);
  assert.match(simExec.tudo, /papel orquestrar · modelo sonnet · esforço low/);
  assert.match(simExec.tudo, /claude --model sonnet --effort low "\/kit-executar T-012"/);

  const simCfgChat = c.rodar(p.raiz, 'configurar-global', '--chat', '--ia', 'claude', '--simular');
  assert.equal(simCfgChat.status, 0, simCfgChat.tudo);
  assert.match(simCfgChat.tudo, /\/kit-configurar-global/);
});
