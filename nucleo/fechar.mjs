// Fechamento composto de lote (sem LLM): integra worktrees, checa diff, compila (reaproveitando prova), verifica, conclui, processa aprendizados, arquiva e opcionalmente commita/publica.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { concluir } from './andamento.mjs';
import { lerFila, processarFila } from './aprendizados.mjs';
import { arquivar, candidatos } from './arquivo.mjs';
import { comandoBuild } from './build.mjs';
import { barras, casa, temGit } from './caminhos.mjs';
import { quemAtende } from './config.mjs';
import { revisorAprovou } from './despacho.mjs';
import { lerEstado } from './estado.mjs';
import { integrar, pastaDe } from './paralelo.mjs';
import { publicar } from './publicar.mjs';
import { checarDiff } from './revisao-rapida.mjs';
import { ehSegredo } from './seguranca.mjs';
import { acharTask, direta, prontas } from './tarefas.mjs';
import { executarBuildDireto, executarVerificacaoDireta } from './verificar.mjs';

function git(raiz, ...a) {
  // Só o fim: o espaço inicial do "git status --porcelain" (" M a.mjs") faz parte do dado.
  return execFileSync('git', ['-C', raiz, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trimEnd();
}

function arquivosParaCommit(cfg, tasks) {
  const status = git(cfg.raiz, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all').split('\0').filter(Boolean);
  const permitidos = tasks.flatMap((t) => t.escrita.map((a) => a.caminho));
  const selecionados = [];
  const paraAdd = [];
  const ignorados = [];
  for (const linha of status) {
    const xy = linha.slice(0, 2);
    const f = barras(linha.slice(3));
    if (ehSegredo(f) || /^\.(kit|worktrees|claude|opencode|agents)\//.test(f)) continue;
    const noEscopo = permitidos.some((p) => casa(p, f)) || casa(cfg.docsDir, f);
    if (noEscopo) {
      selecionados.push(f);
      // Arquivo já removido e staged (ex.: git mv do arquivar) não existe mais no disco nem no índice.
      if (xy[1] !== ' ' || fs.existsSync(path.join(cfg.raiz, f))) paraAdd.push(f);
    } else {
      ignorados.push(f);
    }
  }
  return { selecionados: [...new Set(selecionados)], paraAdd: [...new Set(paraAdd)], ignorados: [...new Set(ignorados)] };
}

export function fecharLote(cfg, {
  ids = [],
  cobertura = false,
  commitMsg = '',
  publicarTitulo = '',
  semCommits = false,
  forcarBuild = false,
  forcarSuite = false,
  sessao = null,
  cli = 'kit',
  log = () => {},
} = {}) {
  const alvosIds = ids.length ? [...new Set(ids)] : prontas(cfg).map((t) => t.id);
  if (!alvosIds.length) throw new Error('nenhuma task informada nem pronta para fechar');

  const tasks = alvosIds.map((tid) => {
    const t = acharTask(cfg, tid);
    if (!t) throw new Error(`${tid} não existe em ${cfg.docsDir}/`);
    return t;
  });

  const linhas = [];
  const integradas = [];
  const precisamRevisor = [];
  const estadoInicial = lerEstado(cfg.principal);

  // 1) Checagem determinística de diff e integração de worktrees (quando houver).
  for (const t of tasks) {
    const wt = pastaDe(cfg, t.id);
    const temWt = fs.existsSync(wt);
    const jaRevisada = revisorAprovou(estadoInicial, t, temWt ? wt : cfg.raiz);
    if (!jaRevisada && !direta(t)) {
      const outrasLote = !temWt && tasks.length > 1 ? tasks.filter((x) => x.id !== t.id).flatMap((x) => x.escrita || []) : [];
      const diff = checarDiff(cfg, { task: t, outrasPermitidas: outrasLote, pasta: temWt ? wt : '' });
      if (!diff.ok) {
        linhas.push(diff.texto);
        return { ok: false, etapaFalhou: 'checar-diff', taskFalhou: t.id, diff, texto: linhas.join('\n') };
      }
      if (diff.precisaRevisorLlm) {
        precisamRevisor.push({ id: t.id, motivo: diff.motivoLlm, pasta: temWt ? wt : '' });
      } else {
        linhas.push(`DIFF (${t.id}): APROVADO SEM LLM (+${diff.linhasAdicionadas}/-${diff.linhasRemovidas}L)`);
      }
    }
  }

  if (precisamRevisor.length) {
    const pastasDistintas = new Set(precisamRevisor.map((x) => x.pasta)).size > 1;
    const variasComPasta = precisamRevisor.length > 1 && precisamRevisor.some((x) => x.pasta);
    if (pastasDistintas || variasComPasta) {
      linhas.push('PRECISA REVISOR LLM (delegue separadamente por worktree/pasta):');
      for (const x of precisamRevisor) {
        const pasta = x.pasta ? ` · PASTA: ${x.pasta}` : '';
        linhas.push(`- TASK: ${x.id}${pasta} (${x.motivo})`);
      }
      linhas.push('Rode `fechar` novamente após APROVADO.');
    } else {
      const listaIds = precisamRevisor.map((x) => x.id).join(', ');
      const motivos = precisamRevisor.map((x) => `${x.id}: ${x.motivo}`).join(' · ');
      const pasta = precisamRevisor[0].pasta ? ` · PASTA: ${precisamRevisor[0].pasta}` : '';
      linhas.push(`PRECISA REVISOR LLM: TASK: ${listaIds}${pasta} (${motivos})`);
      linhas.push('Delegue 1 único agente `revisor` com essas tasks e rode `fechar` novamente após APROVADO.');
    }
    return { ok: false, etapaFalhou: 'revisor', precisamRevisor, texto: linhas.join('\n') };
  }

  for (const t of tasks) {
    const wt = pastaDe(cfg, t.id);
    if (fs.existsSync(wt)) {
      const msg = integrar(cfg, t.id, { sessao });
      integradas.push(t.id);
      linhas.push(`WORKTREE: ${msg}`);
    }
  }

  // 2) Build (reaproveita prova fresca se nada mudou depois).
  let build = null;
  if (comandoBuild(cfg)) {
    build = executarBuildDireto(cfg, {
      taskId: tasks.length === 1 ? tasks[0].id : '',
      sessao,
      reaproveitarProva: !forcarBuild,
      log,
    });
    linhas.push(build.texto);
    if (build.status !== 'PASSOU') {
      return { ok: false, etapaFalhou: 'build', integradas, build, texto: linhas.join('\n') };
    }
  }

  // 3) Verificação (suíte + lint + cobertura + PRONTO; reaproveita prova fresca da suíte).
  const verificar = executarVerificacaoDireta(cfg, {
    taskId: tasks.length === 1 ? tasks[0].id : '',
    cobertura,
    sessao,
    cli,
    reaproveitarProva: !forcarSuite,
    log,
  });
  linhas.push(verificar.texto);
  if (verificar.veredito !== 'APROVADO') {
    return { ok: false, etapaFalhou: 'verificar', integradas, build, verificar, texto: linhas.join('\n') };
  }

  // 4) Concluir cada task do lote.
  const concluidas = [];
  for (const t of tasks) {
    const res = concluir(cfg, t.id);
    concluidas.push(t.id);
    linhas.push(`CONCLUIR: ${res}`);
  }

  // 5) Triagem determinística da fila de aprendizados (sem LLM).
  let aprendizados = null;
  if (lerFila(cfg.principal).length > 0) {
    aprendizados = processarFila(cfg);
    if (aprendizados.erro) linhas.push(`APRENDIZADOS: ${aprendizados.erro}`);
    else linhas.push(`APRENDIZADOS: ${aprendizados.precisaLlm ? `restam ${aprendizados.restantes} item(ns): use ${quemAtende(cfg, 'escriba')}` : `resolvido sem LLM (${aprendizados.pendentes} pendente(s), ${aprendizados.descartados} descartado(s))`}`);
  }

  // 6) Arquivar planos 100% concluídos.
  const arquivados = [];
  for (const cand of candidatos(cfg).filter((c) => !c.pendentes.length)) {
    try {
      const dest = arquivar(cfg, cand.nome);
      arquivados.push({ nome: cand.nome, destino: dest });
      linhas.push(`ARQUIVADO: ${cand.nome} → ${dest}`);
    } catch { /* ignora se já arquivado ou bloqueado */ }
  }

  // 7) Commit explícito (opcional, apenas caminhos de ARQ + docsDir).
  let commit = null;
  let pub = null;
  let erroPublicar = '';
  if (!semCommits && temGit(cfg.raiz)) {
    if (commitMsg) {
      const { selecionados, paraAdd, ignorados } = arquivosParaCommit(cfg, tasks);
      if (selecionados.length) {
        if (paraAdd.length) git(cfg.raiz, 'add', '--', ...paraAdd);
        const ident = (() => {
          try { git(cfg.raiz, 'var', 'GIT_COMMITTER_IDENT'); git(cfg.raiz, 'var', 'GIT_AUTHOR_IDENT'); return []; }
          catch { return ['-c', 'user.name=kit-agentes', '-c', 'user.email=kit-agentes@localhost']; }
        })();
        git(cfg.raiz, ...ident, 'commit', '-m', commitMsg);
        const sha = git(cfg.raiz, 'rev-parse', '--short', 'HEAD');
        commit = { sha, arquivos: selecionados, ignorados };
        linhas.push(`COMMIT: ${sha} (${selecionados.length} arquivo(s): ${selecionados.join(', ')})`);
        if (ignorados.length) linhas.push(`FORA DO COMMIT: ${ignorados.join(', ')}`);
      } else {
        linhas.push('COMMIT: nenhuma alteração pendente no escopo para commitar');
      }
    }
    const tituloPub = publicarTitulo || (commitMsg && cfg.publicarAoConcluir === true ? commitMsg : '');
    if (tituloPub) {
      // A task já foi concluída e commitada: o erro não pode levar junto o relatório do que deu certo.
      try {
        pub = publicar(cfg, { titulo: tituloPub, sessao });
        linhas.push(`PUBLICAR: ${pub}`);
      } catch (e) {
        erroPublicar = e.message;
        linhas.push(`PUBLICAR: FALHOU. ${erroPublicar}\nO resto do fechamento valeu: resolva e rode só \`${cli} publicar "${tituloPub}"\``);
      }
    }
  }

  const prox = prontas(cfg);
  linhas.push(`PRÓXIMAS: ${prox.length ? prox.map((p) => `${p.id} ${p.titulo}`).join(' · ') : 'nenhuma (fila vazia)'}`);

  return {
    ok: !erroPublicar,
    etapaFalhou: erroPublicar ? 'publicar' : null,
    integradas,
    build,
    verificar,
    concluidas,
    aprendizados,
    arquivados,
    commit,
    publicar: pub,
    proximas: prox.map((p) => p.id),
    texto: linhas.join('\n'),
  };
}
