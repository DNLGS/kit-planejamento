#!/usr/bin/env node
// Linha de comando do kit. Usada pelos comandos das IAs e por você no terminal.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { comandoCli, especialidades } from './adaptadores/gerar.mjs';
import { desligarServidor, estadoServidor, IAS, instalar, ligarServidor, pararParaRemover, religarServidor, remover, sincronizar } from './adaptadores/instalador.mjs';
import { conferirModelo, doOpencode, ESFORCOS_ANTIGRAVITY, ESFORCOS_CLAUDE } from './adaptadores/modelos.mjs';
import { analisarMetricas, formatarAnalise } from './nucleo/analisar.mjs';
import { concluir, desfazer, resumo } from './nucleo/andamento.mjs';
import { inspecionarFormato, lerFaixa, normalizarDelphi, trocar } from './nucleo/ansi.mjs';
import { buscar, carregar, formatar, lerFila, lerPendentes, migrar as migrarAprendizados, processarFila, resolverPendentes } from './nucleo/aprendizados.mjs';
import { arquivar, candidatos } from './nucleo/arquivo.mjs';
import { listarProjetos } from './nucleo/atividade.mjs';
import { autocorrigirKit } from './nucleo/autocorrigir.mjs';
import { comandoBuild, compilar } from './nucleo/build.mjs';
import { barras, contarLinhas, lerLista, MAX_LINHAS_MD, mesmo, temGit, temSvn } from './nucleo/caminhos.mjs';
import { gravarConfig, INSTALADO, lerConfig, lerJson, lerPadrao, normalizar, PADRAO, PAPEIS, PAPEIS_SEM_LLM } from './nucleo/config.mjs';
import { acharMarkitdown, converter, limparConvertidos } from './nucleo/converter.mjs';
import { custos } from './nucleo/custo.mjs';
import { custoSessoes } from './nucleo/custo-sessao.mjs';
import { conferir, doKit } from './nucleo/despacho.mjs';
import { buscarHibrido } from './nucleo/embeddings.mjs';
import { atualizar, garantirPasta, zerarRodadas } from './nucleo/estado.mjs';
import { depoisDeEditar, regrasDoLocal } from './nucleo/eventos.mjs';
import { criarGitLocal } from './nucleo/git-local.mjs';
import { LINGUAGENS, montarGuiaLinguagem, normalizarLinguagem } from './nucleo/guia-linguagem.mjs';
import { limpar } from './nucleo/limpar.mjs';
import { ajustarLocal, ambienteDoOllama, definirModeloLocal, destinosAtivos, executarLocal, ligarOllama, modeloDoPapel, modelosAusentes, montarPedidoLocal, statusLocal, statusOllama, usaLocal } from './nucleo/local.mjs';
import { resolverDestinoLocal, statusOpenAI } from './nucleo/provedor-local.mjs';
import { CASOS_BENCHMARK, formatarBenchmark, rodarBenchmark } from './nucleo/benchmark.mjs';
import { cheia, listarMelhorias, registrar, resolverMelhorias } from './nucleo/melhorias.mjs';
import { ativarConhecimentoLocal, definirVault, gravarNota, listarNotas, pastas, semFrente, vault } from './nucleo/obsidian.mjs';
import { iniciarServidorPainel } from './nucleo/painel.mjs';
import { avisoRunner, criar, descartar, integrar, ver } from './nucleo/paralelo.mjs';
import { procurarDireto, usosDe } from './nucleo/procurar.mjs';
import { publicar } from './nucleo/publicar.mjs';
import { checarDiff } from './nucleo/revisao-rapida.mjs';
import { fecharLote } from './nucleo/fechar.mjs';
import { detectarIa, executarSessaoCli, lerPendencias, pausarRodar, registrarPendencia, removerPendencia, rodarFila, verificarIa } from './nucleo/rodar.mjs';
import { iniciarSessaoInterativa } from './nucleo/sessao.mjs';
import { acharTask, impeditivos, listarTasks, prontas, validar } from './nucleo/tarefas.mjs';
import { provaFresca } from './nucleo/vigia.mjs';
import { MINUTOS_CLI, rodarSuite } from './nucleo/testes.mjs';
import { executarBuildDireto, executarVerificacaoDireta } from './nucleo/verificar.mjs';

const [cmd = 'ajuda', ...resto] = process.argv.slice(2);
const COM_VALOR = new Set(['--forcar', '--ia', '--modelo', '--esforco', '--modelos', '--limite', '--minutos', '--minutos-total', '--custo-max', '--tasks-por-sessao', '--fonte', '--projeto', '--auto-aplicar', '--task', '--pasta', '--ler', '--ignorar', '--fallback', '--max-passos', '--porta', '--tentativas', '--rodadas', '--casos', '--opcoes', '--salvar', '--contexto', '--chave-env', '--config', '--platform', '--extra', '--max', '--dias', '--desde', '--commit', '--publicar']);
const OPCOES = {
  analisar: ['--todos', '--projeto', '--dias', '--desde', '--json'],
  compilar: ['--config', '--platform', '--task', '--pasta', '--sem-cache'],
  verificar: ['--pasta', '--cobertura', '--extra', '--sem-cache'],
  'checar-diff': ['--pasta', '--ignorar'],
  fechar: ['--commit', '--publicar', '--cobertura', '--sem-commits', '--sem-cache'],
  procurar: ['--pasta', '--ler', '--max'],
  usos: ['--pasta'],
  formato: ['--corrigir'],
  preparar: [],
  'git-local': ['--simular'],
  concluir: ['--forcar'],
  desfazer: ['--sem-git', '--simular'],
  limpar: ['--simular', '--worktrees', '--temp', '--logs', '--tudo'],
  rodadas: ['--zerar'],
  worktree: ['--sim', '--forcar'],
  conhecimento: ['--todos', '--projeto', '--fonte', '--geral', '--atualizar'],
  melhorias: ['--normal'],
  custo: ['--todos'],
  rodar: ['--ia', '--modelo', '--esforco', '--limite', '--minutos', '--minutos-total', '--custo-max', '--tasks-por-sessao', '--isolado', '--sem-commits', '--simular', '--sem-autocorrigir'],
  planejar: ['--ia', '--modelo', '--esforco', '--simular'],
  novo: ['--ia', '--modelo', '--esforco', '--simular'],
  investigar: ['--ia', '--modelo', '--esforco', '--simular'],
  executar: ['--ia', '--modelo', '--esforco', '--simular'],
  revisar: ['--ia', '--modelo', '--esforco', '--simular'],
  autocorrigir: ['--ia', '--modelo', '--esforco', '--projeto', '--fonte', '--auto-aplicar'],
  local: ['--task', '--pasta', '--ler', '--modelo', '--modelos', '--fallback', '--pensar', '--sem-pensar', '--sem-fallback', '--com-fallback', '--tentativas', '--max-passos', '--no-projeto', '--rodadas', '--casos', '--opcoes', '--salvar', '--listar', '--contexto'],
  painel: ['--porta', '--abrir'],
  servidor: [],
  configurar: ['--maquina', '--global', '--chave-env', '--contexto', '--sem-partes', '--com-partes'],
  'configurar-global': ['--chave-env', '--contexto', '--sem-partes', '--com-partes', '--ia', '--modelo', '--esforco', '--simular', '--chat'],
  sincronizar: ['--simular'],
  migrar: ['--simular'],
  instalar: ['--remover', '--ia', '--simular'],
};
const op = (nome) => resto.includes(`--${nome}`);
const valorDe = (nome) => { const i = resto.indexOf(`--${nome}`); return i < 0 ? '' : resto[i + 1] || ''; };
const args = resto.filter((a, i) => !a.startsWith('--') && !COM_VALOR.has(resto[i - 1]));
// Quem chamou, para a suíte e a edição contarem para a sessão certa.
const sessao = process.env.KIT_SESSAO || process.env.CLAUDE_CODE_SESSION_ID;
const dizer = (t) => process.stdout.write(`${t}\n`);
const listar = (passos, simular) => dizer(`${simular ? 'SIMULAÇÃO, nada foi alterado\n' : ''}${passos.length ? passos.join('\n') : 'nada a mudar'}`);

function projeto() {
  const c = lerConfig(process.cwd());
  if (!c.ativo) throw new Error('este projeto ainda não usa o kit. Rode /kit-iniciar');
  return c;
}
// Rascunho do kit em pasta que ainda não é projeto não deixa .kit/ vazia para trás.
const tirarVazias = (raiz) => {
  for (const d of [path.join(raiz, '.kit', 'fila'), path.join(raiz, '.kit')]) if (fs.existsSync(d) && !fs.readdirSync(d).length) fs.rmdirSync(d);
};
const id = (v) => { const m = String(v || '').match(/^T-\d+[a-z]?$/); if (!m) throw new Error('informe a task, por exemplo T-012'); return m[0]; };

function lancar(comando, pedido = args.join(' ')) {
  const ia = valorDe('ia');
  if (ia && !IAS[ia]) throw new Error(`--ia aceita: ${Object.keys(IAS).join(', ')}`);
  const esforco = valorDe('esforco');
  if (esforco) {
    const iaEfetiva = detectarIa(ia);
    const validos = iaEfetiva === 'antigravity' ? ESFORCOS_ANTIGRAVITY : ESFORCOS_CLAUDE;
    if (!validos.includes(esforco)) throw new Error(`--esforco em ${iaEfetiva} aceita: ${validos.join(', ')}`);
  }
  const r = iniciarSessaoInterativa(lerConfig(process.cwd()), {
    comando,
    pedido,
    ia,
    modelo: valorDe('modelo'),
    esforco,
    simular: op('simular'),
    cwd: process.cwd(),
  });
  if (r.texto) dizer(r.texto);
  else if (r.status) process.exitCode = r.status;
}

const COMANDOS = {
  andamento() {
    const c = lerConfig(process.cwd());
    dizer(c.ativo ? resumo(c) : `Projeto sem kit em ${c.raiz}. Para começar: /kit-iniciar`);
  },

  proximas() {
    const c = projeto();
    const lote = prontas(c);
    if (!lote.length) return dizer('Nenhuma task pronta para executar.');
    const todas = listarTasks(c, { arquivadas: true });
    for (const t of lote) {
      const p = impeditivos(validar(c, t, { todas }));
      dizer(`${t.id} ${t.titulo} · ${t.campos.TIPO || '?'} · risco ${t.campos.RISCO || '?'} · ${barras(path.relative(c.raiz, t.arquivo))}:${t.linha}${p.length ? `\n  INVÁLIDA: ${p.join('; ')}` : ''}`);
    }
    if (lote.length > 1) dizer('Sem arquivo em comum: podem rodar em paralelo.');
    dizer(comandoBuild(c) ? 'Projeto com build: rode kit compilar em todo lote.' : 'Projeto sem build conhecido: pule o build.');
  },

  validar() {
    const c = projeto();
    const alvo = args.length ? args.map((a) => acharTask(c, id(a)) || { id: a, sumiu: true }) : listarTasks(c).filter((t) => !t.feita);
    const todas = listarTasks(c, { arquivadas: true });
    let ruins = 0;
    for (const t of alvo) {
      const p = t.sumiu ? ['não existe'] : validar(c, t, { todas });
      if (impeditivos(p).length) ruins++;
      dizer(`${t.id}: ${p.length ? `\n  - ${p.join('\n  - ')}` : 'ok'}`);
    }
    dizer(`${alvo.length - ruins}/${alvo.length} prontas para executar`);
    if (ruins) process.exitCode = 1;
  },

  ler() {
    if (!args[0]) throw new Error('uso: ler <arquivo> [início-fim]');
    const m = (args[1] || '').match(/^(\d+)[-: ](\d+)$/);
    const ini = m ? Number(m[1]) : (/^\d+$/.test(args[1] || '') ? Number(args[1]) : 1);
    const fim = m ? Number(m[2]) : (/^\d+$/.test(args[2] || '') ? Number(args[2]) : Infinity);
    dizer(lerFaixa(args[0], ini || 1, fim || Infinity));
  },

  trocar() {
    if (!args[0]) throw new Error('uso: trocar <arquivo>, com as trocas em <arquivo>.trocas');
    const f = path.resolve(args[0]);
    const r = trocar(f);
    dizer(`${args[0]}: ${r.trocas} troca(s) em ${r.codificacao}. Cópia de antes: ${r.copia}`);
    const aviso = depoisDeEditar(f, sessao);
    if (aviso) dizer(aviso);
  },

  formato() {
    if (!args.length) throw new Error('uso: formato <arquivo...> [--corrigir]');
    const corrigir = op('corrigir');
    for (const a of args) {
      const f = path.resolve(a);
      if (corrigir) {
        const r = normalizarDelphi(f);
        dizer(`${a}: ${r.mudou ? 'normalizado' : 'ok'} · ${r.codificacao} · ${r.eol || '-'}${r.aviso ? ` · ${r.aviso}` : ''}`);
      } else {
        const m = inspecionarFormato(f);
        dizer(`${a}: ${m.codificacao} · ${m.eol} (CRLF=${m.crlf}, LF=${m.lf}) · BOM=${m.bom ? 'sim' : 'nao'} · nonAscii=${m.nonAscii} · ${m.bytes}B`);
      }
    }
  },

  async preparar() {
    const c = projeto();
    if (temSvn(c.raiz) && !temGit(c.raiz)) {
      const g = criarGitLocal(c.raiz);
      if (g.criado) dizer('Git local criado sobre cópia SVN (.git/info/exclude; não versione .git no SVN).');
    }
    if (usaLocal(c)) {
      const r = await ligarOllama(c);
      if (!r.ok) throw new Error(`Ollama não ligou: ${r.erro || 'indisponível'}`);
      dizer(`Local: ativo (${c.local.modelo})`);
    }
    const alvo = args.length
      ? args.map((a) => acharTask(c, id(a)) || { id: a, sumiu: true })
      : prontas(c);
    if (!alvo.length) return dizer('Nenhuma task pronta para executar.');
    const todas = listarTasks(c, { arquivadas: true });
    let ruins = 0;
    for (const t of alvo) {
      const p = t.sumiu ? ['não existe'] : validar(c, t, { todas });
      const imp = impeditivos(p);
      if (imp.length) ruins++;
      const loc = t.sumiu ? '' : ` · ${barras(path.relative(c.raiz, t.arquivo))}:${t.linha}`;
      dizer(`${t.id} ${t.titulo || ''}${t.sumiu ? '' : ` · ${t.campos.TIPO || '?'} · risco ${t.campos.RISCO || '?'}`}${loc} · ${imp.length ? 'INVÁLIDA' : 'ok'}`);
      for (const x of p) dizer(`  - ${x}`);
    }
    if (alvo.length > 1 && !args.length) dizer('Sem arquivo em comum: podem rodar em paralelo.');
    const vcs = temGit(c.raiz) ? (temSvn(c.raiz) ? 'git local (sobre SVN)' : 'git') : 'sem git (sem worktree/commit/publicar)';
    const buildTxt = comandoBuild(c) ? 'com build (kit compilar no fim do lote)' : 'sem build conhecido (pule o build)';
    const lintTxt = c.comandos.lint ? 'com lint' : 'sem lint';
    dizer(`Ambiente: ${vcs} · ${buildTxt} · ${lintTxt}`);
    if (ruins) process.exitCode = 1;
  },

  'git-local'() {
    const r = criarGitLocal(process.cwd(), { simular: op('simular') });
    listar(r.passos, op('simular'));
  },

  testar() {
    const r = rodarSuite(projeto(), { sessao, minutos: MINUTOS_CLI });
    dizer(r.texto);
    if (!['PASSOU', 'INCOMPLETO'].includes(r.status)) process.exitCode = 1;
  },

  compilar() {
    const c = lerConfig(process.cwd());
    const taskId = valorDe('task') ? id(valorDe('task')) : '';
    const pasta = valorDe('pasta');
    const semCache = op('sem-cache');
    if (taskId || pasta) {
      const r = executarBuildDireto(c, { taskId, pasta, sessao, config: valorDe('config'), platform: valorDe('platform'), reaproveitarProva: !semCache });
      dizer(r.texto);
      if (r.status !== 'PASSOU') process.exitCode = 1;
      return;
    }
    if (!semCache && !valorDe('config') && !valorDe('platform')) {
      const fresca = provaFresca(c, c.raiz, 'build');
      if (fresca) {
        const hora = new Date(fresca.inicio).toLocaleTimeString('pt-BR');
        dizer(`# Build: PASSOU (reaproveitado de ${hora})\n`);
        return;
      }
    }
    const r = compilar(c, { sessao, config: valorDe('config'), platform: valorDe('platform') });
    dizer(r.texto);
    if (r.status !== 'PASSOU') process.exitCode = 1;
  },

  verificar() {
    const c = projeto();
    const taskId = args[0] ? id(args[0]) : '';
    const extra = valorDe('extra');
    const r = executarVerificacaoDireta(c, {
      taskId,
      pasta: valorDe('pasta'),
      cobertura: op('cobertura'),
      extras: extra ? [extra] : [],
      reaproveitarProva: !op('sem-cache'),
      sessao,
      cli: comandoCli(),
    });
    dizer(r.texto);
    if (r.veredito !== 'APROVADO') process.exitCode = 1;
  },

  'checar-diff'() {
    const c = projeto();
    const taskId = args[0] ? id(args[0]) : '';
    const ignorar = valorDe('ignorar').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
    const r = checarDiff(c, { taskId, pasta: valorDe('pasta'), outrasPermitidas: ignorar });
    dizer(r.texto);
    if (!r.ok) process.exitCode = 1;
  },

  fechar() {
    const c = projeto();
    const ids = args.map((a) => id(a));
    const semCache = op('sem-cache');
    const r = fecharLote(c, {
      ids,
      cobertura: op('cobertura'),
      commitMsg: valorDe('commit'),
      publicarTitulo: valorDe('publicar'),
      semCommits: op('sem-commits'),
      forcarBuild: semCache,
      forcarSuite: semCache,
      sessao,
      cli: comandoCli(),
    });
    dizer(r.texto);
    if (!r.ok) process.exitCode = 1;
  },

  procurar() {
    const c = lerConfig(process.cwd());
    const consulta = args.join(' ').trim();
    if (!consulta) throw new Error('uso: procurar "<o que localizar>" [--pasta <dir>] [--ler "<caminhos>"] [--max N]');
    const max = valorDe('max') ? Number(valorDe('max')) : 8;
    if (!Number.isInteger(max) || max < 1 || max > 30) throw new Error('--max precisa ser um inteiro entre 1 e 30');
    const r = procurarDireto(c, {
      consulta,
      dir: valorDe('pasta'),
      liberados: lerLista(valorDe('ler')),
      max,
    });
    dizer(r.texto);
  },

  usos() {
    if (args.length !== 1) throw new Error('uso: usos <arquivo> [--pasta <dir>]');
    dizer(usosDe(lerConfig(process.cwd()), { arquivo: args[0], dir: valorDe('pasta') }).texto);
  },

  concluir: () => dizer(concluir(projeto(), id(args[0]), { forcar: valorDe('forcar') })),

  desfazer: () => dizer(desfazer(projeto(), id(args[0]), { semGit: op('sem-git'), simular: op('simular'), sessao })),

  limpar() {
    const c = lerConfig(process.cwd());
    const r = limpar(c, { worktrees: op('worktrees') || op('tudo'), temp: op('temp') || op('tudo'), logs: op('logs') || op('tudo'), simular: op('simular') });
    dizer(r.texto);
  },

  rodadas() {
    const c = projeto();
    const t = id(args[0]);
    if (op('zerar')) atualizar(c.principal, (e) => { zerarRodadas(e, t); delete e.reprocessos[t]; if (e.delegacoes) delete e.delegacoes[t]; if (e.iniciados) for (const k of Object.keys(e.iniciados)) if (k.startsWith(`${t}:`)) delete e.iniciados[k]; });
    dizer(op('zerar') ? `${t}: rodadas zeradas` : 'use --zerar');
  },

  worktree() {
    const c = projeto();
    const f = { criar, ver, integrar, descartar }[args[0]];
    if (!f) throw new Error('use: worktree criar|ver|integrar|descartar T-012');
    if (args[0] === 'descartar' && !op('sim')) throw new Error('descartar apaga o trabalho da worktree. Com OK do usuário, repita com --sim');
    dizer(args[0] === 'integrar' ? integrar(c, id(args[1]), { forcar: valorDe('forcar'), sessao }) : f(c, id(args[1])));
    const aviso = args[0] === 'criar' && avisoRunner(c);
    if (aviso) dizer(aviso);
  },

  // Com origin no GitHub: PR, merge e pull. Sem remoto, só avisa.
  publicar: () => dizer(publicar(projeto(), { titulo: args.join(' '), sessao })),

  aprendizados() {
    const c = projeto();
    if (args[0] === 'processar') {
      const r = processarFila(c);
      if (r.erro) throw new Error(r.erro);
      return dizer(r.texto);
    }
    const v = vault(c);
    if (v.erro) throw new Error(v.erro);
    if (args.length) {
      // Os números valem para a lista de antes: "aprovar 1,3 descartar 2" não muda de item no meio.
      const antes = lerPendentes(c);
      const passos = [];
      for (let i = 0; i < args.length; i += 2) passos.push([args[i], args[i + 1] === 'todos' ? 'todos' : String(args[i + 1] || '').split(',').map((n) => antes[n - 1])]);
      if (passos.some(([acao, itens]) => !['aprovar', 'descartar'].includes(acao) || itens.includes(undefined))) throw new Error('use: aprendizados aprovar 1,3 descartar 2 (números da lista atual, ou todos)');
      for (const [acao, itens] of passos) dizer(`${resolverPendentes(c, itens, { descartar: acao === 'descartar' })} ${acao === 'aprovar' ? 'aprovado(s): passam a ser usados' : 'descartado(s)'}`);
    }
    const p = lerPendentes(c);
    dizer(`Fila: ${lerFila(c.principal).length} · Pendentes: ${p.length}${p.map((s, i) => `\n\n[${i + 1}] ${s.replace(/^## /, '')}`).join('')}`);
  },

  // Vale também em pasta sem kit: o conhecimento pode vir antes do projeto.
  async conhecimento() {
    const c = lerConfig(process.cwd());
    const [acao = 'listar', a, b] = args;
    if (acao === 'vault') {
      if (a) definirVault(a);
      const v = vault(lerConfig(process.cwd()));
      if (v.erro) throw new Error(v.erro);
      return dizer(`vault: ${v.raiz}`);
    }
    if (acao === 'local') {
      const pasta = ativarConhecimentoLocal();
      return dizer(`conhecimento local ativo (sem Obsidian): ${pasta}`);
    }
    if (acao === 'converter') {
      if (!a) throw new Error('use: conhecimento converter "<arquivo ou pasta>" [outros...]');
      const r = converter(c.raiz, args.slice(1));
      if (!r.length) return dizer('nenhum documento para converter (pdf, docx, pptx, xlsx, xls, msg, epub, html)');
      if (r.every((x) => x.erro)) process.exitCode = 1;
      return dizer(r.map((x) => `${x.erro ? 'ERRO ' : 'OK   '}${barras(x.origem)}${x.saida ? ` → ${barras(path.relative(c.raiz, x.saida))} (${x.linhas} linhas)` : ''}${x.erro || x.aviso ? `: ${x.erro || x.aviso}` : ''}`).join('\n'));
    }
    if (acao === 'limpar') {
      const havia = limparConvertidos(c.raiz);
      tirarVazias(c.raiz);
      return dizer(havia ? 'documentos convertidos apagados (os originais ficam)' : 'nada para limpar');
    }
    // listar abre o /conhecimento: sem vault precisa avisar sem falhar, senão a IA nem carrega o comando.
    if (acao === 'listar' && vault(c).erro) return dizer(`SEM VAULT: ${vault(c).erro}`);
    const p = pastas(c, valorDe('projeto'));
    const curto = (f) => barras(path.relative(p.vault, f));
    if (acao === 'listar') {
      const notas = (op('todos') ? [p.base] : [p.projeto, p.geral]).flatMap(listarNotas);
      return dizer(`Obsidian: ${p.vault} · projeto: ${path.basename(p.projeto)}\n${notas.map((f) => `- ${curto(f)}`).join('\n') || 'nenhuma nota ainda'}`);
    }
    if (acao === 'buscar') {
      const consulta = args.slice(1).join(' ');
      if (!consulta) throw new Error('use: conhecimento buscar "<termos>" [--todos]');
      const r = await buscarHibrido(c, consulta, carregar(c, { todos: op('todos'), projeto: valorDe('projeto') }), 6, { amplo: true });
      return dizer(r.length ? formatar(r) : `Nada no Obsidian sobre isso${op('todos') ? '' : ' neste projeto nem em Geral (outros projetos: --todos)'}`);
    }
    if (acao === 'ler') {
      if (!a) throw new Error('use: conhecimento ler "<caminho da nota, como em listar>"');
      const f = path.resolve(p.vault, a);
      if (!listarNotas(p.base).includes(f)) throw new Error(`nota não encontrada: ${a}`);
      return dizer(semFrente(fs.readFileSync(f, 'utf8')));
    }
    if (acao === 'salvar') {
      if (!a || !b) throw new Error('use: conhecimento salvar "<título>" <arquivo.md> [--fonte "<origem>"] [--geral] [--projeto <nome>] [--atualizar]');
      const origem = path.resolve(b);
      const corpo = semFrente(fs.readFileSync(origem, 'utf8'));
      if (!corpo) throw new Error(`${b} está vazio`);
      const f = gravarNota(path.join(op('geral') ? p.geral : p.projeto, 'Documentos'), a, corpo, {
        atualizar: op('atualizar'), propriedades: { tipo: 'documento', projeto: op('geral') ? '' : path.basename(p.projeto), fonte: valorDe('fonte'), tags: ['kit/documento'] },
      });
      // Só apaga o rascunho do próprio kit; arquivo do usuário fica.
      const rascunhos = path.join(c.raiz, '.kit', 'fila');
      if (mesmo(path.dirname(origem), rascunhos)) {
        fs.rmSync(origem);
        tirarVazias(c.raiz);
      }
      return dizer(`salvo no Obsidian: ${curto(f)}`);
    }
    if (acao === 'migrar') {
      const r = migrarAprendizados(projeto());
      return dizer(`copiados para o Obsidian: ${r.aprovados} aprovado(s), ${r.pendentes} pendente(s). Os arquivos antigos em ${c.docsDir}/ não foram alterados`);
    }
    throw new Error('use: conhecimento listar | buscar | ler | converter | salvar | limpar | migrar | vault');
  },

  arquivar() {
    const c = projeto();
    if (args.length) {
      for (const n of args) {
        const avisos = [];
        const destino = arquivar(c, n, (x) => avisos.push(x));
        dizer([`${n} → ${destino}`, ...avisos].join('\n  '));
      }
    } else dizer(candidatos(c).map((x) => `${x.nome}: ${x.pendentes.length ? `pendente ${x.pendentes.join(', ')}` : 'pronto para arquivar'}`).join('\n') || 'nenhum plano');
  },

  pendencias() {
    const c = projeto();
    const [acao, alvo, motivo, recomendacao] = args;
    if (acao === 'registrar') {
      const tid = id(alvo);
      if (!motivo) throw new Error('use: pendencias registrar T-012 "<motivo>" ["<recomendacao>"]');
      const t = acharTask(c, tid);
      registrarPendencia(c.principal, { id: tid, titulo: t?.titulo || '', motivo, recomendacao: recomendacao || '' });
      return dizer(`${tid}: decisão crítica registrada`);
    }
    if (acao === 'resolver') {
      const qual = alvo === 'todas' ? 'todas' : id(alvo);
      const n = removerPendencia(c.principal, qual);
      return dizer(n ? `${n} pendência(s) resolvida(s)` : 'nenhuma pendência correspondente');
    }
    if (acao === 'limpar') {
      const n = removerPendencia(c.principal, 'todas');
      return dizer(`${n} pendência(s) removida(s)`);
    }
    if (acao) throw new Error('use: pendencias [registrar T-012 "<motivo>" ["<rec>"] | resolver T-012|todas | limpar]');
    const lista = lerPendencias(c.principal);
    if (!lista.length) return dizer('Nenhuma decisão crítica pendente.');
    dizer(lista.map((p) => `- ${p.id}${p.titulo ? ` (${p.titulo})` : ''}: ${p.motivo}${p.recomendacao ? `\n  Recomendação: ${p.recomendacao}` : ''}`).join('\n'));
  },

  // Vale em qualquer pasta: a caixa é uma só para a máquina.
  melhorias() {
    const [acao, valor] = args;
    if (acao === 'anotar') {
      if (!valor) throw new Error('use: melhorias anotar "<o que houve no kit e a sugestão>"');
      if (!registrar(lerConfig(process.cwd()), { tipo: 'sugestao', texto: args.slice(1).join(' '), estrito: true })) return dizer('já havia registro equivalente na caixa');
      return dizer('anotado para corrigir depois');
    }
    if (acao === 'resolver') {
      if (!valor) throw new Error('use: melhorias resolver <código,código|todas> [--normal]');
      return dizer(`${resolverMelhorias(valor === 'todas' ? 'todas' : valor.split(','), { normal: op('normal') })} tirado(s) da lista`);
    }
    if (acao) throw new Error('use: melhorias [anotar "<texto>" | resolver <código,código|todas> [--normal]]');
    const lista = listarMelhorias();
    if (!lista.length) return dizer('Nenhuma falha ou sugestão sobre o kit.');
    dizer(lista.map((g) => `[${g.chave}] ${[g.voltou && `VOLTOU (corrigido em ${g.voltou.slice(0, 10)})`, g.normal && 'NORMAL (trava já avaliada)', g.anteriorInstalacao && 'pré-instalação', g.tipo, `${g.vezes}x`, g.projetos.join(', '), g.agente, g.ia, g.quando.slice(0, 10), g.kit && `kit ${g.kit}`].filter(Boolean).join(' · ')}\n  ${g.texto}${g.alvo ? `\n  em: ${g.alvo}` : ''}`).join('\n'));
    if (cheia()) dizer('AVISO: caixa cheia, bloqueios novos não são guardados até você resolver itens');
  },

  // Análise consolidada de métricas do kit (sem LLM): custo, aprovação, atrito, bloqueios e tendência.
  analisar() {
    const dias = valorDe('dias') ? Number(valorDe('dias')) : 0;
    if (valorDe('dias') && (!Number.isFinite(dias) || dias <= 0)) throw new Error('--dias precisa ser um número positivo');
    const c = (op('todos') || valorDe('projeto')) ? null : lerConfig(process.cwd());
    const proj = valorDe('projeto') || (c?.ativo ? path.basename(c.principal) : '');
    const dados = analisarMetricas({ projeto: proj, dias, desde: valorDe('desde') });
    dizer(op('json') ? JSON.stringify(dados, null, 2) : formatarAnalise(dados));
  },

  // Tempo, tokens, custo estimado e revisões reprovadas por task e por agente.
  custo() {
    const c = op('todos') ? null : projeto();
    const { total, tasks, agentes, locais } = custos({ projeto: c && path.basename(c.principal), task: args[0] ? id(args[0]) : '' });
    const sessao = args[0] ? null : custoSessoes(c ? [c.principal] : listarProjetos().map((p) => p.raiz));
    const mostrarSessao = () => {
      if (!sessao) return;
      const usd = (n) => `~$${n.toFixed(2)}`;
      const mil = (n) => `${Math.round(n / 1000)}k`;
      dizer(`\nSESSÃO PRINCIPAL (Claude Code, fora dos números acima: ${sessao.conversas} conversa(s)${sessao.desde ? ` desde ${new Date(sessao.desde).toLocaleDateString('pt-BR')}` : ''}, com ou sem o kit)`);
      for (const m of sessao.modelos) dizer(`${m.modelo} · ${m.respostas} resposta(s) · contexto médio ${mil(m.contextoMedio)} · ${usd(m.custoUsd)}`);
      if (sessao.altas.respostas) dizer(`com 100k ou mais de contexto: ${sessao.altas.respostas} resposta(s) · ${usd(sessao.altas.custoUsd)} de ${usd(sessao.custoUsd)}`);
    };
    if (!agentes.length) {
      dizer('Nenhuma execução de agente registrada.');
      return mostrarSessao();
    }
    const min = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60000)} min`);
    const tok = (x) => {
      const s = (x.tokensEntrada || 0) + (x.tokensSaida || 0);
      if (!s && !x.custoUsd) return '';
      const partes = [];
      if (s) partes.push(`${(s / 1000).toFixed(1)}k tok`);
      if (x.custoUsd > 0) partes.push(`~$${x.custoUsd.toFixed(4)}`);
      return ` · ${partes.join(' ')}`;
    };
    if (tasks.length) dizer(`POR TASK (tempo somado dos agentes)\n${tasks.map((t) => `${c ? '' : `${t.projeto} `}${t.task} · ${t.reprovacoes} reprovação(ões) · ${min(t.ms)}${tok(t)} · ${t.agentes.map((a) => `${a.agente} ${a.vezes}x ${min(a.ms)}`).join(' · ')}`).join('\n')}\n`);
    dizer(`POR AGENTE (reprovações: revisão ou verificação que reprovou o que ele fez)\n${agentes.map((a) => `${a.agente} (${a.ia}) · ${a.vezes}x · média ${min(a.ms / a.vezes)} · ${a.reprovacoes} reprovação(ões)${tok(a)}`).join('\n')}`);
    if (locais?.length) {
      dizer(`\nPOR MODELO LOCAL\n${locais.map((m) => `${m.modelo} (${m.agente}) · ${m.vezes}x · média ${min(m.ms / m.vezes)} · ${(m.passos / m.vezes).toFixed(1)} passos/vez${m.fallbacks ? ` · ${m.fallbacks} fallback(s)` : ''}${m.picoContexto ? ` · pico ${(m.picoContexto / 1000).toFixed(1)}k tok` : ''}${tok(m)}`).join('\n')}`);
    }
    if ((total.tokensEntrada + total.tokensSaida) > 0 || total.custoUsd > 0) {
      dizer(`\nTOTAL DOS AGENTES: ${total.vezes} execuções · ${min(total.ms)}${tok(total)}`);
    }
    mostrarSessao();
  },

  planejar: () => lancar('planejar'),
  novo: () => lancar('novo'),
  investigar: () => lancar('investigar'),
  executar: () => lancar('executar'),
  revisar: () => lancar('revisar'),

  rodar() {
    const c = projeto();
    if (args[0] === 'pausar') {
      pausarRodar(c.principal, true);
      return dizer('Pausa limpa solicitada (.kit/pausar.flag): a fila vai parar antes do próximo lote.');
    }
    if (args[0] === 'retomar') {
      pausarRodar(c.principal, false);
      return dizer('Flag de pausa removida.');
    }
    const ia = valorDe('ia');
    if (ia && !IAS[ia]) throw new Error(`--ia aceita: ${Object.keys(IAS).join(', ')}`);
    const esforco = valorDe('esforco');
    if (esforco) {
      const iaEfetiva = detectarIa(ia);
      const validos = iaEfetiva === 'antigravity' ? ESFORCOS_ANTIGRAVITY : ESFORCOS_CLAUDE;
      if (!validos.includes(esforco)) throw new Error(`--esforco em ${iaEfetiva} aceita: ${validos.join(', ')}`);
    }
    const lim = Number(valorDe('limite') || 20);
    if (!Number.isInteger(lim) || lim < 1) throw new Error('--limite precisa ser um inteiro positivo');
    const minutos = Number(valorDe('minutos') || c.limites.minutosPorSessao);
    if (!(minutos >= 0)) throw new Error('--minutos precisa ser um número (0 = sem limite)');
    const minutosTotal = Number(valorDe('minutos-total') || c.limites.minutosTotaisRodar || 0);
    if (!(minutosTotal >= 0)) throw new Error('--minutos-total precisa ser um número (0 = sem limite)');
    const custoMax = Number(valorDe('custo-max') || c.limites.custoMaximoRodar || 0);
    if (!(custoMax >= 0)) throw new Error('--custo-max precisa ser um número em USD (0 = sem limite)');
    const tasksPorSessao = op('isolado') ? 1 : (valorDe('tasks-por-sessao') ? Number(valorDe('tasks-por-sessao')) : undefined);
    if (tasksPorSessao !== undefined && (!Number.isInteger(tasksPorSessao) || tasksPorSessao < 1 || tasksPorSessao > 10)) {
      throw new Error('--tasks-por-sessao precisa ser um inteiro entre 1 e 10');
    }
    const semCommits = op('sem-commits') || /\bsem\s+commits?\b/i.test(args.join(' '));
    const alvo = args.join(' ').replace(/\bsem\s+commits?\b/gi, '').trim();
    const r = rodarFila(c, {
      ia, alvo, modelo: valorDe('modelo'), esforco, limite: lim, minutos, minutosTotal, custoMax, tasksPorSessao, semCommits, simular: op('simular'), semAutocorrigir: op('sem-autocorrigir'), cli: comandoCli(),
      log: (m) => dizer(m),
    });
    dizer(r.texto);
    if (r.interrompidoPorDisjuntor || r.interrompidoPorErro) process.exitCode = 1;
  },

  autocorrigir() {
    const iaArg = valorDe('ia');
    if (iaArg && !IAS[iaArg]) throw new Error(`--ia aceita: ${Object.keys(IAS).join(', ')}`);
    const autoArg = valorDe('auto-aplicar');
    if (autoArg && !['tudo', 'seguro', 'nunca'].includes(autoArg)) throw new Error('--auto-aplicar aceita: tudo, seguro ou nunca');
    const ia = detectarIa(iaArg);
    const esforco = valorDe('esforco');
    if (esforco) {
      const validos = ia === 'antigravity' ? ESFORCOS_ANTIGRAVITY : ESFORCOS_CLAUDE;
      if (!validos.includes(esforco)) throw new Error(`--esforco em ${ia} aceita: ${validos.join(', ')}`);
    }
    verificarIa(ia);
    const c = lerConfig(process.cwd());
    const r = autocorrigirKit({
      cfg: c,
      ia,
      modelo: valorDe('modelo'),
      cli: comandoCli(),
      fonte: valorDe('fonte'),
      projeto: valorDe('projeto'),
      ...(autoArg ? { autoAplicar: autoArg } : {}),
      executarSessao: (o) => executarSessaoCli({ ...o, esforco, minutos: c.limites.minutosPorSessao }),
      log: (m) => dizer(m),
    });
    dizer(r.motivo);
    if (!r.ok) process.exitCode = 1;
  },

  async local() {
    const c = lerConfig(process.cwd());
    const [sub, ...restoArgs] = args;
    if (!sub || sub === 'status') {
      const st = await statusLocal(c);
      const prov = c.local?.provedor || 'ollama';
      dizer(`Local: ${c.local?.ativo ? 'ativo' : 'desativado'} · Provedor: ${prov} · ${st.online ? `online (${st.url})` : `offline (${st.erro})`}`);
      dizer(`Modelo principal: ${c.local?.modelo || '-'} · Fallback: ${c.local?.fallback || '-'} · Contexto: ${c.local?.contexto || 16384} · Pensar: ${Array.isArray(c.local?.pensar) ? c.local.pensar.join(', ') || 'não' : c.local?.pensar ? 'sim' : 'não'}`);
      dizer(`Papéis locais: ${(c.local?.papeis || []).join(', ') || 'nenhum'}`);
      const provs = Object.entries(c.local?.provedores || {});
      if (provs.length) {
        dizer('Provedores extras:');
        for (const [nome, p] of provs) {
          const chaveOk = !p.apiKeyEnv || Boolean(process.env[p.apiKeyEnv]);
          const roteados = (c.local?.papeis || []).filter((papel) => resolverDestinoLocal(c.local, modeloDoPapel(c.local, papel)).nomeProvedor === nome);
          dizer(`- ${nome}: ${p.url || '-'} (${p.provedor || 'openai'}${p.apiKeyEnv ? ` · ${p.apiKeyEnv} ${chaveOk ? 'OK' : 'AUSENTE'}` : ''}${p.porPartes === false ? ' · sem porPartes' : ''})${roteados.length ? ` → ${roteados.join(', ')}` : ''}`);
        }
      }
      if (st.modelos.length) {
        dizer(`Modelos instalados:\n${st.modelos.map((m) => `- ${m.nome}${m.tamanhoGb ? ` (${m.tamanhoGb} GB)` : ''}${m.quantizacao ? ` · ${m.quantizacao}` : ''}`).join('\n')}`);
      }
      const faltam = st.online ? modelosAusentes(c, st) : [];
      if (c.local?.ativo && faltam.length) dizer(`AVISO: modelo da config não instalado: ${faltam.join(', ')}. Rode "local ligar" para ver o que fazer`);
      if (st.carregados.length) {
        dizer(`Carregados agora:\n${st.carregados.map((m) => `- ${m.nome} · VRAM ${m.vramGb}/${m.totalGb} GB${m.totalGb > 0 && m.vramGb < m.totalGb ? ' (⚠️ offload parcial em RAM — reduza contexto ou quantização)' : ''}`).join('\n')}`);
      }
      const envOll = ambienteDoOllama(st.url);
      if (!envOll.OLLAMA_FLASH_ATTENTION || !envOll.OLLAMA_KV_CACHE_TYPE) {
        dizer('Dica VRAM: defina OLLAMA_FLASH_ATTENTION=1 e OLLAMA_KV_CACHE_TYPE=q8_0 para caber ~2x mais contexto na mesma GPU.');
      }
      if (!st.online) process.exitCode = 1;
      return;
    }
    if (sub === 'ligar') {
      const r = await ligarOllama(c);
      dizer(r.texto);
      if (!r.ok) process.exitCode = 1;
      else if (usaLocal(c)) dizer('Regras para delegar a ele: as do início da sessão. Sem elas no contexto, rode "local regras".');
      return;
    }
    if (sub === 'regras') return dizer(regrasDoLocal(c) || 'Agente local desativado: delegue tudo à nuvem.');
    if (sub === 'guia') {
      const alvo = restoArgs[0] || '';
      const lang = normalizarLinguagem(alvo);
      const guia = lang
        ? montarGuiaLinguagem(c, { raiz: c.raiz, linguagem: lang })
        : montarGuiaLinguagem(c, { raiz: c.raiz, arquivos: alvo ? [alvo] : [] });
      if (!guia) return dizer(`Nenhuma linguagem detectada em ${c.raiz}. Suportadas: ${LINGUAGENS.join(', ')}`);
      return dizer(`${guia}\n\n(${guia.length} caracteres · ~${Math.ceil(guia.length / 4)} tokens)`);
    }
    if (sub === 'modelo') {
      const novo = restoArgs[0];
      const fb = valorDe('fallback');
      if (!novo && !fb) throw new Error('use: local modelo <modelo> [--fallback <modelo2>] [--no-projeto]');
      const noProj = op('no-projeto');
      if (noProj && !c.ativo) throw new Error('este projeto ainda não usa o kit. Rode /kit-iniciar ou omita --no-projeto');
      const r = definirModeloLocal({ raiz: c.raiz, projeto: noProj, modelo: novo || '', fallback: fb });
      dizer(`Salvo em ${r.destino}: principal=${r.local.modelo} · fallback=${r.local.fallback}`);
      return;
    }
    if (sub === 'benchmark') {
      if (op('listar')) {
        dizer(CASOS_BENCHMARK.map((b) => `- ${b.id} (${b.agente}): ${b.titulo}`).join('\n'));
        return;
      }
      const modelosArg = valorDe('modelos') || valorDe('modelo');
      const modelos = modelosArg ? modelosArg.split(',').map((s) => s.trim()).filter(Boolean) : [c.local?.modelo || PADRAO.local.modelo];
      const casosArg = valorDe('casos');
      const casos = casosArg ? casosArg.split(',').map((s) => s.trim()).filter(Boolean) : null;
      const rodadas = valorDe('rodadas') ? Number(valorDe('rodadas')) : 1;
      const tentativas = valorDe('tentativas') ? Number(valorDe('tentativas')) : 1;
      const contexto = valorDe('contexto') ? Number(valorDe('contexto')) : (c.local?.contexto || PADRAO.local.contexto);
      const maxP = valorDe('max-passos') ? Number(valorDe('max-passos')) : (c.local?.maxPassos || PADRAO.local.maxPassos);
      let opcoes = c.local?.opcoes || {};
      if (valorDe('opcoes')) {
        try { opcoes = { ...opcoes, ...JSON.parse(valorDe('opcoes')) }; } catch { throw new Error('--opcoes precisa ser um JSON válido (ex.: \'{"temperature":0.1}\')'); }
      }
      const pensar = op('sem-pensar') ? false : op('pensar') ? true : undefined;
      const fb = valorDe('fallback') || (op('com-fallback') ? (c.local?.fallback || '') : '');
      const comFb = op('com-fallback') || Boolean(valorDe('fallback'));
      const rel = await rodarBenchmark({
        modelos,
        url: c.local?.url || PADRAO.local.url,
        casos,
        rodadas,
        contexto,
        pensar,
        fallback: fb,
        fallbackAoFalhar: comFb && !op('sem-fallback'),
        tentativas,
        opcoes,
        maxPassos: maxP,
        timeoutMs: c.local?.timeoutMs || PADRAO.local.timeoutMs,
        log: (m) => process.stderr.write(`${m}\n`),
      });
      dizer(`\n${formatarBenchmark(rel)}`);
      const salvar = valorDe('salvar');
      if (salvar) {
        fs.mkdirSync(path.dirname(path.resolve(salvar)), { recursive: true });
        fs.writeFileSync(path.resolve(salvar), `${JSON.stringify(rel, null, 2)}\n`, 'utf8');
        dizer(`\nRelatório JSON salvo em ${path.resolve(salvar)}`);
      }
      return;
    }
    let instrucao = restoArgs.join(' ').trim();
    if (!instrucao && !process.stdin.isTTY) {
      instrucao = fs.readFileSync(0, 'utf8').trim();
    }
    const pedido = montarPedidoLocal({
      task: valorDe('task'),
      pasta: valorDe('pasta'),
      ler: valorDe('ler'),
      instrucao,
    });
    if (!pedido) throw new Error('informe a instrução (ou --task T-xxx / entrada padrão)');
    const maxP = valorDe('max-passos') ? Number(valorDe('max-passos')) : undefined;
    const tent = valorDe('tentativas') ? Number(valorDe('tentativas')) : undefined;
    const r = await executarLocal({
      cfg: c,
      agente: sub,
      pedido,
      cli: comandoCli(),
      sessao,
      modelo: valorDe('modelo'),
      pensar: op('sem-pensar') ? false : op('pensar') ? true : undefined,
      maxPassos: maxP,
      tentativas: tent,
      fallbackAoFalhar: op('sem-fallback') ? false : undefined,
      log: (m) => process.stderr.write(`${m}\n`),
    });
    dizer(r.resposta);
    const ctxLog = r.picoContexto ? ` · ctx ${(r.picoContexto / 1000).toFixed(1)}k/${Math.round((c.local?.contexto || 16384) / 1000)}k` : '';
    const tentLog = r.tentativas > 1 ? ` · ${r.tentativas} tentativa(s)` : '';
    process.stderr.write(`[local] ${r.agente} · ${r.modelo}${r.usouFallback ? ' (fallback)' : ''} · ${r.passos} passo(s)${tentLog} · ${(r.duracaoMs / 1000).toFixed(1)}s${r.tokPorSeg ? ` · ${r.tokPorSeg} tok/s` : ''}${ctxLog}\n`);
  },

  modelos() {
    dizer('CLAUDE CODE: haiku · sonnet · opus · fable (ou id claude-...) · esforço low, medium, high, xhigh, max');
    dizer('ANTIGRAVITY: inherit · flash_lite · flash · pro · ou nome com esforço (ex.: "Gemini Helium (Low)", "Gemini Neon (Low)")');
    try {
      const f = (args[0] || '').toLowerCase();
      dizer('OPENCODE (US$ por milhão: entrada/saída · esforços)');
      const lista = doOpencode();
      if (!lista.length) dizer('lista vazia: o servidor do OpenCode ainda pode estar carregando. Rode de novo em alguns segundos');
      for (const m of lista.filter((x) => x.id.toLowerCase().includes(f))) dizer(`${m.id} · ${m.entrada ?? '?'}/${m.saida ?? '?'} · ${m.esforcos.join(',') || 'sem esforço'}`);
    } catch {
      dizer('OpenCode não respondeu: instalado e com login?');
    }
  },

  // Nuvem, Ollama e provedores OpenAI-compatible por papel, no projeto ou (--maquina/--global) em todos. Só a chave pedida é gravada.
  async configurar({ forcarMaquina = false } = {}) {
    const listaArgs = !forcarMaquina && args[0] === 'global' ? args.slice(1) : args;
    const [ia, papel, valor, extraValor] = listaArgs;
    const maquina = forcarMaquina || op('maquina') || op('global') || args[0] === 'global' || (!ia && !lerConfig(process.cwd()).ativo);
    const c = maquina ? lerPadrao() : projeto();
    if (ia) {
      if (papel && PAPEIS_SEM_LLM.includes(papel) && (ia === 'local' || IAS[ia])) {
        throw new Error(`"${papel}" não usa mais LLM: roda direto pelo CLI (${papel === 'construir' ? 'kit compilar' : 'kit verificar'})`);
      }
      const ehProvedor = ia === 'local' && papel === 'provedor';
      if (!(ehProvedor ? (valor && extraValor) : ((ia === 'local' || (IAS[ia] && PAPEIS.includes(papel))) && papel && valor))) {
        throw new Error(`use: configurar [--maquina] <${Object.keys(IAS).join('|')}> <${PAPEIS.join('|')}> <modelo#esforço ou ->, ou configurar [--maquina] local <ativo|modelo|fallback|papel> <valor>, ou configurar [--maquina] local provedor <nome> <url|-> [--chave-env VAR] [--contexto N] [--sem-partes]`);
      }
      const arquivo = maquina ? path.join(INSTALADO(), 'padrao.json') : path.join(c.raiz, '.kit', 'config.json');
      const lido = lerJson(arquivo);
      if (lido.erro || (!lido.valor && !maquina)) throw new Error(lido.erro || 'projeto com config antiga: rode migrar antes');
      const bruto = lido.valor || {};
      if (ehProvedor) {
        if (!/^[a-z][a-z0-9_-]*$/i.test(valor)) throw new Error(`nome de provedor inválido: "${valor}" (use letras, números, - ou _)`);
        const local = (bruto.local ||= {});
        const provs = (local.provedores ||= {});
        if (extraValor === '-') {
          delete provs[valor];
          if (!Object.keys(provs).length) delete local.provedores;
        } else {
          if (!/^https?:\/\//i.test(extraValor)) throw new Error('informe a URL completa do provedor (ex.: https://api.deepseek.com)');
          const atual = provs[valor] || {};
          const ctxN = valorDe('contexto') ? Number(valorDe('contexto')) : atual.contexto;
          provs[valor] = {
            ...atual,
            provedor: 'openai',
            url: extraValor.replace(/\/+$/, ''),
            ...(valorDe('chave-env') ? { apiKeyEnv: valorDe('chave-env') } : {}),
            ...(ctxN ? { contexto: ctxN } : {}),
            ...(op('sem-partes') ? { porPartes: false } : op('com-partes') ? { porPartes: true } : {}),
          };
          if (provs[valor].apiKeyEnv && !process.env[provs[valor].apiKeyEnv]) {
            dizer(`AVISO: variável de ambiente ${provs[valor].apiKeyEnv} ainda não está definida nesta sessão`);
          }
        }
      } else if (ia === 'local') {
        ajustarLocal(bruto, c.local, papel, valor);
        if (papel !== 'ativo' && !['-', 'nuvem'].includes(valor)) {
          const localEfetivo = { ...c.local, ...(bruto.local || {}), provedores: { ...(c.local?.provedores || {}), ...(bruto.local?.provedores || {}) } };
          const dest = resolverDestinoLocal(localEfetivo, valor);
          if (dest.provedor === 'openai') {
            if (dest.apiKeyEnv && !process.env[dest.apiKeyEnv]) {
              dizer(`AVISO: variável ${dest.apiKeyEnv} não está definida; defina antes de executar`);
            } else {
              const st = await statusOpenAI(dest.url, { timeoutMs: 3000, localCfg: dest });
              if (!st.online) dizer(`AVISO: provedor ${dest.nomeProvedor || 'openai'} (${dest.url}) não respondeu: ${st.erro}`);
            }
          } else {
            const st = await statusOllama(dest.url, { timeoutMs: 2500 });
            if (!st.online) dizer('AVISO: Ollama fora do ar, não deu para conferir se o modelo está instalado');
            else if (modelosAusentes({ local: { modelo: dest.modelo } }, st).length) throw new Error(`modelo "${valor}" não está instalado no Ollama. Instalados: ${st.modelos.map((m) => m.nome).join(', ') || 'nenhum'}. Para baixar: ollama pull ${valor}`);
          }
        }
      } else {
        const alvo = ((bruto.ias ||= {})[ia] ||= {});
        if (valor === '-') delete alvo[papel];
        else {
          const r = conferirModelo(ia, papel, valor, alvo);
          if (r.erro) throw new Error(r.erro);
          alvo[papel] = valor;
          for (const a of r.avisos) dizer(`AVISO: ${a}`);
        }
      }
      if (maquina) {
        fs.mkdirSync(INSTALADO(), { recursive: true });
        fs.writeFileSync(arquivo, `${JSON.stringify(bruto, null, 2)}\n`);
      } else gravarConfig(c.raiz, bruto);
      if (ia !== 'local' && !maquina) listar(sincronizar(c.raiz));
      // O modelo da nuvem fica escrito no agente global: quem refaz é o kit instalado, para não instalar esta cópia por tabela.
      if (ia !== 'local' && maquina) {
        if (lerJson(path.join(INSTALADO(), 'instalado.json')).valor?.ias?.includes(ia)) dizer(execFileSync(process.execPath, [path.join(INSTALADO(), 'cli.mjs'), 'instalar', '--ia', ia], { encoding: 'utf8', windowsHide: true }).trim());
        else dizer(`AVISO: o kit não está instalado em ${IAS[ia].nome}; vale quando instalar`);
      }
    }
    const { ias, local } = maquina ? lerPadrao() : lerConfig(c.raiz);
    const ligado = usaLocal({ local });
    dizer(`\n${maquina ? 'MÁQUINA: vale em todo projeto que não define o próprio' : 'PROJETO'}\npapel · ${Object.keys(IAS).join(' · ')} · local`);
    const semModelo = { 'programar.forte': 'não usa', 'revisar.leve': 'usa o de revisar' };
    for (const p of PAPEIS) dizer(`${p} · ${Object.keys(IAS).map((x) => ias[x]?.[p] || semModelo[p] || 'modelo da sessão').join(' · ')} · ${ligado && local.papeis.includes(p) ? modeloDoPapel(local, p) : '-'}`);
    dizer(ligado
      ? `Ollama ligado (fallback ${local.fallback || 'nenhum'}): papel com modelo em "local" vai para ele; a nuvem só entra se ele falhar.`
      : 'Ollama desligado: tudo na nuvem. Para ligar: configurar local ativo sim');
    const e = maquina ? [] : especialidades(c);
    if (e.length) dizer(`especialidades: ${e.map((x) => x.nome).join(', ')}`);
  },

  async 'configurar-global'() {
    if (op('chat')) return lancar('configurar-global');
    await COMANDOS.configurar({ forcarMaquina: true });
  },

  especialidade() {
    const c = projeto();
    const [area, quando] = args;
    if (!/^[a-z][a-z0-9-]*$/.test(area || '') || !quando) throw new Error('use: especialidade tributos "quando a task mexer em ICMS, IBS ou CBS"');
    const f = path.join(c.raiz, c.docsDir, 'agentes', `programador-${area}.md`);
    if (!fs.existsSync(f)) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, `---\ndescription: Programador de ${area}. Use ${quando}.\n---\nREGRAS DA AREA\n- \n\nARMADILHAS\n- \n`);
    }
    dizer(`preencha ${f} e rode: ${comandoCli()} sincronizar`);
    listar(sincronizar(c.raiz));
  },

  sincronizar: () => listar(sincronizar(process.cwd(), { simular: op('simular') }), op('simular')),

  iniciar() {
    const raiz = normalizar(process.cwd());
    const f = path.join(raiz, '.kit', 'config.json');
    if (fs.existsSync(path.join(raiz, '.claude', 'sdd.json')) && !fs.existsSync(f)) throw new Error('projeto do kit antigo: use migrar');
    const svn = temSvn(raiz);
    if (fs.existsSync(f)) dizer('config já existe, mantida');
    else {
      gravarConfig(raiz, { docsDir: args[0] || 'docs', comandos: PADRAO.comandos, coberturaMinima: PADRAO.coberturaMinima, ...(svn ? { publicarAoConcluir: false } : {}), ias: PADRAO.ias });
      dizer(`criado ${f}`);
    }
    garantirPasta(raiz);
    if (svn && !temGit(raiz)) {
      const g = criarGitLocal(raiz);
      if (g.criado) dizer('criado repositório git local sobre cópia SVN (.git/info/exclude; não versione .git no SVN)');
    }
  },

  // Só cria .kit/config.json a partir do sdd.json. Documentos ficam onde estão; nada é apagado.
  migrar() {
    const c = projeto();
    if (!c.legado) return dizer('já está no formato novo');
    const novo = { docsDir: c.docsDir, comandos: c.comandos, coberturaMinima: c.coberturaMinima, ias: PADRAO.ias };
    dizer(JSON.stringify(novo, null, 2));
    const t = listarTasks(c);
    dizer(`tasks lidas: ${t.length} (${t.filter((x) => !x.feita).length} abertas)`);
    const ag = path.join(c.raiz, '.claude', 'agents');
    const proprios = fs.existsSync(ag) ? fs.readdirSync(ag).filter((f) => f.endsWith('.md') && !doKit(f.slice(0, -3))) : [];
    if (proprios.length) dizer(`agentes do projeto continuam valendo, com as travas de programador: ${proprios.join(', ')}. Tire deles a linha de hook hooks/sdd, se houver`);
    const velhos = ['sdd-state.json', 'rag-state.json', 'sdd.json'].map((x) => path.join(c.raiz, '.claude', x)).filter((x) => fs.existsSync(x));
    if (op('simular')) return dizer(`SIMULAÇÃO, nada foi alterado. Ficam sem uso: ${velhos.join(', ')}`);
    gravarConfig(c.raiz, novo);
    garantirPasta(c.raiz);
    dizer(`migrado. Sem uso a partir de agora, pode apagar: ${velhos.join(', ')}`);
  },

  async instalar() {
    // Só vale para a máquina de verdade: com KIT_CASA (testes) a instalação é numa pasta temporária.
    if (process.env.KIT_AUTOCORRECAO && !process.env.KIT_CASA) throw new Error('sessão de autocorreção não instala nem remove o kit: a correção espera a aprovação do usuário');
    if (op('remover')) {
      if (!op('simular')) await pararParaRemover();
      return listar(remover({ simular: op('simular') }), op('simular'));
    }
    const ias = valorDe('ia') ? valorDe('ia').split(',') : Object.keys(IAS);
    if (ias.some((x) => !IAS[x])) throw new Error(`--ia aceita: ${Object.keys(IAS).join(', ')}`);
    listar(instalar({ ias, simular: op('simular') }), op('simular'));
    const srv = op('simular') ? null : await religarServidor();
    if (srv) dizer(`servidor de hooks religado na porta ${srv.porta}`);
  },

  // Prova que está tudo ligado, em vez de supor.
  async doutor() {
    let ruim = 0;
    const ver = (ok, texto, comoResolver) => { if (!ok) ruim++; dizer(`${ok ? 'OK   ' : 'FALHA'} ${texto}${ok || !comoResolver ? '' : ` → ${comoResolver}`}`); };
    const reg = lerJson(path.join(INSTALADO(), 'instalado.json')).valor;
    ver(reg, `núcleo em ${INSTALADO()}`, 'node cli.mjs instalar');
    for (const ia of reg?.ias || []) {
      const dir = IAS[ia].dir();
      const faltam = reg.arquivos.filter((f) => f.startsWith(dir + path.sep) && !fs.existsSync(f));
      ver(!faltam.length, `${IAS[ia].nome}: agentes e comandos${faltam.length ? `, faltam ${faltam.length}` : ''}`, 'instalar de novo');
      if (ia === 'claude') {
        const s = fs.existsSync(path.join(dir, 'settings.json')) ? fs.readFileSync(path.join(dir, 'settings.json'), 'utf8') : '';
        ver(s.includes('.kit-agentes'), 'Claude Code: hooks no settings.json', 'instalar de novo');
        const hook = path.join(INSTALADO(), 'adaptadores', 'claude', 'hook.mjs');
        const testar = (entrada) => { try { return execFileSync(process.execPath, [hook], { input: JSON.stringify(entrada), encoding: 'utf8', env: { ...process.env, KIT_SEM_REGISTRO: '1' }, windowsHide: true }); } catch (e) { return e.message; } };
        ver(/deny/.test(testar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf x' }, cwd: process.cwd() })), 'Claude Code: hook bloqueia comando perigoso');
        ver(s && !/hooks[\\/]+sdd/.test(s), 'Claude Code: sem hooks do kit antigo', 'remova as entradas hooks/sdd do settings.json');
      }
      if (ia === 'opencode') ver(!fs.existsSync(path.join(dir, 'plugins', 'sdd-kit')), 'OpenCode: sem plugin do kit antigo', 'remova plugins/sdd-kit');
      if (ia === 'antigravity') {
        ver(fs.existsSync(path.join(dir, 'plugin.json')) && fs.existsSync(path.join(dir, 'hooks.json')), 'Antigravity: plugin.json e hooks.json', 'instalar de novo');
        const hook = path.join(INSTALADO(), 'adaptadores', 'antigravity', 'hook.mjs');
        const testar = (entrada) => { try { return execFileSync(process.execPath, [hook], { input: JSON.stringify(entrada), encoding: 'utf8', env: { ...process.env, KIT_SEM_REGISTRO: '1' }, windowsHide: true }); } catch (e) { return e.message; } };
        ver(/deny/.test(testar({ hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf x' } }, cwd: process.cwd() })), 'Antigravity: hook bloqueia comando perigoso');
      }
    }
    const srv = await estadoServidor();
    if (srv.ativo) ver(srv.responde, `servidor de hooks na porta ${srv.porta}: ${srv.responde ? `responde (pid ${srv.pid})` : 'ligado, mas não responde'}`, 'servidor ligar (ou servidor desligar)');
    else if (srv.httpNoSettings) ver(false, 'servidor de hooks desligado, mas o settings.json do Claude ainda aponta para ele', 'servidor desligar');
    else dizer('--    servidor de hooks desligado: hooks no modo direto');
    const c = lerConfig(process.cwd());
    if (c.local?.ativo) {
      for (const d of destinosAtivos(c)) {
        if (d.provedor === 'openai') {
          const chaveOk = !d.apiKeyEnv || Boolean(process.env[d.apiKeyEnv]);
          ver(chaveOk, `Provedor ${d.nomeProvedor || 'openai'} (${d.url}): variável ${d.apiKeyEnv || 'sem chave'}`, `defina ${d.apiKeyEnv}`);
          if (chaveOk) {
            const st = await statusOpenAI(d.url, { timeoutMs: 2500, localCfg: d });
            ver(st.online, `Provedor ${d.nomeProvedor || 'openai'} (${d.url})${st.online ? `: online (${d.papeis.join(', ')})` : `: ${st.erro}`}`, 'verifique a URL/rede');
          }
        } else {
          const st = await statusOllama(d.url, { timeoutMs: 2500 });
          ver(st.online, `Ollama local (${st.url})${st.online ? `: ${st.modelos.length} modelo(s), papéis ${d.papeis.join(', ')}` : `: ${st.erro}`}`, 'inicie o Ollama');
        }
      }
    }
    const v = vault(c);
    if (v.ausente) dizer(`--    ${v.erro}`);
    else ver(!v.erro, v.erro || `Obsidian: ${v.raiz}`);
    dizer(acharMarkitdown() ? 'OK    MarkItDown: converte PDF, Word, Excel e outros para .md' : '--    MarkItDown não instalado: /kit-conhecimento não converte PDF, Word e Excel');
    if (!c.ativo) dizer(`--    projeto sem kit em ${c.raiz}`);
    else {
      ver(!c.erro, `config do projeto${c.erro ? `: ${c.erro}` : ` (docsDir ${c.docsDir}${c.legado ? ', formato antigo' : ''})`}`);
      ver(c.comandos.test, 'comando de teste configurado', 'preencha comandos.test');
      dizer(`--    build: ${comandoBuild(c)?.comando || 'nenhum achado (se o projeto compila, preencha comandos.build)'}`);
      // Simula um subagente sem tocar no projeto: precisa ser barrado fora do escopo.
      const nega = conferir({ cfg: c, agenteId: 'doutor-inexistente', agente: 'programador', acao: 'ler', caminho: 'x' });
      ver(/sem pacote/.test(nega || ''), 'subagente sem pacote é barrado');
      const abertas = listarTasks(c).filter((t) => !t.feita);
      const todas = listarTasks(c, { arquivadas: true });
      const ruins = abertas.filter((t) => impeditivos(validar(c, t, { todas })).length);
      ver(!ruins.length, `tasks abertas válidas: ${abertas.length - ruins.length}/${abertas.length}`, 'validar');
      const passos = sincronizar(c.raiz, { simular: true });
      ver(!passos.length, 'modelos e agentes do projeto em dia', 'sincronizar');
      const log = path.join(c.principal, '.kit', 'erros.log');
      ver(!fs.existsSync(log), 'sem erro interno registrado', `veja ${log} e apague depois`);
      if (temGit(c.raiz)) {
        const ig = path.join(c.raiz, '.gitignore');
        let ignoraEnv = false;
        try {
          execFileSync('git', ['-C', c.raiz, 'check-ignore', '-q', '.env'], { stdio: 'ignore', windowsHide: true });
          ignoraEnv = true;
        } catch {
          ignoraEnv = fs.existsSync(ig) && /^\s*\.env(?:\.\*|\*)?\s*$/m.test(fs.readFileSync(ig, 'utf8'));
        }
        const temEnv = fs.existsSync(path.join(c.raiz, '.env'));
        if (ignoraEnv) ver(true, '.gitignore protege .env');
        else if (temEnv) ver(false, '.env presente no projeto e não ignorado pelo .gitignore', 'adicione .env e .env.* ao .gitignore');
        else dizer('--    .gitignore não lista .env (recomendado incluir .env e .env.*)');
      }
      const dirDocs = path.join(c.raiz, c.docsDir);
      const docsGrandes = fs.existsSync(dirDocs)
        ? fs.readdirSync(dirDocs, { recursive: true }).map((f) => barras(f))
          .filter((f) => /\.md$/i.test(f) && !f.startsWith('arquivo/'))
          .map((f) => [f, contarLinhas(path.join(dirDocs, f)) || 0])
          .filter(([, n]) => n > MAX_LINHAS_MD)
        : [];
      if (!docsGrandes.length) ver(true, `docs dentro do limite de ${MAX_LINHAS_MD} linhas`);
      else dizer(`--    docs acima de ${MAX_LINHAS_MD} linhas: ${docsGrandes.map(([f, n]) => `${c.docsDir}/${f} (${n})`).join(', ')}`);
    }
    if (ruim) process.exitCode = 1;
  },

  async painel() {
    const porta = valorDe('porta') ? Number(valorDe('porta')) : 4789;
    if (!Number.isInteger(porta) || porta < 0 || porta > 65535) throw new Error('--porta deve ser um número entre 0 e 65535');
    const p = await iniciarServidorPainel({ porta, raiz: process.cwd() });
    dizer(`Painel ao vivo em ${p.url} (Ctrl+C para encerrar)`);
    dizer('Streaming do modelo local (Ollama) ativado enquanto o painel estiver aberto. Zero tokens extras.');
    if (op('abrir')) {
      try {
        const [bin, cmdArgs] = process.platform === 'win32'
          ? ['cmd', ['/c', 'start', '', p.url]]
          : process.platform === 'darwin'
            ? ['open', [p.url]]
            : ['xdg-open', [p.url]];
        spawn(bin, cmdArgs, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } catch { /* sem navegador padrão */ }
    }
    await new Promise((ok) => {
      const sair = () => { void p.fechar().then(ok); };
      process.once('SIGINT', sair);
      process.once('SIGTERM', sair);
    });
  },

  async servidor() {
    const acao = args[0] || 'estado';
    if (!['ligar', 'desligar', 'estado'].includes(acao)) throw new Error('use: servidor ligar|desligar|estado');
    if (acao === 'estado') {
      const s = await estadoServidor();
      const aviso = !s.ativo && s.httpNoSettings ? ' · o settings.json do Claude ainda aponta para ele: rode servidor desligar' : '';
      if (!s.porta) return dizer(`servidor de hooks: desligado${aviso}`);
      return dizer([
        `servidor de hooks: ${s.ativo ? 'ligado' : 'desligado'}`,
        `porta ${s.porta}`,
        ...(s.pid ? [`pid ${s.pid}`] : []),
        ...(s.desde ? [`desde ${new Date(s.desde).toLocaleString('pt-BR')}`] : []),
        s.responde ? (s.ativo ? 'responde' : 'ainda atende as sessões abertas') : 'não responde',
      ].join(' · ') + aviso);
    }
    if (process.env.KIT_AUTOCORRECAO && !process.env.KIT_CASA) throw new Error('sessão de autocorreção não liga nem desliga o servidor de hooks');
    if (acao === 'ligar') {
      const { porta } = await ligarServidor();
      return dizer(`servidor de hooks ligado na porta ${porta}. Reabra as sessões do Claude para usarem o servidor`);
    }
    dizer(await desligarServidor()
      ? 'servidor de hooks desligado, hooks no modo direto. Reabra as sessões do Claude: as abertas só são atendidas até 30 min sem pedido'
      : 'servidor de hooks já estava desligado');
  },

  ajuda: () => dizer(`comandos: ${Object.keys(COMANDOS).filter((x) => x !== 'ajuda').join(' · ')}`),
};

const AJUDA_CMD = {
  analisar: 'uso: analisar [--todos] [--projeto <nome>] [--dias N] [--desde ISO] [--json]',
  andamento: 'uso: andamento',
  proximas: 'uso: proximas',
  preparar: 'uso: preparar [T-012 ...]',
  'git-local': 'uso: git-local [--simular]',
  validar: 'uso: validar [T-012 ...]',
  ler: 'uso: ler <arquivo> [início-fim]',
  trocar: 'uso: trocar <arquivo>',
  formato: 'uso: formato <arquivo...> [--corrigir]',
  testar: 'uso: testar',
  compilar: 'uso: compilar [--task T-012] [--pasta <dir>] [--config Release] [--platform Win32] [--sem-cache]',
  verificar: 'uso: verificar [T-012] [--pasta <dir>] [--cobertura] [--extra "<comando>"] [--sem-cache]',
  'checar-diff': 'uso: checar-diff [T-012] [--pasta <dir>]',
  fechar: 'uso: fechar [T-012 ...] [--commit "<msg>"] [--publicar "<título>"] [--cobertura] [--sem-commits] [--sem-cache]',
  procurar: 'uso: procurar "<o que localizar>" [--pasta <dir>] [--ler "<caminhos>"] [--max N]',
  usos: 'uso: usos <arquivo> [--pasta <dir>]',
  concluir: 'uso: concluir T-012 [--forcar "<motivo>"]',
  desfazer: 'uso: desfazer T-012 [--sem-git] [--simular]',
  limpar: 'uso: limpar [--simular] [--worktrees] [--temp] [--logs] [--tudo]',
  rodadas: 'uso: rodadas T-012 --zerar',
  worktree: 'uso: worktree criar|ver|integrar|descartar T-012 [--sim] [--forcar "<motivo>"]',
  publicar: 'uso: publicar ["<título do PR>"]',
  aprendizados: 'uso: aprendizados [processar | aprovar 1,3 [descartar 2]]',
  conhecimento: 'uso: conhecimento listar|buscar|ler|converter|salvar|limpar|migrar|vault|local [...]',
  arquivar: 'uso: arquivar [nome ...]',
  pendencias: 'uso: pendencias [registrar T-012 "<motivo>" ["<rec>"] | resolver T-012|todas | limpar]',
  melhorias: 'uso: melhorias [anotar "<texto>" | resolver <código,código|todas> [--normal]]',
  custo: 'uso: custo [T-012] [--todos]',
  rodar: 'uso: rodar [alvo | pausar | retomar] [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--limite N] [--minutos N] [--minutos-total N] [--custo-max USD] [--tasks-por-sessao N] [--isolado] [--sem-commits] [--simular] [--sem-autocorrigir]',
  planejar: 'uso: planejar ["<pedido>"] [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--simular]',
  novo: 'uso: novo ["<ideia>"] [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--simular]',
  investigar: 'uso: investigar ["<sintoma>"] [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--simular]',
  executar: 'uso: executar [alvo] [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--simular]',
  revisar: 'uso: revisar [alvo] [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--simular]',
  autocorrigir: 'uso: autocorrigir [--ia antigravity|claude|opencode] [--modelo <m[#esforço]>] [--esforco <nível>] [--projeto <nome>] [--fonte <dir>] [--auto-aplicar tudo|seguro|nunca]',
  local: 'uso: local status | local ligar | local regras | local guia [arquivo|linguagem] | local modelo <m> [--fallback <m2>] [--no-projeto] | local benchmark [--listar] [--modelos m1,m2] [--rodadas N] [--casos id1,id2] [--tentativas N] [--com-fallback] [--pensar|--sem-pensar] [--opcoes \'{...}\'] [--salvar arq.json] | local <agente> [--task T-012] [--pasta <dir>] [--ler "<arqs>"] [--modelo <m>] [--pensar|--sem-pensar] [--tentativas N] [--sem-fallback] "<instrução>"',
  painel: 'uso: painel [--porta 4789] [--abrir]',
  servidor: 'uso: servidor [ligar | desligar | estado]',
  modelos: 'uso: modelos [filtro]',
  configurar: 'uso: configurar [--maquina|--global|global] [<ia> <papel> <modelo#esforço|->] | configurar [--maquina|--global] local ativo <sim|nao> | local modelo|fallback <m|-> | local provedor <nome> <url|-> [--chave-env VAR] [--contexto N] [--sem-partes] | local <papel> <m|-|nuvem>',
  'configurar-global': 'uso: configurar-global [<ia> <papel> <modelo#esforço|->] | configurar-global local ... | configurar-global --chat [--ia antigravity|claude|opencode]',
  especialidade: 'uso: especialidade <area> "<quando usar>"',
  sincronizar: 'uso: sincronizar [--simular]',
  iniciar: 'uso: iniciar [docsDir]',
  migrar: 'uso: migrar [--simular]',
  instalar: 'uso: instalar [--ia <ia,...>] [--remover] [--simular]',
  doutor: 'uso: doutor',
};

try {
  if (cmd === '--help' || cmd === '-h') {
    COMANDOS.ajuda();
  } else if (!Object.hasOwn(COMANDOS, cmd)) {
    throw new Error(`comando desconhecido: ${cmd}`);
  } else if (resto.includes('--help') || resto.includes('-h')) {
    dizer(AJUDA_CMD[cmd] || `uso: ${cmd}`);
  } else {
    const permitidas = new Set(OPCOES[cmd] || []);
    for (let i = 0; i < resto.length; i++) {
      const a = resto[i];
      if (COM_VALOR.has(resto[i - 1])) continue;
      if (/^--?[a-zA-Z][\w-]*$/.test(a) && !permitidas.has(a)) throw new Error(`opção desconhecida em ${cmd}: ${a}`);
    }
    await COMANDOS[cmd]();
  }
} catch (e) {
  process.stderr.write(`ERRO: ${e.message}\n`);
  process.exitCode = 1;
}
