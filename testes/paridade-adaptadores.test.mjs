// Os mesmos cenários nos hooks do Claude e do Antigravity: a trava é do núcleo e não pode depender da IA.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { projeto } from './apoio.mjs';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { tratar as tratarClaude } from '../adaptadores/claude/hook.mjs';
import { lerEstado } from '../nucleo/estado.mjs';
import { listarMelhorias } from '../nucleo/melhorias.mjs';

// tratar() roda neste processo: variáveis da sessão que chamou a suíte não podem apontar para outro projeto.
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.KIT_SEM_REGISTRO;

const MARCA = /\[kit:[0-9a-f]{8}\]/;

// Cada adaptador traduz as mesmas operações e devolve { negado, motivo, prompt }.
function claude(raiz) {
  const base = { cwd: raiz, session_id: 'sessao', transcript_path: path.join(raiz, '.kit/transcricoes/t.jsonl') };
  const transcricao = (id) => path.join(raiz, `.kit/transcricoes/t/subagents/agent-${id}.jsonl`);
  const quem = (sub) => (sub ? { agent_id: sub.id, agent_type: sub.agente } : {});
  const pre = (tool_name, tool_input, sub) => {
    const s = tratarClaude({ ...base, ...quem(sub), hook_event_name: 'PreToolUse', tool_name, tool_input })?.hookSpecificOutput;
    return { negado: s?.permissionDecision === 'deny', motivo: s?.permissionDecisionReason || '', prompt: s?.updatedInput?.prompt };
  };
  return {
    shell: (command, sub) => pre('Bash', { command }, sub),
    ler: (f, sub) => pre('Read', { file_path: path.join(raiz, f) }, sub),
    criar: (f, sub) => pre('Write', { file_path: path.join(raiz, f), content: 'x' }, sub),
    editar: (f, sub) => pre('Edit', { file_path: path.join(raiz, f), old_string: 'a', new_string: 'b' }, sub),
    delegar: (agente, prompt) => pre('Agent', { subagent_type: agente, prompt }),
    abrir(id, agente, prompt) {
      fs.mkdirSync(path.dirname(transcricao(id)), { recursive: true });
      fs.writeFileSync(transcricao(id), `${JSON.stringify({ type: 'user', message: { content: prompt } })}\n`);
      return { id, agente };
    },
    encerrar(sub, texto) {
      const r = tratarClaude({ ...base, ...quem(sub), hook_event_name: 'SubagentStop', last_assistant_message: texto });
      return { cobrado: r?.decision === 'block' };
    },
    depoisDoShell: (command, codigo) => tratarClaude({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { exitCode: codigo, stdout: 'saida' } }),
  };
}

function antigravity(raiz) {
  const base = { cwd: raiz, workspacePaths: [raiz], conversationId: 'conversa' };
  const quem = (sub) => (sub ? { conversationId: sub.id, lastUserInput: sub.prompt } : {});
  const pre = (name, args, sub) => {
    const r = tratarAgy({ ...base, ...quem(sub), hookEventName: 'PreToolUse', toolCall: { name, args } });
    return { negado: r?.decision === 'deny', motivo: r?.reason || '', prompt: r?.overwrite?.Prompt };
  };
  return {
    shell: (CommandLine, sub) => pre('run_command', { CommandLine }, sub),
    ler: (f, sub) => pre('read_file', { Path: path.join(raiz, f) }, sub),
    criar: (f, sub) => pre('write_file', { Path: path.join(raiz, f), Content: 'x' }, sub),
    editar: (f, sub) => pre('edit_file', { Path: path.join(raiz, f) }, sub),
    delegar: (agente, prompt) => pre('invoke_subagent', { TypeName: agente, Prompt: prompt }),
    abrir: (id, agente, prompt) => ({ id, agente, prompt }),
    encerrar(sub, texto) {
      const r = tratarAgy({ ...base, ...quem(sub), hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', lastAssistantMessage: texto });
      return { cobrado: r?.decision === 'continue' };
    },
    depoisDoShell: (CommandLine, codigo) => tratarAgy({ ...base, hookEventName: 'PostToolUse', toolCall: { name: 'run_command', args: { CommandLine } }, result: `Command exited with code ${codigo}\nsaida` }),
  };
}

for (const [ia, adaptador] of Object.entries({ claude, antigravity })) {
  const montarCenario = (t, opcoes) => {
    const p = projeto(opcoes);
    t.after(p.fim);
    return { p, h: adaptador(p.raiz) };
  };
  // Delega e vincula: o subagente só existe para o kit pela marca do pacote.
  const subagente = (h, id, agente) => {
    const d = h.delegar(agente, 'TASK: T-012');
    assert.equal(d.negado, false, d.motivo);
    return h.abrir(id, agente, d.prompt);
  };

  test(`paridade ${ia}: comando perigoso é bloqueado e o comum passa`, (t) => {
    const { h } = montarCenario(t);
    for (const c of ['rm -rf src', 'Remove-Item -Recurse -Force src']) {
      const r = h.shell(c);
      assert.equal(r.negado, true, c);
      assert.match(r.motivo, /perigoso/, c);
    }
    assert.equal(h.shell('git status').negado, false);
  });

  test(`paridade ${ia}: .env não é lido nem por ferramenta nem por shell`, (t) => {
    const { h } = montarCenario(t);
    assert.match(h.ler('.env').motivo, /segredo/);
    for (const c of ['cat .env', 'Get-Content .env']) {
      const r = h.shell(c);
      assert.equal(r.negado, true, c);
      assert.match(r.motivo, /segredo/, c);
    }
    assert.equal(h.ler('src/cte.mjs').negado, false);
  });

  test(`paridade ${ia}: delegação válida leva marca e pacote; programador sem TASK é negado`, (t) => {
    const { h } = montarCenario(t);
    const ok = h.delegar('programador', 'TASK: T-012');
    assert.equal(ok.negado, false, ok.motivo);
    assert.match(ok.prompt, MARCA);
    assert.match(ok.prompt, /# TASK\n### T-012/);
    assert.match(ok.prompt, /# COMANDOS PERMITIDOS/);
    const sem = h.delegar('programador', 'implemente a validação');
    assert.equal(sem.negado, true);
    assert.match(sem.motivo, /TASK:/);
  });

  test(`paridade ${ia}: subagente vinculado fica no escopo e não edita teste em risco alto`, (t) => {
    const { p, h } = montarCenario(t);
    const sub = subagente(h, 'sub-1', 'programador');
    const leitura = h.ler('src/cte.mjs', sub);
    assert.equal(leitura.negado, false, leitura.motivo);
    assert.equal(lerEstado(p.raiz).agentes['sub-1']?.task, 'T-012');
    assert.equal(h.criar('src/cfop.mjs', sub).negado, false);
    for (const r of [h.criar('src/novo.mjs', sub), h.editar('src/cte.mjs', sub)]) {
      assert.equal(r.negado, true);
      assert.match(r.motivo, /fora de ARQ/);
    }
    for (const r of [h.criar('tests/cfop.test.mjs', sub), h.editar('tests/cfop.test.mjs', sub)]) {
      assert.equal(r.negado, true);
      assert.match(r.motivo, /programador não altera teste/);
    }
    assert.equal(h.ler('.env', sub).negado, true);
    assert.equal(h.shell('rm -rf src', sub).negado, true);
  });

  test(`paridade ${ia}: encerramento grava o veredito e colhe ANOTAR: kit:`, (t) => {
    const { p, h } = montarCenario(t);
    const sub = subagente(h, 'rev-1', 'revisor');
    assert.equal(h.ler('src/cte.mjs', sub).negado, false);
    // Sem veredito nada é gravado: o revisor é cobrado.
    assert.equal(h.encerrar(sub, 'Tudo certo.').cobrado, true);
    assert.equal(lerEstado(p.raiz).vereditos?.['T-012']?.revisor, undefined);
    assert.equal(h.encerrar(sub, 'Conferido.\nANOTAR: kit: liberar changelog ao revisor\nVEREDITO: APROVADO').cobrado, false);
    assert.equal(lerEstado(p.raiz).vereditos['T-012']?.revisor?.veredito, 'APROVADO');
    const sugestoes = listarMelhorias({ projeto: path.basename(p.raiz) }).filter((x) => x.tipo === 'sugestao');
    assert.equal(sugestoes.length, 1);
    assert.match(sugestoes[0].texto, /liberar changelog ao revisor/);
  });

  test(`paridade ${ia}: comando de teste com exit 0 grava prova; exit 1 não grava`, (t) => {
    const { p, h } = montarCenario(t, { git: true });
    const prova = () => lerEstado(p.raiz).testes;
    const antes = JSON.stringify(prova());
    h.depoisDoShell('npm test', 1);
    assert.equal(JSON.stringify(prova()), antes, 'exit 1 não é prova');
    h.depoisDoShell('git status', 0);
    assert.equal(JSON.stringify(prova()), antes, 'outro comando não é prova');
    h.depoisDoShell('npm test', 0);
    assert.equal(prova()?.status, 'PASSOU', JSON.stringify(lerEstado(p.raiz)));
  });
}
