import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projeto } from './apoio.mjs';

const CLI = path.resolve('cli.mjs');

// Casa temporária: nada é lido nem escrito nas pastas reais de Claude e OpenCode.
function casa(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kit casa ação-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const env = {
    ...process.env,
    KIT_CASA: dir,
    CLAUDE_CONFIG_DIR: path.join(dir, '.claude'),
    XDG_CONFIG_HOME: path.join(dir, '.config'),
    ANTIGRAVITY_CONFIG_DIR: path.join(dir, '.gemini', 'config'),
  };
  delete env.CLAUDE_PROJECT_DIR;
  const rodar = (cwd, ...a) => {
    const r = spawnSync(process.execPath, [CLI, ...a], { cwd, env, encoding: 'utf8', windowsHide: true });
    return { ...r, tudo: r.stdout + r.stderr };
  };
  const hook = (e) => {
    const r = spawnSync(process.execPath, [path.join(dir, '.kit-agentes/adaptadores/claude/hook.mjs')], { env, input: JSON.stringify(e), encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  const hookAgy = (e) => {
    const r = spawnSync(process.execPath, [path.join(dir, '.kit-agentes/adaptadores/antigravity/hook.mjs')], { env, input: JSON.stringify(e), encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  return { dir, rodar, hook, hookAgy, p: (...x) => path.join(dir, ...x) };
}
const ler = (f) => fs.readFileSync(f, 'utf8');
const arvore = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => path.relative(d, path.join(x.parentPath, x.name)).replaceAll('\\', '/')).sort() : []);

test('instalar: simula sem escrever, preserva o que é do usuário, é repetível e remove tudo', (t) => {
  const c = casa(t);
  fs.mkdirSync(c.p('.claude/agents'), { recursive: true });
  const settings = { model: 'opus', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }] } };
  fs.writeFileSync(c.p('.claude/settings.json'), JSON.stringify(settings));
  fs.writeFileSync(c.p('.claude/agents/leitor.md'), 'leitor do usuário');
  fs.writeFileSync(c.p('.claude/agents/meu.md'), 'meu');

  assert.match(c.rodar(c.dir, 'instalar', '--simular').tudo, /SIMULAÇÃO/);
  assert.equal(fs.existsSync(c.p('.kit-agentes')), false);

  const r = c.rodar(c.dir, 'instalar');
  assert.equal(r.status, 0, r.tudo);
  const s = JSON.parse(ler(c.p('.claude/settings.json')));
  assert.equal(s.model, 'opus');
  assert.equal(s.hooks.PreToolUse[0].hooks[0].command, 'rtk hook claude');
  assert.equal(Object.keys(s.hooks).length, 6);
  assert.equal(arvore(c.p('.kit-agentes/backup')).filter((f) => f.endsWith('leitor.md')).length, 1);
  assert.equal(arvore(c.p('.claude/skills')).length, 12);
  assert.equal(arvore(c.p('.config/opencode/commands')).length, 12);
  assert.equal(arvore(c.p('.gemini/config/plugins/kit-agentes/skills')).length, 12);
  assert.equal(fs.existsSync(c.p('.claude/skills/kit-configurar-global/SKILL.md')), true);
  assert.equal(fs.existsSync(c.p('.config/opencode/commands/kit-configurar-global.md')), true);
  assert.equal(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/skills/kit-configurar-global/SKILL.md')), true);
  assert.equal(fs.existsSync(c.p('.local/bin/kit')), true);
  if (process.platform === 'win32') assert.equal(fs.existsSync(c.p('.local/bin/kit.cmd')), true);
  assert.equal(fs.existsSync(c.p('.claude/skills/kit-investigar/SKILL.md')), true);
  assert.equal(fs.existsSync(c.p('.config/opencode/commands/kit-investigar.md')), true);
  assert.equal(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/skills/kit-investigar/SKILL.md')), true);
  assert.match(ler(c.p('.claude/skills/kit-investigar/SKILL.md')), /\/kit-planejar/);
  assert.equal(fs.existsSync(c.p('.claude/skills/kit-novo/SKILL.md')), true);
  assert.equal(fs.existsSync(c.p('.config/opencode/commands/kit-novo.md')), true);
  assert.equal(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/skills/kit-novo/SKILL.md')), true);
  assert.equal(fs.existsSync(c.p('.claude/skills/kit-rodar/SKILL.md')), true);
  assert.equal(fs.existsSync(c.p('.config/opencode/commands/kit-rodar.md')), true);
  assert.equal(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/skills/kit-rodar/SKILL.md')), true);
  // /kit-rodar é modo disparador: não carrega o texto completo de autonomia do orquestrador.
  for (const arq of [c.p('.claude/skills/kit-rodar/SKILL.md'), c.p('.gemini/config/plugins/kit-agentes/skills/kit-rodar/SKILL.md')]) {
    assert.match(ler(arq), /MODO DISPARADOR/);
    assert.doesNotMatch(ler(arq), /Você: ORQUESTRADOR/);
  }
  assert.equal(fs.existsSync(c.p('.claude/skills/kit-entregar/SKILL.md')), false);
  assert.equal(fs.existsSync(c.p('.config/opencode/commands/kit-entregar.md')), false);
  assert.equal(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/skills/kit-entregar/SKILL.md')), false);
  assert.equal(arvore(c.p('.gemini/config/plugins/kit-agentes/agents')).length, 6);
  assert.equal(fs.existsSync(c.p('.claude/agents/construtor.md')), false);
  assert.equal(fs.existsSync(c.p('.claude/agents/verificador.md')), false);
  assert.equal(fs.existsSync(c.p('.config/opencode/agents/construtor.md')), false);
  assert.equal(fs.existsSync(c.p('.config/opencode/agents/verificador.md')), false);
  assert.match(ler(c.p('.claude/agents/programador.md')), /tools: Read, Grep, Glob, Edit, Write, Bash, PowerShell/);
  assert.match(ler(c.p('.config/opencode/agents/programador.md')), /action: shell/);
  assert.ok(arvore(c.p('.config/opencode/agents')).includes('orquestrador.md'));
  assert.ok(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/plugin.json')));
  assert.ok(fs.existsSync(c.p('.gemini/config/plugins/kit-agentes/hooks.json')));
  assert.doesNotMatch(
    ler(c.p('.claude/skills/kit-planejar/SKILL.md'))
      + ler(c.p('.claude/skills/kit-novo/SKILL.md'))
      + ler(c.p('.claude/skills/kit-rodar/SKILL.md'))
      + ler(c.p('.config/opencode/plugins/kit/index.ts'))
      + ler(c.p('.config/opencode/commands/kit-andamento.md'))
      + ler(c.p('.config/opencode/commands/kit-novo.md'))
      + ler(c.p('.config/opencode/commands/kit-rodar.md'))
      + ler(c.p('.gemini/config/plugins/kit-agentes/skills/kit-planejar/SKILL.md'))
      + ler(c.p('.gemini/config/plugins/kit-agentes/skills/kit-novo/SKILL.md'))
      + ler(c.p('.gemini/config/plugins/kit-agentes/skills/kit-rodar/SKILL.md')),
    /\{\{\w+\}\}/,
  );

  const de_novo = c.rodar(c.dir, 'instalar').tudo;
  assert.doesNotMatch(de_novo, /backup|hooks em/);
  assert.equal(JSON.parse(ler(c.p('.kit-agentes/instalado.json'))).fonte, path.resolve(import.meta.dirname, '..'));
  assert.equal(JSON.parse(ler(c.p('.claude/settings.json'))).hooks.PreToolUse.length, 2);
  const doutor = c.rodar(c.dir, 'doutor').tudo;
  assert.match(doutor, /Claude Code: hook bloqueia comando perigoso/);
  assert.match(doutor, /Antigravity: hook bloqueia comando perigoso/);
  assert.doesNotMatch(doutor, /FALHA/);

  assert.equal(c.rodar(c.dir, 'instalar', '--remover').status, 0);
  assert.deepEqual(JSON.parse(ler(c.p('.claude/settings.json'))), settings);
  assert.deepEqual(arvore(c.p('.claude')), ['agents/meu.md', 'settings.json']);
  assert.deepEqual(arvore(c.p('.config')), []);
  assert.deepEqual(arvore(c.p('.gemini/config/plugins')), []);
  assert.deepEqual(arvore(c.p('.local')), []);
});

test('configurar e sincronizar: modelo por projeto nas duas IAs, sem estragar opencode.json', (t) => {
  const c = casa(t);
  const p = projeto({ arquivos: { '.opencode/opencode.json': '{"theme":"x","agents":{"meu":{"model":"a/b"}}}', 'docs/agentes/programador-tributos.md': '---\ndescription: Programador de tributos. Use em ICMS.\n---\nICMS usa tabela T.\n' } });
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar');
  const r = c.rodar(p.raiz, 'configurar', 'claude', 'programar', 'sonnet#high');
  assert.equal(r.status, 0, r.tudo);
  const md = ler(path.join(p.raiz, '.claude/agents/programador.md'));
  assert.match(md, /model: sonnet\neffort: high/);
  assert.match(ler(path.join(p.raiz, '.claude/agents/programador-tributos.md')), /model: sonnet[\s\S]*ICMS usa tabela T/);
  assert.match(c.rodar(p.raiz, 'configurar', 'claude', 'programar', 'sonnet#turbo').tudo, /ERRO: esforço "turbo"/);
  assert.match(c.rodar(p.raiz, 'configurar', 'claude', 'programar', 'gpt-9').tudo, /não existe no Claude/);
  const rOrqClaude = c.rodar(p.raiz, 'configurar', 'claude', 'orquestrar', 'sonnet#low');
  assert.equal(rOrqClaude.status, 0, rOrqClaude.tudo);
  assert.match(rOrqClaude.tudo, /própria sessão.*rodar/);
  assert.equal(fs.existsSync(path.join(p.raiz, '.claude/agents/orquestrador.md')), false);
  c.rodar(p.raiz, 'configurar', 'claude', 'orquestrar', '-');

  const cfg = JSON.parse(ler(path.join(p.raiz, '.kit/config.json')));
  cfg.ias.opencode = { programar: 'prov/m#high', 'programar.forte': 'prov/g#max' };
  fs.writeFileSync(path.join(p.raiz, '.kit/config.json'), JSON.stringify(cfg));
  assert.match(c.rodar(p.raiz, 'doutor').tudo, /FALHA modelos e agentes do projeto em dia/);
  const inicio = () => c.hook({ cwd: p.raiz, session_id: 's', hook_event_name: 'SessionStart' }).hookSpecificOutput.additionalContext;
  assert.match(inicio(), /outra versão do kit.*sincronizar/);
  c.rodar(p.raiz, 'sincronizar');
  assert.doesNotMatch(inicio(), /sincronizar/);
  // Checkout com CRLF não é versão diferente; texto diferente é.
  const doProjeto = path.join(p.raiz, '.claude/agents/programador.md');
  const texto = ler(doProjeto);
  fs.writeFileSync(doProjeto, texto.replace(/\n/g, '\r\n'));
  assert.doesNotMatch(inicio(), /sincronizar/);
  fs.writeFileSync(doProjeto, texto.replace('PROGRAMADOR', 'PROGRAMADOR ANTIGO'));
  assert.match(inicio(), /\(1\)\. Antes de delegar/);
  c.rodar(p.raiz, 'sincronizar');
  const oc = JSON.parse(ler(path.join(p.raiz, '.opencode/opencode.json')));
  assert.deepEqual(oc, { theme: 'x', agents: { meu: { model: 'a/b' }, programador: { model: 'prov/m#high' } } });
  assert.match(ler(path.join(p.raiz, '.opencode/agents/programador-forte.md')), /model: "prov\/g#max"/);
  c.rodar(p.raiz, 'configurar', 'claude', 'programar', '-');
  assert.equal(fs.existsSync(path.join(p.raiz, '.claude/agents/programador.md')), false);

  const ra = c.rodar(p.raiz, 'configurar', 'antigravity', 'programar', 'pro');
  assert.equal(ra.status, 0, ra.tudo);
  assert.match(ler(path.join(p.raiz, '.agents/agents/programador.md')), /model: pro\nsubagent: true\nmainAgent: false/);
  assert.match(ler(path.join(p.raiz, '.agents/agents/programador-tributos.md')), /model: pro[\s\S]*ICMS usa tabela T/);
  // Modelo explícito com esforço no Antigravity: frontmatter fica inherit (válido) e o hook aplica Model em PreToolUse.
  const raExp = c.rodar(p.raiz, 'configurar', 'antigravity', 'programar', 'Gemini Helium (Low)');
  assert.equal(raExp.status, 0, raExp.tudo);
  assert.match(ler(path.join(p.raiz, '.agents/agents/programador.md')), /model: inherit\nsubagent: true\nmainAgent: false/);
  assert.match(c.rodar(p.raiz, 'configurar', 'antigravity', 'programar', 'modelo-fake').tudo, /inválido no Antigravity/);
  assert.match(c.rodar(p.raiz, 'configurar', 'antigravity', 'programar', 'gemini-4-neon-medium').tudo, /inválido no Antigravity/);
  assert.match(c.rodar(p.raiz, 'configurar', 'antigravity', 'programar', 'pro#low').tudo, /nível de pensamento/);
  assert.doesNotMatch(c.rodar(p.raiz, 'modelos').tudo, /agy models/);
  assert.match(c.rodar(p.raiz, 'configurar', 'antigravity', 'orquestrar', 'pro').tudo, /inválido para orquestrar/);
  const rOrqAgy = c.rodar(p.raiz, 'configurar', 'antigravity', 'orquestrar', 'gemini-helium-low#low');
  assert.equal(rOrqAgy.status, 0, rOrqAgy.tudo);
  assert.match(rOrqAgy.tudo, /própria sessão.*rodar/);
  c.rodar(p.raiz, 'configurar', 'antigravity', 'orquestrar', '-');
  c.rodar(p.raiz, 'configurar', 'antigravity', 'programar', '-');
  assert.equal(fs.existsSync(path.join(p.raiz, '.agents/agents/programador.md')), false);
});

test('hook do Antigravity: delega com pacote, fecha o escopo, colhe anotação e roda suíte no Stop', (t) => {
  const c = casa(t);
  const p = projeto({ arquivos: { 'ok.js': 'console.log("QUEBROU"); process.exit(1)' }, config: { comandos: { test: 'node ok.js' } } });
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar', '--ia', 'antigravity');
  const base = { cwd: p.raiz, conversationId: 'conv-main', workspacePaths: [p.raiz] };
  const pre = (name, args, extra = {}) => c.hookAgy({ ...base, hookEventName: 'PreToolUse', toolCall: { name, args }, ...extra });

  assert.match(c.hookAgy({ ...base, hookEventName: 'SessionStart' }).injectSteps[0].systemMessage.systemMessage, /\/kit-planejar/);
  assert.match(pre('invoke_subagent', { TypeName: 'research', Prompt: 'x' }).reason, /não é do kit/);
  assert.match(pre('run_command', { CommandLine: 'git add -A' }).reason, /perigoso/);
  assert.match(pre('read_file', { Path: path.join(p.raiz, '.env') }).reason, /segredo/);
  assert.deepEqual(pre('read_file', { Path: path.join(p.raiz, 'src/cte.mjs') }), {});

  const d = pre('invoke_subagent', { TypeName: 'programador', Role: 'Code Implementer', Prompt: 'TASK: T-012' });
  assert.equal(d.decision, 'allow');
  assert.match(d.overwrite.Prompt, /# MAPA/);
  assert.equal(d.overwrite.Model, undefined);

  // Com modelo explícito configurado para o papel no Antigravity, o hook sobrescreve Model no invoke_subagent.
  const cfgAgy = JSON.parse(ler(path.join(p.raiz, '.kit/config.json')));
  cfgAgy.ias = { ...cfgAgy.ias, antigravity: { programar: 'Gemini Helium (Low)', revisar: 'Gemini Carbon (High)' } };
  fs.writeFileSync(path.join(p.raiz, '.kit/config.json'), JSON.stringify(cfgAgy));
  const dMod = pre('invoke_subagent', { TypeName: 'programador', Role: 'Code Implementer', Prompt: 'TASK: T-012' });
  assert.equal(dMod.decision, 'allow');
  assert.equal(dMod.overwrite.Model, 'Gemini Helium (Low)');
  // Quando o modelo pai é Claude no Antigravity, invoke_subagent aceita só presets (pro/flash/flash_lite/inherit).
  const dPaiClaudePro = pre('invoke_subagent', { TypeName: 'revisor', Role: 'Code Reviewer', Prompt: 'TASK: T-012' }, { modelName: 'Claude Opus 4.6' });
  assert.equal(dPaiClaudePro.decision, 'allow');
  assert.equal(dPaiClaudePro.overwrite.Model, 'pro');
  const dPaiClaudeFlash = pre('invoke_subagent', { TypeName: 'programador', Role: 'Code Implementer', Prompt: 'TASK: T-012' }, { modelName: 'claude-sonnet-4-6' });
  assert.equal(dPaiClaudeFlash.decision, 'allow');
  assert.equal(dPaiClaudeFlash.overwrite.Model, 'flash');
  delete cfgAgy.ias.antigravity;
  fs.writeFileSync(path.join(p.raiz, '.kit/config.json'), JSON.stringify(cfgAgy));

  const subExtra = { conversationId: 'conv-sub-1', lastUserInput: d.overwrite.Prompt };
  assert.deepEqual(pre('read_file', { Path: path.join(p.raiz, 'src/cte.mjs') }, subExtra), {});
  assert.deepEqual(pre('read_file', { Path: path.join(p.raiz, 'src/outro.mjs') }, subExtra), {});
  assert.match(pre('write_file', { Path: path.join(p.raiz, 'src/cte.mjs'), Content: '' }, subExtra).reason, /fora de ARQ/);
  assert.equal(pre('edit_file', { Path: path.join(p.raiz, 'tests/cfop.test.mjs') }, subExtra).decision, 'deny');
  assert.equal(pre('search_web', { query: 'x' }, subExtra).decision, 'deny');
  assert.match(ler(c.p('.gemini/config/plugins/kit-agentes/agents/revisor.md')), /- run_command/);
  assert.doesNotMatch(ler(c.p('.gemini/config/plugins/kit-agentes/agents/planejador.md')), /- run_command/);
  // Saída dos próprios comandos fica fora do projeto; a de outra conversa e o resto da pasta continuam fechados.
  const saida = (id, f) => { const abs = c.p('brain', id, '.system_generated', f); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, 'ok\n'); return { Path: abs }; };
  for (const f of ['tasks/task-3.log', 'steps/5/output.txt']) assert.deepEqual(pre('read_file', saida('conv-sub-1', f), subExtra), {}, f);
  for (const [id, f] of [['conv-outra', 'tasks/task-3.log'], ['conv-sub-1', 'logs/transcript.jsonl'], ['conv-sub-1', 'tasks/../../../x.txt']]) assert.match(pre('read_file', saida(id, f), subExtra).reason, /fora de/, f);
  assert.equal(pre('write_file', { ...saida('conv-sub-1', 'tasks/task-3.log'), Content: '' }, subExtra).decision, 'deny');

  const tr = c.p('sub1.jsonl');
  fs.writeFileSync(tr, `${JSON.stringify({ text: 'FEITO: x\nANOTAR: bug: emitir aceita CFOP vazio' })}\n`);
  const pararSub = () => c.hookAgy({ ...base, conversationId: 'conv-sub-1', transcriptPath: tr, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' });
  // Disse FEITO sem gravar nada: o vigia cobra uma vez e não prende o agente na segunda.
  const cobranca = pararSub();
  assert.equal(cobranca.decision, 'continue');
  assert.match(cobranca.reason, /não gravou nenhum arquivo/);
  assert.deepEqual(pararSub(), { decision: 'allow' });
  assert.match(ler(path.join(p.raiz, '.kit/fila/aprendizados.jsonl')), /CFOP vazio/);

  // Revisor assíncrono: reporta VEREDITO via send_message (PostToolUse grava antes do Stop; Stop com resumo não apaga).
  const dRev1 = pre('invoke_subagent', { TypeName: 'revisor', Role: 'Code Reviewer', Prompt: 'TASK: T-012' });
  assert.equal(dRev1.decision, 'allow');
  const rev1Extra = { conversationId: 'conv-rev-1', lastUserInput: dRev1.overwrite.Prompt };
  assert.deepEqual(pre('read_file', { Path: path.join(p.raiz, 'src/cte.mjs') }, rev1Extra), {});
  c.hookAgy({
    ...base, ...rev1Extra, hookEventName: 'PostToolUse',
    toolCall: { name: 'send_message', args: { Recipient: 'conv-main', Message: 'Conferido.\nANOTAR: padrao: validar UF\nVEREDITO: APROVADO' } },
  });
  let estado = JSON.parse(ler(path.join(p.raiz, '.kit/estado.json')));
  assert.equal(estado.vereditos['T-012']?.revisor?.veredito, 'APROVADO');
  assert.match(ler(path.join(p.raiz, '.kit/fila/aprendizados.jsonl')), /validar UF/);
  const trRev1 = c.p('rev1/transcript.jsonl');
  fs.mkdirSync(path.dirname(trRev1), { recursive: true });
  fs.writeFileSync(trRev1, `${JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'Revisão enviada ao caller via send_message.' })}\n`);
  assert.deepEqual(c.hookAgy({ ...base, conversationId: 'conv-rev-1', transcriptPath: trRev1, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }), { decision: 'allow' });
  estado = JSON.parse(ler(path.join(p.raiz, '.kit/estado.json')));
  assert.equal(estado.vereditos['T-012']?.revisor?.veredito, 'APROVADO');

  // Fallback pelo Stop lendo transcript_full.jsonl quando transcript.jsonl truncou send_message, sem contar rodada duplicada.
  // Aprovada e sem edição, a task não volta ao revisor: o caso começa sem veredito.
  estado.vereditos = {};
  fs.writeFileSync(path.join(p.raiz, '.kit/estado.json'), JSON.stringify(estado));
  const dRev2 = pre('invoke_subagent', { TypeName: 'revisor', Role: 'Code Reviewer', Prompt: 'TASK: T-012' });
  const rev2Extra = { conversationId: 'conv-rev-2', lastUserInput: dRev2.overwrite.Prompt };
  assert.deepEqual(pre('read_file', { Path: path.join(p.raiz, 'src/cte.mjs') }, rev2Extra), {});
  const trRev2 = c.p('rev2/transcript.jsonl');
  const trRev2Full = c.p('rev2/transcript_full.jsonl');
  fs.mkdirSync(path.dirname(trRev2), { recursive: true });
  fs.writeFileSync(trRev2, [
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'send_message', args: { Message: '"BLOQUEANTE: x\\nVEREDITO: \n<truncated 9 bytes>"' } }] }),
    JSON.stringify({ step_index: 2, type: 'GENERIC', content: 'Message sent to "conv-main".' }),
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', content: 'Revisão enviada ao caller.' }),
  ].join('\n'));
  fs.writeFileSync(trRev2Full, [
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'send_message', args: { Message: 'BLOQUEANTE: x\nVEREDITO: REPROVADO' } }] }),
    JSON.stringify({ step_index: 2, type: 'GENERIC', content: 'Message sent to "conv-main".' }),
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', content: 'Revisão enviada ao caller.' }),
  ].join('\n'));
  assert.deepEqual(c.hookAgy({ ...base, conversationId: 'conv-rev-2', transcriptPath: trRev2, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }), { decision: 'allow' });
  assert.deepEqual(c.hookAgy({ ...base, conversationId: 'conv-rev-2', transcriptPath: trRev2, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }), { decision: 'allow' });
  estado = JSON.parse(ler(path.join(p.raiz, '.kit/estado.json')));
  assert.equal(estado.vereditos['T-012']?.revisor?.veredito, 'REPROVADO');
  assert.equal(estado.rodadas['T-012'], 1);

  assert.deepEqual(c.hookAgy({ ...base, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false }), { decision: 'allow' });
  c.hookAgy({ ...base, hookEventName: 'PostToolUse', toolCall: { name: 'edit_file', args: { Path: path.join(p.raiz, 'src/cte.mjs') } } });
  const stopFail = c.hookAgy({ ...base, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false });
  assert.equal(stopFail.decision, 'continue');
  assert.match(stopFail.reason, /QUEBROU/);
  assert.deepEqual(c.hookAgy({ ...base, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: true }), { decision: 'allow' });
});

test('hook do Claude: delega com pacote, fecha o escopo, colhe anotação e reage a erro', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar');
  const base = { cwd: p.raiz, session_id: 's', transcript_path: c.p('t.jsonl') };
  const pre = (tool_name, tool_input, sub) => c.hook({ ...base, hook_event_name: 'PreToolUse', tool_name, tool_input, ...(sub ? { agent_id: sub, agent_type: 'programador' } : {}) })?.hookSpecificOutput;

  assert.match(c.hook({ ...base, hook_event_name: 'SessionStart' }).hookSpecificOutput.additionalContext, /Próximas: T-012/);
  assert.match(pre('Agent', { subagent_type: 'Explore', prompt: 'x' }).permissionDecisionReason, /não é do kit/);
  assert.match(pre('Bash', { command: 'git add -A' }).permissionDecisionReason, /perigoso/);
  assert.match(pre('Read', { file_path: path.join(p.raiz, '.env') }).permissionDecisionReason, /segredo/);
  assert.equal(pre('Read', { file_path: path.join(p.raiz, 'src/cte.mjs') }), undefined);

  const d = pre('Agent', { subagent_type: 'programador', prompt: 'TASK: T-012', description: 'd' });
  assert.equal(d.updatedInput.description, 'd');
  assert.match(d.updatedInput.prompt, /# MAPA/);
  // O vínculo vem da transcrição do subagente, mesmo sem o PostToolUse ter chegado.
  fs.mkdirSync(c.p('t/subagents'), { recursive: true });
  fs.writeFileSync(c.p('t/subagents/agent-a1.jsonl'), JSON.stringify({ message: { content: d.updatedInput.prompt } }));
  assert.equal(pre('Read', { file_path: path.join(p.raiz, 'src/cte.mjs') }, 'a1'), undefined);
  assert.equal(pre('Read', { file_path: path.join(p.raiz, 'src/outro.mjs') }, 'a1'), undefined);
  assert.match(pre('Write', { file_path: path.join(p.raiz, 'src/cte.mjs'), content: '' }, 'a1').permissionDecisionReason, /fora de ARQ/);
  assert.equal(pre('Edit', { file_path: path.join(p.raiz, 'tests/cfop.test.mjs') }, 'a1').permissionDecision, 'deny');
  for (const [f, i] of [['WebFetch', { url: 'x' }], ['mcp__x__y', {}], ['Agent', {}], ['Bash', { command: 'type src\\outro.mjs' }]]) assert.equal(pre(f, i, 'a1').permissionDecision, 'deny', f);
  // Saída longa salva pelo Claude Code em tool-results da própria sessão pode ser lida, nunca escrita nem de outra sessão, e não consome linhas do teto.
  const trSaida = c.p('t/tool-results/out.txt');
  fs.mkdirSync(path.dirname(trSaida), { recursive: true });
  fs.writeFileSync(trSaida, `${Array.from({ length: 250 }, (_, i) => `log ${i}`).join('\n')}\n`);
  const linhasAntes = JSON.parse(ler(path.join(p.raiz, '.kit/estado.json'))).agentes.a1.linhas;
  assert.equal(pre('Read', { file_path: trSaida }, 'a1'), undefined);
  assert.equal(JSON.parse(ler(path.join(p.raiz, '.kit/estado.json'))).agentes.a1.linhas, linhasAntes);
  assert.equal(pre('Write', { file_path: trSaida, content: 'x' }, 'a1').permissionDecision, 'deny');
  const outraSessao = c.p('.claude/projects/proj/outra/tool-results/out.txt');
  fs.mkdirSync(path.dirname(outraSessao), { recursive: true });
  fs.writeFileSync(outraSessao, 'segredo\n');
  assert.match(pre('Read', { file_path: outraSessao }, 'a1').permissionDecisionReason, /fora de/);
  const mesmaSessao = c.p('.claude/projects/proj/s/tool-results/out2.txt');
  fs.mkdirSync(path.dirname(mesmaSessao), { recursive: true });
  fs.writeFileSync(mesmaSessao, 'ok\n');
  assert.equal(pre('Read', { file_path: mesmaSessao }, 'a1'), undefined);

  // Comando em segundo plano: só o id que um comando deste agente recebeu, desta sessão, e só leitura.
  const fundo = (sessao, id) => { const f = c.p('claude/proj', sessao, 'tasks', `${id}.output`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'ok\n'); return f; };
  const uso = (id, name) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
  const volta = (id, content) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const aviso = (id) => `Command running in background with ID: ${id}. Output is being written to: x`;
  fs.appendFileSync(c.p('t/subagents/agent-a1.jsonl'), `\n${[uso('u1', 'Bash'), volta('u1', aviso('bmeu')), uso('u2', 'Read'), volta('u2', aviso('blido'))].join('\n')}\n`);
  assert.equal(pre('Read', { file_path: fundo('s', 'bmeu') }, 'a1'), undefined);
  assert.equal(pre('Write', { file_path: fundo('s', 'bmeu'), content: 'x' }, 'a1').permissionDecision, 'deny');
  for (const [s, id] of [['s', 'boutro'], ['s', 'blido'], ['outra', 'bmeu']]) assert.match(pre('Read', { file_path: fundo(s, id) }, 'a1').permissionDecisionReason, /fora de/, `${s}/${id}`);

  c.hook({ ...base, hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'programador', last_assistant_message: 'FEITO: x\nANOTAR: bug: emitir aceita CFOP vazio' });
  assert.match(ler(path.join(p.raiz, '.kit/fila/aprendizados.jsonl')), /CFOP vazio/);

  fs.writeFileSync(path.join(p.raiz, '.kit/estado.lock'), '');
  fs.utimesSync(path.join(p.raiz, '.kit/estado.lock'), new Date(Date.now() + 60e3), new Date(Date.now() + 60e3));
  assert.match(pre('Read', { file_path: path.join(p.raiz, 'src/cte.mjs') }, 'a1').permissionDecisionReason, /erro interno/);
  assert.match(ler(path.join(p.raiz, '.kit/erros.log')), /ocupado/);
});

test('hook do Claude: relatório entregue por SubagentHandback vale como resposta', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar', '--ia', 'claude');
  const base = { cwd: p.raiz, session_id: 's1', transcript_path: c.p('t.jsonl') };
  fs.mkdirSync(c.p('t/subagents'), { recursive: true });
  const linha = (type, content) => JSON.stringify({ type, message: { content } });
  const entrega = (message) => [linha('assistant', [{ type: 'tool_use', name: 'SubagentHandback', input: { message } }]), linha('user', [{ type: 'tool_result', content: 'ok' }])];
  const parar = (id, linhas, extra = {}) => {
    const pedido = c.hook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'revisor', prompt: 'TASK: T-012' } }).hookSpecificOutput.updatedInput.prompt;
    fs.writeFileSync(c.p(`t/subagents/agent-${id}.jsonl`), [linha('user', pedido), ...linhas].join('\n'));
    return c.hook({ ...base, hook_event_name: 'SubagentStop', agent_id: id, agent_type: 'revisor', ...extra });
  };
  const veredito = () => JSON.parse(ler(path.join(p.raiz, '.kit/estado.json'))).vereditos['T-012']?.revisor?.veredito;

  // Claude Code 2.1.352 no modo auto: o evento vem sem last_assistant_message.
  assert.equal(parar('h1', entrega('ok\nANOTAR: bug: emitir aceita CFOP vazio\nVEREDITO: APROVADO')), null);
  assert.equal(veredito(), 'APROVADO');
  assert.match(ler(path.join(p.raiz, '.kit/fila/aprendizados.jsonl')), /CFOP vazio/);
  // Só volta ao revisor depois de aprovada se houve edição.
  c.hook({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.raiz, 'src/cte.mjs') } });
  // Relatório de antes de um pedido novo não responde a ele.
  assert.equal(parar('h2', [...entrega('VEREDITO: REPROVADO'), linha('user', 'confira de novo')], { last_assistant_message: 'conferi' }).decision, 'block');
  assert.equal(veredito(), 'APROVADO');
  // Versão que repete o relatório: a sugestão não conta duas vezes.
  const texto = 'ANOTAR: kit: liberar o changelog ao revisor\nVEREDITO: REPROVADO';
  assert.equal(parar('h3', entrega(texto), { last_assistant_message: texto }), null);
  assert.equal(veredito(), 'REPROVADO');
  assert.match(c.rodar(p.raiz, 'melhorias').stdout, /sugestao · 1x/);
});

test('hook do Claude: suíte roda ao encerrar só quando precisa, e falha segura o encerramento uma vez', (t) => {
  const c = casa(t);
  const p = projeto({ arquivos: { 'ok.js': 'console.log("QUEBROU"); process.exit(1)' }, config: { comandos: { test: 'node ok.js' } } });
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar');
  const parar = (extra) => c.hook({ cwd: p.raiz, hook_event_name: 'Stop', background_tasks: [], ...extra });
  assert.equal(parar(), null);
  c.hook({ cwd: p.raiz, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(p.raiz, 'src/cte.mjs') } });
  assert.equal(parar({ background_tasks: [{ status: 'running' }] }), null);
  const r = parar();
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /QUEBROU/);
  assert.equal(parar(), null);
});

test('ao encerrar com código editado sem build, o kit manda rodar compilar direto (e bloqueia subagente construtor), no Claude e no Antigravity', (t) => {
  const c = casa(t);
  const p = projeto({ arquivos: { 'ok.js': '' }, config: { comandos: { test: 'node ok.js', build: 'node ok.js' } } });
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar');
  const f = path.join(p.raiz, 'src/cte.mjs');
  const h = (evento, extra) => c.hook({ cwd: p.raiz, session_id: 'A', hook_event_name: evento, ...extra });
  h('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: f } });
  const r = h('Stop');
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /compilar/);
  assert.match(r.systemMessage, /Testes: PASSOU/);
  assert.equal(h('Stop'), null);
  // Delegar ao subagente construtor é barrado pelo kit, orientando rodar compilar direto.
  const negC = h('PreToolUse', { tool_name: 'Agent', tool_input: { subagent_type: 'construtor', prompt: 'Compile.' } }).hookSpecificOutput;
  assert.equal(negC.permissionDecision, 'deny');
  assert.match(negC.permissionDecisionReason, /construtor não usa mais subagente LLM[\s\S]*compilar/);
  assert.match(c.rodar(p.raiz, 'compilar').tudo, /Build: PASSOU/);
  assert.equal(JSON.parse(ler(path.join(p.raiz, '.kit/estado.json'))).build.status, 'PASSOU');

  const agy = (extra) => c.hookAgy({ cwd: p.raiz, conversationId: 'conv', workspacePaths: [p.raiz], ...extra });
  agy({ hookEventName: 'PostToolUse', toolCall: { name: 'edit_file', args: { Path: f } } });
  const parar = () => agy({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false });
  const s = parar();
  assert.equal(s.decision, 'continue');
  assert.match(s.reason, /compilar/);
  assert.deepEqual(parar(), { decision: 'allow' });
});

test('hook do Claude: falha não segura outra sessão, veredito ausente é cobrado uma vez e worktree da sessão vale', (t) => {
  const c = casa(t);
  const p = projeto({ git: true, arquivos: { 'ok.js': 'process.exit(1)' }, config: { comandos: { test: 'node ok.js' } } });
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar', '--ia', 'claude');
  const h = (session_id, evento, extra) => c.hook({ cwd: p.raiz, session_id, hook_event_name: evento, ...extra });
  h('A', 'PostToolUse', { tool_name: 'Edit', tool_input: { file_path: path.join(p.raiz, 'src/cte.mjs') } });
  assert.equal(h('B', 'Stop'), null);
  assert.equal(h('A', 'Stop').decision, 'block');
  assert.equal(h('A', 'Stop'), null);

  const d = h('A', 'PreToolUse', { tool_name: 'Agent', tool_input: { subagent_type: 'revisor', prompt: 'TASK: T-012' } }).hookSpecificOutput;
  const tr = c.p('r1.jsonl');
  fs.writeFileSync(tr, JSON.stringify({ message: { content: d.updatedInput.prompt } }));
  const fim = (texto, extra) => h('A', 'SubagentStop', { agent_id: 'r1', agent_type: 'revisor', agent_transcript_path: tr, last_assistant_message: texto, ...extra });
  assert.match(fim('Tudo certo.').reason, /faltou o veredito/);
  assert.equal(fim('Tudo certo.', { stop_hook_active: true }), null);
  assert.equal(fim('VEREDITO: APROVADO'), null);
  assert.equal(JSON.parse(ler(path.join(p.raiz, '.kit/estado.json'))).vereditos['T-012'].revisor.veredito, 'APROVADO');

  // Verificador como subagente LLM é bloqueado; verificação roda direto via CLI `verificar`.
  const negV = h('A', 'PreToolUse', { tool_name: 'Agent', tool_input: { subagent_type: 'verificador', prompt: 'TASK: T-012' } }).hookSpecificOutput;
  assert.equal(negV.permissionDecision, 'deny');
  assert.match(negV.permissionDecisionReason, /verificador não usa mais subagente LLM[\s\S]*verificar T-012/);
  const verCli = c.rodar(p.raiz, 'verificar', 'T-012');
  assert.equal(verCli.status, 1);
  assert.match(verCli.stdout, /VEREDITO: REPROVADO/);
  assert.equal(JSON.parse(ler(path.join(p.raiz, '.kit/estado.json'))).vereditos['T-012'].verificador.veredito, 'REPROVADO');

  // CLAUDE_PROJECT_DIR no checkout principal, sessão numa worktree: o planejador lê e escreve na worktree.
  const wt = path.join(p.raiz, '.claude/worktrees/x');
  spawnSync('git', ['-C', p.raiz, 'worktree', 'add', '-q', '-b', 'x', wt], { windowsHide: true });
  const naWt = (extra) => JSON.parse(spawnSync(process.execPath, [c.p('.kit-agentes/adaptadores/claude/hook.mjs')], { env: { ...process.env, KIT_CASA: c.dir, CLAUDE_PROJECT_DIR: p.raiz }, input: JSON.stringify({ cwd: wt, session_id: 'W', hook_event_name: 'PreToolUse', ...extra }), encoding: 'utf8', windowsHide: true }).stdout || 'null');
  const pl = naWt({ tool_name: 'Agent', tool_input: { subagent_type: 'planejador', prompt: 'planeje' } }).hookSpecificOutput.updatedInput.prompt;
  const tp = c.p('p1.jsonl');
  fs.writeFileSync(tp, JSON.stringify({ message: { content: pl } }));
  assert.equal(naWt({ tool_name: 'Write', tool_input: { file_path: path.join(wt, 'docs/planos/novo.md'), content: 'x' }, agent_id: 'p1', agent_type: 'planejador', agent_transcript_path: tp }), null);
});

test('cli: aprendizados aprova e descarta pela mesma lista', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  p.nota('Kit/Projetos/Loja/PENDENTES.md', `# Pendentes\n\n${['A', 'B', 'C', 'D'].map((x) => `## Item ${x}\nTIPO: falha\nCAUSA: causa confirmada do item ${x}\n`).join('\n')}`);
  assert.match(c.rodar(p.raiz, 'aprendizados', 'aprovar', '1,9').tudo, /ERRO: use/);
  const r = c.rodar(p.raiz, 'aprendizados', 'aprovar', '1,3', 'descartar', '2').tudo;
  assert.match(r, /2 aprovado[\s\S]*1 descartado[\s\S]*Pendentes: 1[\s\S]*Item D/);
  assert.doesNotMatch(r, /Item B/);
});

test('hook do Claude: fora de projeto com kit, só proteções gerais', (t) => {
  const c = casa(t);
  c.rodar(c.dir, 'instalar');
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'semkit-'));
  t.after(() => fs.rmSync(fora, { recursive: true, force: true }));
  fs.writeFileSync(path.join(fora, 'g.log'), 'x\n'.repeat(40000));
  const pre = (tool_name, tool_input, extra) => c.hook({ cwd: fora, hook_event_name: 'PreToolUse', tool_name, tool_input, ...extra })?.hookSpecificOutput;
  assert.equal(pre('Agent', { subagent_type: 'Explore', prompt: 'x' }), undefined);
  assert.match(pre('Read', { file_path: path.join(fora, 'g.log') }).permissionDecisionReason, /leitor/);
  assert.equal(pre('Read', { file_path: path.join(fora, 'g.log') }, { agent_id: 'x', agent_type: 'leitor' }), undefined);
  assert.match(pre('Bash', { command: 'rm -rf x' }).permissionDecisionReason, /perigoso/);
  assert.equal(c.hook({ cwd: fora, hook_event_name: 'SessionStart' }), null);
  assert.deepEqual(fs.readdirSync(fora), ['g.log']);
});

test('migrar: cria o config novo a partir do antigo sem mexer no resto', (t) => {
  const c = casa(t);
  const p = projeto({ arquivos: { '.kit/config.json': null, '.claude/sdd.json': '{"docsDir":"docs","test":"npm test"}' } });
  t.after(p.fim);
  const antes = arvore(p.raiz);
  assert.match(c.rodar(p.raiz, 'migrar', '--simular').tudo, /SIMULAÇÃO/);
  assert.deepEqual(arvore(p.raiz), antes);
  assert.equal(c.rodar(p.raiz, 'migrar').status, 0);
  assert.equal(JSON.parse(ler(path.join(p.raiz, '.kit/config.json'))).comandos.test, 'npm test');
  assert.ok(fs.existsSync(path.join(p.raiz, '.claude/sdd.json')));
  assert.match(c.rodar(p.raiz, 'migrar').tudo, /já está/);
});

test('cli: pendencias e rodar --simular funcionam ponta a ponta', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  assert.match(c.rodar(p.raiz, 'pendencias').tudo, /Nenhuma decisão crítica/);
  assert.match(c.rodar(p.raiz, 'rodar', '--simular', '--ia', 'antigravity', '--esforco', 'low').tudo, /SIMULAÇÃO \(antigravity\): próximo lote = T-012/);
  assert.match(c.rodar(p.raiz, 'rodar', '--simular', '--ia', 'claude', '--esforco', 'turbo').tudo, /ERRO: --esforco em claude aceita/);
  assert.match(c.rodar(p.raiz, 'pendencias', 'registrar', 'T-012', 'muda contrato público', 'manter campo antigo').tudo, /T-012: decisão crítica registrada/);
  assert.match(c.rodar(p.raiz, 'pendencias').tudo, /T-012.*muda contrato público[\s\S]*manter campo antigo/);
  assert.match(c.rodar(p.raiz, 'rodar', '--simular', '--ia', 'antigravity').tudo, /nenhuma task pronta.*T-012/);
  assert.match(c.rodar(p.raiz, 'pendencias', 'resolver', 'T-012').tudo, /1 pendência\(s\) resolvida\(s\)/);
});

test('cli: conhecimento salva, busca, protege nota editada e funciona em pasta sem kit', (t) => {
  const c = casa(t);
  const cofre = c.p('Meu Vault');
  const nova = c.p('projetos', 'loja');
  fs.mkdirSync(cofre);
  fs.mkdirSync(path.join(nova, '.kit/fila'), { recursive: true });
  const sem = c.rodar(nova, 'conhecimento', 'listar');
  assert.equal(sem.status, 0);
  assert.match(sem.tudo, /SEM VAULT: nenhum vault/);
  assert.match(c.rodar(nova, 'conhecimento', 'buscar', 'x').tudo, /ERRO: nenhum vault/);
  assert.match(c.rodar(nova, 'conhecimento', 'vault', c.p('nao-existe')).tudo, /não existe/);
  assert.equal(c.rodar(nova, 'conhecimento', 'vault', cofre).status, 0);

  const rascunho = path.join(nova, '.kit/fila/nota.md');
  fs.writeFileSync(rascunho, 'API de pagamentos v3.\n\n## Estorno parcial\nPrazo de 90 dias. token: abc123secreto\n');
  const s = c.rodar(nova, 'conhecimento', 'salvar', 'API: Pagamentos', '.kit/fila/nota.md', '--fonte', 'https://x.test/doc');
  assert.match(s.tudo, /salvo no Obsidian: Kit\/Projetos\/loja\/Documentos\/API Pagamentos\.md/);
  assert.equal(fs.existsSync(path.join(nova, '.kit')), false);
  const f = path.join(cofre, 'Kit/Projetos/loja/Documentos/API Pagamentos.md');
  assert.match(ler(f), /^---\ntipo: "documento"[\s\S]*fonte: "https:\/\/x\.test\/doc"/);
  assert.doesNotMatch(ler(f), /abc123/);
  assert.match(c.rodar(nova, 'conhecimento', 'buscar', 'estorno').tudo, /90 dias[\s\S]*NOTA: Kit\/Projetos\/loja/);

  // Outra pasta: só com --todos. Arquivo do usuário não é apagado; nota existente não é trocada sem --atualizar.
  assert.match(c.rodar(c.p('projetos'), 'conhecimento', 'buscar', 'estorno').tudo, /Nada no Obsidian/);
  assert.match(c.rodar(c.p('projetos'), 'conhecimento', 'buscar', 'estorno', '--todos').tudo, /90 dias/);
  fs.writeFileSync(f, ler(f).replace('---\ntipo', '---\nminha: propriedade\ntipo'));
  const meu = path.join(nova, 'meu.md');
  fs.writeFileSync(meu, '## Estorno parcial\nPrazo de 120 dias corridos, contados da venda.\n');
  assert.match(c.rodar(nova, 'conhecimento', 'salvar', 'API: Pagamentos', 'meu.md').tudo, /já existe/);
  assert.match(ler(f), /90 dias/);
  assert.equal(c.rodar(nova, 'conhecimento', 'salvar', 'API: Pagamentos', 'meu.md', '--atualizar').status, 0);
  assert.match(ler(f), /minha: propriedade[\s\S]*x\.test[\s\S]*atualizado[\s\S]*120 dias/);
  assert.ok(fs.existsSync(meu));
  assert.match(c.rodar(nova, 'conhecimento', 'ler', 'Kit/Projetos/loja/Documentos/API Pagamentos.md').tudo, /120 dias/);
  assert.match(c.rodar(nova, 'conhecimento', 'ler', '../../segredo.md').tudo, /não encontrada/);

  assert.equal(c.rodar(nova, 'conhecimento', 'salvar', '../../fora', 'meu.md', '--projeto', '../..x').status, 0);
  assert.ok(fs.existsSync(path.join(cofre, 'Kit/Projetos/x/Documentos/fora.md')));
});

test('melhorias: hook coleta bloqueio, erro, falta de veredito e sugestão; cli agrupa, anota e resolve', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar', '--ia', 'claude');
  c.rodar(p.raiz, 'doutor');
  assert.match(c.rodar(p.raiz, 'melhorias').tudo, /Nenhuma falha/); // o teste do doutor não conta como bloqueio

  const base = { cwd: p.raiz, session_id: 's1', transcript_path: c.p('t.jsonl') };
  const pre = (tool_name, tool_input, agent_id) => c.hook({ ...base, hook_event_name: 'PreToolUse', tool_name, tool_input, agent_id, agent_type: agent_id && 'revisor' })?.hookSpecificOutput;
  assert.equal(pre('Bash', { command: 'git add .' }).permissionDecision, 'deny');
  assert.equal(pre('Bash', { command: 'echo CHAVE=valorsecreto > .env' }).permissionDecision, 'deny');
  const d = pre('Agent', { subagent_type: 'revisor', prompt: 'TASK: T-012' });
  fs.mkdirSync(c.p('t/subagents'), { recursive: true });
  fs.writeFileSync(c.p('t/subagents/agent-r1.jsonl'), JSON.stringify({ message: { content: d.updatedInput.prompt } }));
  pre('Write', { file_path: path.join(p.raiz, 'src/outro.mjs'), content: '' }, 'r1');
  pre('Write', { file_path: path.join(p.raiz, 'src/novo/b.mjs'), content: '' }, 'r1');
  const fim = c.hook({ ...base, hook_event_name: 'SubagentStop', agent_id: 'r1', agent_type: 'revisor', last_assistant_message: 'ok\nANOTAR: kit: revisor deveria ler o changelog; liberar\nANOTAR: bug: emitir aceita CFOP vazio' });
  assert.equal(fim.decision, 'block');
  const fila = ler(path.join(p.raiz, '.kit/fila/aprendizados.jsonl'));
  assert.match(fila, /CFOP vazio/);
  assert.doesNotMatch(fila, /changelog/);
  const trava = path.join(p.raiz, '.kit/estado.lock');
  fs.writeFileSync(trava, '');
  fs.utimesSync(trava, new Date(Date.now() + 60e3), new Date(Date.now() + 60e3));
  pre('Read', { file_path: path.join(p.raiz, 'src/cte.mjs') }, 'r1');
  fs.rmSync(trava);

  assert.equal(c.rodar(c.dir, 'melhorias', 'anotar', 'mostrar tempo estimado').status, 0);
  const lista = c.rodar(p.raiz, 'melhorias').stdout;
  assert.match(lista, /erro · 1x[^\n]*claude[^\n]*\n {2}PreToolUse Read: estado ocupado/);
  assert.match(lista, /sugestao · 1x[^\n]*revisor[^\n]*\n {2}revisor deveria ler/);
  assert.match(lista, /mostrar tempo estimado/);
  assert.match(lista, /sem veredito · 1x/);
  assert.match(lista, /bloqueio · 2x[^\n]*\n[^\n]*revisor não altera arquivos/); // dois arquivos, um problema
  assert.match(lista, /git add em massa[^\n]*\n {2}em: git add \./);
  assert.match(lista, /comando toca arquivo de segredo/);
  assert.doesNotMatch(lista, /valorsecreto/);
  assert.match(c.rodar(p.raiz, 'andamento').tudo, /sugestões sobre o kit: \d/);

  const codigo = lista.match(/\[(\w{6})\] bloqueio · 2x/)[1];
  assert.match(c.rodar(p.raiz, 'melhorias', 'resolver', 'zzzzzz').tudo, /ERRO: não está na lista/);
  assert.match(c.rodar(p.raiz, 'melhorias', 'resolver', codigo).tudo, /1 tirado/);
  const depois = c.rodar(p.raiz, 'melhorias').stdout;
  assert.doesNotMatch(depois, /revisor não altera arquivos/);
  assert.match(depois, /mostrar tempo estimado/);
  pre('Write', { file_path: path.join(p.raiz, 'src/outro.mjs'), content: '' }, 'r1');
  assert.match(c.rodar(p.raiz, 'melhorias').stdout, /^\[\w{6}\] VOLTOU \(corrigido em [^\n]*kit \d[^\n]* instalado em /);
  assert.match(c.rodar(p.raiz, 'custo').stdout, /POR TASK[\s\S]*T-012 · 0 reprovação[\s\S]*POR AGENTE[\s\S]*revisor \(claude\) · 1x/);
  assert.match(c.rodar(c.dir, 'custo', '--todos').stdout, /T-012/);
  c.rodar(p.raiz, 'instalar', '--remover');
  assert.ok(fs.existsSync(c.p('.kit-agentes/melhorias.jsonl')));
});

test('cli: --help/-h mostra uso sem executar e opção desconhecida falha', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  for (const a of [['--help'], ['-h']]) {
    const r = c.rodar(p.raiz, ...a);
    assert.equal(r.status, 0, r.tudo);
    assert.match(r.stdout, /^comandos:/);
  }
  for (const flag of ['--help', '-h']) {
    const r = c.rodar(p.raiz, 'publicar', flag);
    assert.equal(r.status, 0, r.tudo);
    assert.match(r.stdout, /uso: publicar/);
  }
  const ruim = c.rodar(p.raiz, 'publicar', '--desconhecida');
  assert.equal(ruim.status, 1);
  assert.match(ruim.tudo, /opção desconhecida em publicar: --desconhecida/);
});

test('disjuntor nos hooks (Claude e Antigravity) e rodadas --zerar', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar');
  // Acumula 10 bloqueios repetidos no hook do Claude para disparar o disjuntor.
  const base = { cwd: p.raiz, session_id: 'sd', transcript_path: c.p('td.jsonl') };
  for (let i = 0; i < 10; i++) {
    c.hook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git add .' } });
  }
  const negCl = c.hook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'programador', prompt: 'TASK: T-012' } })?.hookSpecificOutput;
  assert.equal(negCl.permissionDecision, 'deny');
  assert.match(negCl.permissionDecisionReason, /DISJUNTOR DO KIT ATIVO/);
  assert.match(c.hook({ ...base, hook_event_name: 'SessionStart' }).hookSpecificOutput.additionalContext, /DISJUNTOR DO KIT ATIVO/);

  const negAgy = c.hookAgy({ cwd: p.raiz, conversationId: 'cd', workspacePaths: [p.raiz], hookEventName: 'PreToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: 'programador', Prompt: 'TASK: T-012' } } });
  assert.equal(negAgy.decision, 'deny');
  assert.match(negAgy.reason, /DISJUNTOR DO KIT ATIVO/);

  // Resolver a caixa de melhorias libera o disjuntor.
  assert.equal(c.rodar(p.raiz, 'melhorias', 'resolver', 'todas').status, 0);
  const okAgy = c.hookAgy({ cwd: p.raiz, conversationId: 'cd', workspacePaths: [p.raiz], hookEventName: 'PreToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: 'programador', Prompt: 'TASK: T-012' } } });
  assert.equal(okAgy.decision, 'allow');
  // 1ª delegação ao programador é fluxo normal (0 reprocessos); 2ª conta 1 reprocesso; rodadas --zerar limpa.
  const okAgy2 = c.hookAgy({ cwd: p.raiz, conversationId: 'cd', workspacePaths: [p.raiz], hookEventName: 'PreToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: 'programador', Prompt: 'TASK: T-012' } } });
  assert.equal(okAgy2.decision, 'allow');
  const estAntes = JSON.parse(ler(path.join(p.raiz, '.kit/estado.json')));
  assert.equal(estAntes.reprocessos['T-012'], 1);
  assert.equal(c.rodar(p.raiz, 'rodadas', 'T-012', '--zerar').status, 0);
  const estDepois = JSON.parse(ler(path.join(p.raiz, '.kit/estado.json')));
  assert.equal(estDepois.reprocessos['T-012'], undefined);
});

test('hook do Antigravity: devolve aviso no PostToolUse e cobra VEREDITO ausente uma única vez', (t) => {
  const c = casa(t);
  const p = projeto();
  t.after(p.fim);
  c.rodar(p.raiz, 'instalar', '--ia', 'antigravity');
  const base = { cwd: p.raiz, conversationId: 'conv-main', workspacePaths: [p.raiz] };
  const pre = (name, args, extra = {}) => c.hookAgy({ ...base, hookEventName: 'PreToolUse', toolCall: { name, args }, ...extra });

  // Documento acima de 400 linhas devolve aviso no PostToolUse.
  const docGrande = path.join(p.raiz, 'docs/grande.md');
  fs.writeFileSync(docGrande, `${Array.from({ length: 410 }, (_, i) => `linha ${i}`).join('\n')}\n`);
  const postAviso = c.hookAgy({ ...base, hookEventName: 'PostToolUse', toolCall: { name: 'edit_file', args: { Path: docGrande } }, result: 'editado' });
  assert.equal(postAviso.injectSteps, undefined);
  assert.match(postAviso.overwriteResult || '', /^editado\n\n\[kit\] .*410 linhas/s);

  // Revisor que encerra sem VEREDITO é cobrado uma vez e não entra em loop na segunda.
  const dRev = pre('invoke_subagent', { TypeName: 'revisor', Role: 'Code Reviewer', Prompt: 'TASK: T-012' });
  const revExtra = { conversationId: 'conv-rev-sem', lastUserInput: dRev.overwrite.Prompt };
  assert.deepEqual(pre('read_file', { Path: path.join(p.raiz, 'src/cte.mjs') }, revExtra), {});
  const trSem = c.p('rev-sem.jsonl');
  fs.writeFileSync(trSem, `${JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Conferi tudo e parece certo.' })}\n`);
  const primeiroStop = c.hookAgy({ ...base, conversationId: 'conv-rev-sem', transcriptPath: trSem, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' });
  assert.equal(primeiroStop.decision, 'continue');
  assert.match(primeiroStop.reason, /faltou o veredito/);
  assert.match(c.rodar(p.raiz, 'melhorias').stdout, /sem veredito/);
  const segundoStop = c.hookAgy({ ...base, conversationId: 'conv-rev-sem', transcriptPath: trSem, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' });
  assert.deepEqual(segundoStop, { decision: 'allow' });
});
