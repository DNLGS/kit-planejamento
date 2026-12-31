// Vigia: compara o que o agente diz com o que o kit registrou e corta repetição que não leva a nada.
// Instrução em texto não bastou: agente aprovou sem rodar a suíte, disse FEITO sem gravar e repetiu a mesma chamada até o limite.
// Aqui só entra o que dá para medir. Quem fala com o agente é o hook de cada IA.
import { createHash } from 'node:crypto';
import { filaEmUso, lerDoEscriba } from './aprendizados.mjs';
import { comandoBuild, editouDesde, travaDoBuild } from './build.mjs';
import { barras, mesmo, noCheckout } from './caminhos.mjs';
import { perfilDe, semCorteDeSaida } from './escopo.mjs';
import { atualizar, lerEstado, travaAtiva } from './estado.mjs';
import { TRAVA_VELHA, travaDosTestes } from './testes.mjs';

const DIA = 24 * 3600e3;
const VERDE = ['PASSOU', 'INCOMPLETO'];
// Vezes que o mesmo comando roda sem edição no meio: cobre teste instável e serviço que demorou a subir.
const MAX_IGUAIS = 3;
const MAX_RECUSAS = 3;
const SO_OLHA = /^(?:(?:cd|Set-Location)\s+(?:"[^"]*"|\S+)\s*(?:&&|;)\s*)?(?:rtk\s+)?(?:git\s+\w+|grep|rg|select-string|sed|cat|head|tail|ls)\b/i;
const doKit = (comando, verbos) => new RegExp(`\\bcli\\.mjs["']?\\s+(?:${verbos})\\b`).test(comando);

// Resultado por pasta: "e.testes" guarda só o último, e a suíte de outra worktree apagaria a prova desta.
export function guardarProva(e, tipo, prova) {
  const outras = (e.provas[tipo] || []).filter((p) => !mesmo(p.raiz, prova.raiz) && Date.now() - p.inicio < DIA);
  e.provas[tipo] = [...outras, prova];
}

// Suíte ou build que rodou durante o trabalho deste agente, na pasta dele. mudou = houve edição depois.
function provaDe(e, a, raiz, tipo) {
  const p = (e.provas[tipo] || []).find((x) => mesmo(x.raiz, raiz));
  if (!p || p.inicio < a.inicio) return null;
  const mudou = tipo === 'build' ? editouDesde(raiz, Object.values(e.semBuild), p.inicio)
    : Object.entries(e.sujo).some(([f, q]) => q >= p.inicio && noCheckout(raiz, f));
  return { ...p, verde: VERDE.includes(p.status), mudou };
}

// Prova fresca no checkout (mesmo que gerada por subagente/programador): verde, mesmo comando e sem edição posterior.
export function provaFresca(cfg, raiz, tipo) {
  if (!cfg?.ativo) return null;
  const e = lerEstado(cfg.principal);
  const p = (e.provas?.[tipo] || []).find((x) => mesmo(x.raiz, raiz))
    || (tipo === 'build' && e.build && mesmo(e.build.raiz, raiz) ? e.build : null)
    || (tipo === 'suite' && e.testes && mesmo(e.testes.raiz, raiz) ? e.testes : null);
  if (!p || !VERDE.includes(p.status)) return null;
  // rodarSuite grava a prova com testReport; o hook, com test. As duas são a mesma suíte.
  const atuais = (tipo === 'build' ? [comandoBuild({ ...cfg, raiz })?.comando] : [cfg.comandos?.test, cfg.comandos?.testReport])
    .filter(Boolean).map(normalizarCmd);
  if (p.comando && atuais.length && !atuais.includes(normalizarCmd(p.comando))) return null;
  const mudou = tipo === 'build'
    ? editouDesde(raiz, Object.values(e.semBuild || {}), p.inicio)
    : Object.entries(e.sujo || {}).some(([f, q]) => q >= p.inicio && noCheckout(raiz, f));
  return mudou ? null : p;
}

const normalizarCmd = (c) => barras(String(c || '')).replace(/(?<!:)\/{2,}/g, '/').replace(/^rtk\s+(proxy\s+)?/, '').replace(/\s+/g, ' ').trim();
const semPrefixoCd = (c) => {
  const m = c.match(/^(?:cd(?:\s+\/d)?|chdir|Set-Location(?:\s+-(?:Literal)?Path)?)\s+("[^"$`\r\n]+"|'[^'\r\n]+'|[^\s;&|"'`$]+)\s*(?:&&|;)\s*/i);
  return m ? c.slice(m[0].length) : c;
};

// Quando um subagente (ex.: programador) roda exatamente o comando da suíte ou build com exit 0, registra a prova para evitar re-execução duplicada.
export function registrarProvaComando(cfg, { comando, raiz, sessao = null } = {}) {
  if (!cfg?.ativo || !comando) return null;
  const pasta = raiz || cfg.raiz;
  const limpo = normalizarCmd(semPrefixoCd(semCorteDeSaida(comando)));
  if (!limpo) return null;
  const cmdTest = cfg.comandos?.test ? normalizarCmd(cfg.comandos.test) : '';
  const cmdBuild = comandoBuild({ ...cfg, raiz: pasta })?.comando ? normalizarCmd(comandoBuild({ ...cfg, raiz: pasta }).comando) : '';
  const ehSuite = Boolean(cmdTest && limpo === cmdTest);
  const ehBuild = Boolean(cmdBuild && limpo === cmdBuild);
  if (!ehSuite && !ehBuild) return null;
  const agora = Date.now();
  atualizar(cfg.principal, (e) => {
    if (ehSuite) {
      e.testes = { status: 'PASSOU', inicio: agora, raiz: pasta, comando: cfg.comandos.test, sessao: sessao || null, origem: 'comando' };
      guardarProva(e, 'suite', { status: 'PASSOU', inicio: agora, raiz: pasta, comando: cfg.comandos.test, resumo: 'comando de suíte verde' });
    }
    if (ehBuild) {
      const cmdRealBuild = comandoBuild({ ...cfg, raiz: pasta }).comando;
      e.build = { status: 'PASSOU', inicio: agora, raiz: pasta, comando: cmdRealBuild, sessao: sessao || null, origem: 'comando' };
      guardarProva(e, 'build', { status: 'PASSOU', inicio: agora, raiz: pasta, comando: cmdRealBuild, resumo: 'comando de build verde' });
    }
  });
  return ehSuite ? 'suite' : 'build';
}

const pastaDe = (cfg, a) => a.worktree || cfg.raiz;

// Agente retomado pelo orquestrador ou pela cobrança: o que ele repetiu antes não pesa mais.
export function retomar(a) {
  a.retomado = Date.now();
  delete a.iguais;
  delete a.recusas;
  delete a.acoesRev;
  delete a.registrado;
}

// Durante o trabalho: conta o que o agente faz e devolve { texto, caixa } quando a chamada não deve passar. motivo = recusa das outras travas.
export function acompanhar(cfg, e, a, { ia, acao, comando, caminho, faixa, motivo }) {
  const cmd = semCorteDeSaida(comando).replace(/\s+/g, ' ');
  const chave = createHash('sha1').update(JSON.stringify([acao, cmd || barras(caminho || ''), faixa || null])).digest('hex').slice(0, 10);
  const local = (ia || a.ia) === 'ollama'; // o executor local já corta a repetição dele
  if (motivo) {
    if (local) return null;
    const n = ((a.recusas ||= {})[chave] || 0) + 1;
    a.recusas[chave] = n;
    if (n < MAX_RECUSAS) return null;
    return {
      texto: `${motivo}\nPARE: esta mesma chamada já foi recusada ${n} vezes e não vai passar. Termine agora com FALTA: <arquivo ou comando> — <motivo>`,
      caixa: [{ tipo: 'bloqueio', texto: motivo }, ...(n === MAX_RECUSAS ? [{ tipo: 'vigia', texto: 'insistiu na mesma chamada recusada' }] : [])],
    };
  }
  if (['editar', 'criar'].includes(acao) || (acao === 'shell' && doKit(cmd, 'trocar'))) {
    a.gravou = (a.gravou || 0) + 1;
    delete a.iguais;
    return null;
  }
  if (!local && perfilDe(a.agente).base === 'revisor' && ['ler', 'buscar', 'listar', 'shell'].includes(acao)) {
    const baseRev = Number(cfg.limites?.maxAcoesRevisor ?? 0);
    if (baseRev > 0) {
      // Quando configurado positivamente, escala o teto em revisão de lote ou diff cortado.
      const extraLote = baseRev === 6 && Array.isArray(a.tasks) && a.tasks.length > 1 ? (a.tasks.length - 1) * 3 : 0;
      const extraDiff = baseRev === 6 && a.diffCortado ? 4 : 0;
      const tetoRev = baseRev + extraLote + extraDiff;
      a.acoesRev = (a.acoesRev || 0) + 1;
      if (a.acoesRev > tetoRev) {
        return {
          texto: `teto de ${tetoRev} leituras/buscas do revisor atingido: o DIFF, o contexto de LER e a checagem de chamadores já vieram no pacote. Encerre agora devolvendo o VEREDITO (ou FALTA se algo bloqueante realmente faltar).`,
          caixa: [{ tipo: 'vigia', texto: `revisor excedeu ${tetoRev} ações de leitura/busca` }],
        };
      }
    }
  }
  if (acao !== 'shell') return null;
  if (!local) {
    const tipo = doKit(cmd, 'testar') ? 'suite' : doKit(cmd, 'compilar') ? 'build' : null;
    if (tipo) {
      const trava = tipo === 'build' ? travaDoBuild(pastaDe(cfg, a)) : travaDosTestes(cfg.principal);
      if (travaAtiva(trava, tipo === 'suite' ? TRAVA_VELHA : 12 * 60e3)) {
        const oque = tipo === 'suite' ? 'a suíte' : 'o build';
        return {
          texto: `${oque} já está rodando agora em segundo plano. Não rode de novo nem faça polling: encerre o turno sem chamar ferramentas e aguarde a notificação de término.`,
          caixa: [{ tipo: 'vigia', texto: `quis repetir ${oque} ainda em andamento` }],
        };
      }
    }
    const p = tipo && provaDe(e, a, pastaDe(cfg, a), tipo);
    if (p?.verde && !p.mudou) {
      const oque = tipo === 'suite' ? 'a suíte' : 'o build';
      return {
        texto: `${oque} já rodou às ${new Date(p.inicio).toLocaleTimeString('pt-BR')} e nada mudou depois: ${p.status}${p.resumo ? ` (${p.resumo})` : ''}. Não rode de novo: use este resultado${tipo === 'suite' ? '; detalhe em .kit/relatorio-testes.md' : ''}`,
        caixa: [{ tipo: 'vigia', texto: `quis repetir ${oque} já verde` }],
      };
    }
    const n = ((a.iguais ||= {})[chave] || 0) + 1;
    if (n > MAX_IGUAIS) {
      return {
        texto: `este comando já rodou ${MAX_IGUAIS} vezes sem nenhuma edição no meio: o resultado não vai mudar. Corrija o que ele apontou ou termine com FALTA: <o que impede>`,
        caixa: [{ tipo: 'vigia', texto: 'repetiu o mesmo comando sem editar nada' }],
      };
    }
    a.iguais[chave] = n;
  }
  if (!SO_OLHA.test(cmd) && !doKit(cmd, 'ler')) a.rodou = (a.rodou || 0) + 1;
  return null;
}

const tem = (texto, nome) => new RegExp(`^\\W*(?:${nome})\\b\\W*(?!nenhum|nada\\b)[^\\W_]`, 'im').test(texto);
const DISSE_QUE_TESTOU = /^\W*TESTES\b(?!.*\bn[ãa]o rode)(?=.*\b(?:pass(?:ou|aram|ando)|falh(?:ou|aram|ando)|verdes?)\b)/im;

// No fim: o que o relato afirma e o registro desmente. Devolve { tipo, texto, caixa } ou null.
export function conferirRelato(cfg, e, a, { texto, veredito, semVeredito }) {
  const { base, escreve } = perfilDe(a.agente);
  const raiz = pastaDe(cfg, a);
  const tipo = base === 'verificador' && (cfg.comandos.test || cfg.comandos.testReport) ? 'suite'
    : base === 'construtor' && comandoBuild({ ...cfg, raiz }) ? 'build' : null;
  // semProva: aprovou numa mensagem anterior, sem prova, e encerrou sem repetir o veredito.
  if (tipo && (veredito === 'APROVADO' || (!veredito && a.semProva))) {
    const p = provaDe(e, a, raiz, tipo);
    if (!p?.verde || (p.mudou && p.inicio < (a.retomado || 0))) {
      const nome = tipo === 'suite' ? 'suíte' : 'build';
      const fato = !p ? 'não rodou neste trabalho' : p.verde ? 'rodou antes da última edição' : `terminou ${p.status}`;
      return {
        tipo: 'prova',
        texto: `VEREDITO: APROVADO não foi gravado: ${nome} ${fato}, em ${raiz}. Rode agora o comando "${nome}" de COMANDOS PERMITIDOS e repita o retorno com o veredito que ele der. Não dá para rodar → "VEREDITO: REPROVADO - AMBIENTE" e o que falta`,
        caixa: `aprovou sem prova: ${nome} ${fato}`,
      };
    }
  }
  if (semVeredito) {
    return { tipo: 'veredito', texto: 'faltou o veredito. Repita o retorno terminando com "VEREDITO: APROVADO" ou "VEREDITO: REPROVADO"', caixa: 'terminou sem VEREDITO e foi cobrado' };
  }
  if (base === 'escriba' && filaEmUso(cfg.principal)) {
    const novos = lerDoEscriba(texto);
    const mPend = String(texto || '').match(/^\W*PENDENTES\W+(\d+)\b/im);
    const declarouPendentes = mPend ? Number(mPend[1]) : 0;
    const temVereditoOk = /(?:^\W*VEREDITO\W+|\bVEREDITO\**:\W*)(APROVADO|OK)\b/im.test(texto);
    if (declarouPendentes > 0 && !novos.length) {
      return {
        tipo: 'escriba',
        texto: `você informou PENDENTES: ${declarouPendentes}, mas nenhuma seção "## <título>" válida (com CAUSA: e SOLUCAO:) foi reconhecida. Repita o retorno completo com cada aprendizado em "## <título>" + TIPO/SINTOMA/CAUSA/SOLUCAO/ONDE/ORIGEM/GERAL e termine com "VEREDITO: OK"`,
        caixa: 'escriba declarou PENDENTES sem seções válidas',
      };
    }
    if (!novos.length && !(temVereditoOk && /^\W*PENDENTES\W+0\b/im.test(texto))) {
      return {
        tipo: 'escriba',
        texto: 'retorno do escriba incompleto: devolva PENDENTES: <N>, DESCARTADOS: <resumo>, VEREDITO: OK e as seções "## <título>" com CAUSA: e SOLUCAO: (ou PENDENTES: 0 e VEREDITO: OK se descartou tudo).',
        caixa: 'escriba encerrou sem gravar nem zerar fila',
      };
    }
  }
  if (!['teste', 'codigo'].includes(escreve)) return null;
  if (!a.gravou && tem(texto, 'FEITO') && !tem(texto, 'FALTA|ESCALAR') && !/^\W*ARQ\b\W*nenhum/im.test(texto)) {
    return {
      tipo: 'gravou',
      texto: 'o retorno diz FEITO, mas você não gravou nenhum arquivo. Grave agora o que falta em ARQ. Não havia nada a mudar → repita o retorno com "ARQ: nenhum" e o porquê. Não consegue → FALTA: <arquivo ou informação> — <motivo>',
      caixa: 'disse FEITO sem gravar arquivo',
    };
  }
  if (a.ia !== 'ollama' && !a.rodou && DISSE_QUE_TESTOU.test(texto)) {
    return {
      tipo: 'testou',
      texto: 'o retorno traz resultado de TESTES, mas você não rodou nenhum comando. Rode o teste da task (COMANDOS PERMITIDOS) e repita o retorno com o resultado real. Não dá para rodar → "TESTES: não rodei: <motivo>"',
      caixa: 'relatou resultado de teste sem rodar comando',
    };
  }
  return null;
}
