// Vigia: compara o que o agente diz com o que o kit registrou e corta repetição que não leva a nada.
// Instrução em texto não bastou: agente aprovou sem rodar a suíte, disse FEITO sem gravar e repetiu a mesma chamada até o limite.
// Aqui só entra o que dá para medir. Quem fala com o agente é o hook de cada IA.
import { createHash } from 'node:crypto';
import { comandoBuild, editouDesde, travaDoBuild } from './build.mjs';
import { barras, mesmo, noCheckout } from './caminhos.mjs';
import { perfilDe, semCorteDeSaida } from './escopo.mjs';
import { travaAtiva } from './estado.mjs';
import { travaDosTestes } from './testes.mjs';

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

const pastaDe = (cfg, a) => a.worktree || cfg.raiz;

// Agente retomado pelo orquestrador ou pela cobrança: o que ele repetiu antes não pesa mais.
export function retomar(a) {
  a.retomado = Date.now();
  delete a.iguais;
  delete a.recusas;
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
  if (acao !== 'shell') return null;
  if (!local) {
    const tipo = doKit(cmd, 'testar') ? 'suite' : doKit(cmd, 'compilar') ? 'build' : null;
    if (tipo) {
      const trava = tipo === 'build' ? travaDoBuild(pastaDe(cfg, a)) : travaDosTestes(cfg.principal);
      if (travaAtiva(trava, 12 * 60e3)) {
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
