// Analisador determinístico (sem LLM) de métricas do kit: cruza custo.jsonl, atividade.jsonl e melhorias.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { arquivoAtividade } from './atividade.mjs';
import { INSTALADO, lerJson } from './config.mjs';
import { lerExecucoes } from './custo.mjs';
import { listarMelhorias } from './melhorias.mjs';

function lerAtividadeCompleta() {
  const f = arquivoAtividade();
  if (!fs.existsSync(f)) return [];
  const itens = [];
  for (const linha of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!linha.trim()) continue;
    try { itens.push(JSON.parse(linha)); } catch { /* linha parcial */ }
  }
  return itens;
}

const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : null);
const arred = (n, casas = 1) => Number((Number(n) || 0).toFixed(casas));
const pad2 = (n) => String(n).padStart(2, '0');

function diaLocal(valor) {
  const ms = typeof valor === 'number' ? valor : Date.parse(String(valor || ''));
  if (!Number.isFinite(ms)) return String(valor || '').slice(0, 10);
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dataHoraLocal(valor) {
  const ms = typeof valor === 'number' ? valor : Date.parse(String(valor || ''));
  if (!Number.isFinite(ms)) return String(valor || '').slice(0, 16).replace('T', ' ');
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function normalizarMotivoBloqueio(texto) {
  const limpo = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!limpo) return '(sem detalhe)';
  return limpo.length > 90 ? `${limpo.slice(0, 90)}…` : limpo;
}

function resumirBloco(execs, atividades) {
  const acoes = atividades.filter((a) => a.tipo === 'acao').length;
  const bloqueios = atividades.filter((a) => a.tipo === 'bloqueio').length;
  let aprovados = 0;
  let reprovados = 0;
  let ambiente = 0;
  let ms = 0;
  for (const x of execs) {
    ms += Number(x.ms || 0);
    if (x.veredito === 'APROVADO') aprovados++;
    else if (x.veredito === 'REPROVADO' && x.ambiente) ambiente++;
    else if (x.veredito === 'REPROVADO') reprovados++;
  }
  const julgados = aprovados + reprovados + ambiente;
  return {
    execucoes: execs.length,
    mediaMs: execs.length ? Math.round(ms / execs.length) : 0,
    aprovados,
    reprovados,
    ambiente,
    taxaAprovacao: pct(aprovados, julgados),
    acoes,
    bloqueios,
    taxaBloqueio: pct(bloqueios, acoes),
  };
}

export function analisarMetricas({ projeto = '', dias = 0, desde = '' } = {}) {
  const corteMs = desde
    ? Date.parse(desde)
    : (dias > 0 ? Date.now() - (dias * 24 * 3600e3) : 0);
  const corteIso = Number.isFinite(corteMs) && corteMs > 0 ? new Date(corteMs).toISOString() : '';

  const execs = lerExecucoes().filter((x) => (!projeto || x.projeto === projeto) && (!corteIso || (x.quando || '') >= corteIso));
  const atividades = lerAtividadeCompleta().filter((x) => {
    if (x.tipo === 'stream') return false;
    if (projeto && x.projeto !== projeto) return false;
    if (corteMs && Number.isFinite(corteMs) && (x.ts || Date.parse(x.quando || '')) < corteMs) return false;
    return true;
  });
  const melhorias = listarMelhorias({ projeto });

  const instInfo = lerJson(path.join(INSTALADO(), 'instalado.json')).valor;
  const instaladoEm = instInfo?.quando || '';
  const instaladoMs = instaladoEm ? Date.parse(instaladoEm) : 0;

  let tempoTotalMs = 0;
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let tokensCache = 0;
  let tokensGravacao = 0;
  let custoUsd = 0;
  let aprovados = 0;
  let reprovados = 0;
  let reprovadosAmbiente = 0;
  const tasksSet = new Set();
  const porProjeto = new Map();
  const porAgente = new Map();
  const porDia = new Map();

  for (const x of execs) {
    const ms = Number(x.ms || 0);
    const tIn = Number(x.tokens?.entrada || 0);
    const tOut = Number(x.tokens?.saida || 0);
    const tCache = Number(x.tokens?.cache || 0);
    const usd = Number(x.custoUsd || 0);

    tempoTotalMs += ms;
    tokensEntrada += tIn;
    tokensSaida += tOut;
    tokensCache += tCache;
    tokensGravacao += Number(x.tokens?.gravacao || 0);
    custoUsd += usd;
    if (x.task) tasksSet.add(`${x.projeto}|${x.task}`);

    if (x.veredito === 'APROVADO') aprovados++;
    else if (x.veredito === 'REPROVADO' && x.ambiente) reprovadosAmbiente++;
    else if (x.veredito === 'REPROVADO') reprovados++;

    const proj = x.projeto || '(sem projeto)';
    if (!porProjeto.has(proj)) porProjeto.set(proj, { projeto: proj, tasks: new Set(), execucoes: 0, ms: 0, aprovados: 0, reprovados: 0, ambiente: 0, custoUsd: 0 });
    const pp = porProjeto.get(proj);
    pp.execucoes++;
    pp.ms += ms;
    pp.custoUsd += usd;
    if (x.task) pp.tasks.add(x.task);
    if (x.veredito === 'APROVADO') pp.aprovados++;
    else if (x.veredito === 'REPROVADO' && x.ambiente) pp.ambiente++;
    else if (x.veredito === 'REPROVADO') pp.reprovados++;

    const agChave = `${x.agente || '?'}|${x.ia || '?'}`;
    if (!porAgente.has(agChave)) {
      porAgente.set(agChave, { agente: x.agente || '?', ia: x.ia || '?', execucoes: 0, ms: 0, aprovados: 0, reprovados: 0, ambiente: 0, tokensEntrada: 0, tokensSaida: 0, tokensCache: 0, custoUsd: 0, acoes: 0 });
    }
    const pa = porAgente.get(agChave);
    pa.execucoes++;
    pa.ms += ms;
    pa.tokensEntrada += tIn;
    pa.tokensSaida += tOut;
    pa.tokensCache += tCache;
    pa.custoUsd += usd;
    if (x.veredito === 'APROVADO') pa.aprovados++;
    else if (x.veredito === 'REPROVADO' && x.ambiente) pa.ambiente++;
    else if (x.veredito === 'REPROVADO') pa.reprovados++;

    const dia = diaLocal(x.quando);
    if (dia) {
      if (!porDia.has(dia)) porDia.set(dia, { dia, execucoes: 0, ms: 0, aprovados: 0, reprovados: 0, bloqueios: 0, custoUsd: 0 });
      const pd = porDia.get(dia);
      pd.execucoes++;
      pd.ms += ms;
      pd.custoUsd += usd;
      if (x.veredito === 'APROVADO') pd.aprovados++;
      else if (x.veredito === 'REPROVADO' && !x.ambiente) pd.reprovados++;
    }
  }

  let acoesTotal = 0;
  let acoesOrquestrador = 0;
  let bloqueiosTotal = 0;
  let vigiasTotal = 0;
  let provasReaproveitadas = 0;
  let revisoesSemLlm = 0;
  const testes = { passou: 0, falhou: 0 };
  const builds = { passou: 0, falhou: 0, msTotal: 0, amostrasMs: 0 };
  const verificacoes = { aprovado: 0, reprovado: 0 };
  const motivosBloqueio = new Map();

  for (const a of atividades) {
    const dia = diaLocal(a.ts || a.quando);
    if (a.extra?.reaproveitado) provasReaproveitadas++;
    if (a.tipo === 'revisao-rapida' && a.extra?.ok && !a.extra?.precisaRevisorLlm) revisoesSemLlm++;
    if (a.tipo === 'acao') {
      acoesTotal++;
      if (!a.agente || a.agente === 'orquestrador') acoesOrquestrador++;
      else {
        const k = `${a.agente}|${a.ia || '?'}`;
        if (porAgente.has(k)) porAgente.get(k).acoes++;
      }
    } else if (a.tipo === 'bloqueio') {
      bloqueiosTotal++;
      const m = normalizarMotivoBloqueio(a.detalhe);
      motivosBloqueio.set(m, (motivosBloqueio.get(m) || 0) + 1);
      if (dia && porDia.has(dia)) porDia.get(dia).bloqueios++;
    } else if (a.tipo === 'vigia') {
      vigiasTotal++;
    } else if (a.tipo === 'teste') {
      if (/^PASSOU\b/i.test(a.detalhe || '')) testes.passou++;
      else if (/^FALHOU\b/i.test(a.detalhe || '')) testes.falhou++;
    } else if (a.tipo === 'build') {
      const m = String(a.detalhe || '').match(/^(PASSOU|FALHOU)\s*(?:\((\d+)s\))?/i);
      if (m) {
        if (m[1].toUpperCase() === 'PASSOU') builds.passou++;
        else builds.falhou++;
        if (m[2]) { builds.msTotal += Number(m[2]) * 1000; builds.amostrasMs++; }
      }
    } else if (a.tipo === 'verificar') {
      if (a.extra?.veredito === 'APROVADO' || /APROVADO/.test(a.detalhe || '')) verificacoes.aprovado++;
      else if (a.extra?.veredito === 'REPROVADO' || /REPROVADO/.test(a.detalhe || '')) verificacoes.reprovado++;
    }
  }

  const melhoriasPorTipo = {};
  let melhoriasVoltou = 0;
  let melhoriasRecentes = 0;
  for (const m of melhorias) {
    melhoriasPorTipo[m.tipo] = (melhoriasPorTipo[m.tipo] || 0) + m.vezes;
    if (m.voltou) melhoriasVoltou++;
    melhoriasRecentes += Number(m.vezesRecentes || 0);
  }

  let comparativoInstalacao = null;
  if (instaladoMs && Number.isFinite(instaladoMs)) {
    const execsAntes = execs.filter((x) => Date.parse(x.quando || '') < instaladoMs);
    const execsDepois = execs.filter((x) => Date.parse(x.quando || '') >= instaladoMs);
    const ativAntes = atividades.filter((x) => (x.ts || Date.parse(x.quando || '')) < instaladoMs);
    const ativDepois = atividades.filter((x) => (x.ts || Date.parse(x.quando || '')) >= instaladoMs);
    if ((execsAntes.length || ativAntes.length) && (execsDepois.length || ativDepois.length)) {
      comparativoInstalacao = {
        instaladoEm,
        antes: resumirBloco(execsAntes, ativAntes),
        depois: resumirBloco(execsDepois, ativDepois),
      };
    }
  }

  const julgados = aprovados + reprovados + reprovadosAmbiente;
  const totalEntradaComCache = tokensEntrada + tokensCache + tokensGravacao;

  return {
    filtro: { projeto: projeto || null, dias: dias || null, desde: corteIso || null },
    periodo: execs.length ? { inicio: execs[0].quando, fim: execs.at(-1).quando } : null,
    resumo: {
      projetos: porProjeto.size,
      tasks: tasksSet.size,
      execucoes: execs.length,
      tempoTotalMs,
      subagentesPorTask: tasksSet.size > 0 ? arred(execs.length / tasksSet.size, 1) : null,
      acoesPorTask: tasksSet.size > 0 ? arred(acoesTotal / tasksSet.size, 1) : null,
      tempoMedioPorTaskMs: tasksSet.size > 0 ? Math.round(tempoTotalMs / tasksSet.size) : 0,
      provasReaproveitadas,
      revisoesSemLlm,
      aprovados,
      reprovados,
      reprovadosAmbiente,
      taxaAprovacao: pct(aprovados, julgados),
      tokensEntrada,
      tokensSaida,
      tokensCache,
      tokensGravacao,
      taxaCacheHit: pct(tokensCache, totalEntradaComCache),
      custoUsd: arred(custoUsd, 4),
    },
    qualidade: {
      testes,
      builds: {
        passou: builds.passou,
        falhou: builds.falhou,
        mediaSeg: builds.amostrasMs ? Math.round(builds.msTotal / builds.amostrasMs / 1000) : null,
      },
      verificacoes,
    },
    atrito: {
      acoesTotal,
      acoesOrquestrador,
      pctOrquestrador: pct(acoesOrquestrador, acoesTotal),
      bloqueiosTotal,
      taxaBloqueio: pct(bloqueiosTotal, acoesTotal),
      vigiasTotal,
      topBloqueios: [...motivosBloqueio.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([motivo, vezes]) => ({ motivo, vezes })),
      melhoriasAbertas: melhorias.length,
      melhoriasPorTipo,
      melhoriasVoltou,
      melhoriasRecentes,
    },
    projetos: [...porProjeto.values()]
      .map((p) => ({ ...p, tasks: p.tasks.size, custoUsd: arred(p.custoUsd, 4) }))
      .sort((a, b) => b.ms - a.ms),
    agentes: [...porAgente.values()]
      .map((a) => ({ ...a, mediaMs: a.execucoes ? Math.round(a.ms / a.execucoes) : 0, custoUsd: arred(a.custoUsd, 4) }))
      .sort((a, b) => b.ms - a.ms),
    tendenciaDiaria: [...porDia.values()]
      .map((d) => ({ ...d, custoUsd: arred(d.custoUsd, 4) }))
      .sort((a, b) => a.dia.localeCompare(b.dia))
      .slice(-7),
    comparativoInstalacao,
  };
}

const fmtTempo = (ms) => {
  if (!ms) return '0s';
  if (ms < 60000) return `${Math.round(ms / 1000)}s`;
  const min = ms / 60000;
  return min >= 60 ? `${(min / 60).toFixed(1)}h` : `${min.toFixed(1)}min`;
};

const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function formatarAnalise(d) {
  const { resumo: r, qualidade: q, atrito: a } = d;
  if (!r.execucoes && !a.acoesTotal && !a.melhoriasAbertas) {
    return 'Nenhuma métrica registrada para o filtro informado.';
  }
  const linhas = [];
  const escopo = d.filtro.projeto ? `projeto ${d.filtro.projeto}` : 'todos os projetos';
  const janela = d.filtro.dias ? ` · últimos ${d.filtro.dias} dia(s)` : '';
  const periodo = d.periodo ? ` (${diaLocal(d.periodo.inicio)} a ${diaLocal(d.periodo.fim)})` : '';
  linhas.push(`ANÁLISE DO KIT — ${escopo}${janela}${periodo}`);
  linhas.push('');

  const aprovTxt = r.taxaAprovacao !== null
    ? `${r.taxaAprovacao}% (${r.aprovados} aprov · ${r.reprovados} reprov${r.reprovadosAmbiente ? ` · ${r.reprovadosAmbiente} amb` : ''})`
    : 'sem vereditos';
  linhas.push('RESUMO');
  linhas.push(`  execuções: ${r.execucoes} (${r.tasks} tasks · ${r.projetos} projeto(s)) · tempo: ${fmtTempo(r.tempoTotalMs)}`);
  linhas.push(`  aprovação: ${aprovTxt}`);
  if (r.tokensEntrada || r.tokensSaida || r.tokensCache || r.custoUsd > 0) {
    const cacheTxt = r.taxaCacheHit !== null ? ` · cache hit ${r.taxaCacheHit}%` : '';
    linhas.push(`  tokens: in ${fmtTok(r.tokensEntrada)} · out ${fmtTok(r.tokensSaida)} · cache ${fmtTok(r.tokensCache)}${r.tokensGravacao ? ` · gravação ${fmtTok(r.tokensGravacao)}` : ''}${cacheTxt}${r.custoUsd > 0 ? ` · ~$${r.custoUsd.toFixed(4)}` : ''}`);
  } else {
    linhas.push('  tokens/custo: 0 (sem registros de token no período)');
  }

  const partesQual = [];
  if (q.testes.passou || q.testes.falhou) partesQual.push(`testes ${q.testes.passou}/${q.testes.passou + q.testes.falhou} ok`);
  if (q.builds.passou || q.builds.falhou) partesQual.push(`builds ${q.builds.passou}/${q.builds.passou + q.builds.falhou} ok${q.builds.mediaSeg !== null ? ` (média ${q.builds.mediaSeg}s)` : ''}`);
  if (q.verificacoes.aprovado || q.verificacoes.reprovado) partesQual.push(`verificar ${q.verificacoes.aprovado}/${q.verificacoes.aprovado + q.verificacoes.reprovado} ok`);
  if (partesQual.length) linhas.push(`  qualidade: ${partesQual.join(' · ')}`);

  linhas.push('');
  linhas.push('ATRITO E EFICIÊNCIA');
  const bloqPct = a.taxaBloqueio !== null ? ` (${a.taxaBloqueio}%)` : '';
  const orqPct = a.pctOrquestrador !== null ? ` · orquestrador ${a.pctOrquestrador}%` : '';
  linhas.push(`  ações: ${a.acoesTotal}${orqPct} · bloqueios: ${a.bloqueiosTotal}${bloqPct} · vigia: ${a.vigiasTotal}`);
  if (r.tasks > 0) {
    linhas.push(`  voltas/task: ${r.subagentesPorTask} subagentes/task · ${r.acoesPorTask} ações/task · média ${fmtTempo(r.tempoMedioPorTaskMs)}/task`);
  }
  if (r.revisoesSemLlm || r.provasReaproveitadas) {
    linhas.push(`  economia sem LLM: ${r.revisoesSemLlm} revisão(ões) sem LLM · ${r.provasReaproveitadas} prova(s) reaproveitada(s)`);
  }
  const tiposMel = Object.entries(a.melhoriasPorTipo).map(([k, v]) => `${k}: ${v}`).join(' · ');
  linhas.push(`  caixa de melhorias: ${a.melhoriasAbertas} grupo(s) aberto(s)${tiposMel ? ` (${tiposMel})` : ''}${a.melhoriasVoltou ? ` · ${a.melhoriasVoltou} VOLTOU` : ''}`);
  if (a.topBloqueios.length) {
    linhas.push('  top bloqueios:');
    for (const b of a.topBloqueios.slice(0, 5)) linhas.push(`    - ${b.vezes}x ${b.motivo}`);
  }

  if (d.projetos.length > 1) {
    linhas.push('');
    linhas.push('POR PROJETO');
    for (const p of d.projetos) {
      linhas.push(`  ${p.projeto} · ${p.tasks} tasks · ${p.execucoes}x · ${fmtTempo(p.ms)} · ${p.aprovados} aprov / ${p.reprovados} reprov${p.custoUsd > 0 ? ` · ~$${p.custoUsd.toFixed(4)}` : ''}`);
    }
  }

  if (d.agentes.length) {
    linhas.push('');
    linhas.push('POR AGENTE');
    for (const ag of d.agentes) {
      const tok = (ag.tokensEntrada + ag.tokensSaida) > 0 ? ` · ${fmtTok(ag.tokensEntrada + ag.tokensSaida)} tok` : '';
      const usd = ag.custoUsd > 0 ? ` ~$${ag.custoUsd.toFixed(4)}` : '';
      const ac = ag.acoes ? ` · ${ag.acoes} ações` : '';
      const rev = (ag.aprovados || ag.reprovados) ? ` · ${ag.aprovados} aprov / ${ag.reprovados} reprov` : '';
      linhas.push(`  ${ag.agente} (${ag.ia}) · ${ag.execucoes}x · ${fmtTempo(ag.ms)} (média ${fmtTempo(ag.mediaMs)})${rev}${ac}${tok}${usd}`);
    }
  }

  if (d.comparativoInstalacao) {
    const { antes, depois, instaladoEm } = d.comparativoInstalacao;
    linhas.push('');
    linhas.push(`ANTES vs DEPOIS DA ÚLTIMA INSTALAÇÃO (${dataHoraLocal(instaladoEm)})`);
    linhas.push(`  antes : ${antes.execucoes}x · média ${fmtTempo(antes.mediaMs)} · aprov ${antes.taxaAprovacao ?? '-'}% · bloqueio ${antes.taxaBloqueio ?? '-'}% (${antes.bloqueios}/${antes.acoes})`);
    linhas.push(`  depois: ${depois.execucoes}x · média ${fmtTempo(depois.mediaMs)} · aprov ${depois.taxaAprovacao ?? '-'}% · bloqueio ${depois.taxaBloqueio ?? '-'}% (${depois.bloqueios}/${depois.acoes})`);
  }

  if (d.tendenciaDiaria.length > 1) {
    linhas.push('');
    linhas.push('TENDÊNCIA DIÁRIA');
    for (const td of d.tendenciaDiaria) {
      linhas.push(`  ${td.dia} · ${td.execucoes}x · ${fmtTempo(td.ms)} · ${td.aprovados} aprov / ${td.reprovados} reprov · ${td.bloqueios} bloq${td.custoUsd > 0 ? ` · ~$${td.custoUsd.toFixed(4)}` : ''}`);
    }
  }

  return linhas.join('\n');
}
