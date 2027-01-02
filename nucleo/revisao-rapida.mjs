// Gate determinístico de diff (sem LLM): confere ARQ, segredos, testes, assinaturas públicas e chamadores antes do revisor LLM.
import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { registrarAtividade } from './atividade.mjs';
import { barras, casa, ehConfigDeLint, ehDocumento, ehTeste, lerTexto, mesmo, relativo, temGit, temSvn } from './caminhos.mjs';
import { atualizar, lerEstado } from './estado.mjs';
import { dependentes, montarLigacoes, temLigacoes } from './ligacoes.mjs';
import { diffLinhas } from './pacote.mjs';
import { indiceDe, listarArquivos } from './procurar.mjs';
import { ehSegredo } from './seguranca.mjs';
import { acharTask, direta, ehRiscoAlto, listarTasks } from './tarefas.mjs';

const SEGREDO_LITERAL = /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----|\b(?:ghp_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{24,}|AKIA[0-9A-Z]{16})\b/;
const INTERNO_KIT = /^\.(kit|worktrees|claude|opencode|agents)\//;

// Declarações públicas por linguagem (usadas para detectar mudança de assinatura em linhas removidas do diff).
const RE_ASSINATURA = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*(?:public|protected|internal)\s+(?:(?:static|virtual|override|abstract|async|sealed|partial|extern|readonly)\s+)*[\w<>[\],.?\s]+\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:class\s+)?(?:procedure|function|property)\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)/i,
  /^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z]\w*)/,
  /^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)\s*\(/,
  /^type\s+([A-Z]\w*)\s+/,
];

function normalizarLinhaAssinatura(l) {
  return String(l || '').replace(/\s+/g, ' ').trim();
}

export function extrairSimboloAssinatura(linha) {
  const s = String(linha || '');
  for (const re of RE_ASSINATURA) {
    const m = s.match(re);
    if (m?.[1] && m[1].length >= 2) return m[1];
  }
  return '';
}

function decodificarLinha(l) {
  const b = Buffer.from(l, 'latin1');
  return isUtf8(b) ? b.toString() : new TextDecoder('windows-1252').decode(b);
}

const DELPHI_FONTE = /\.(pas|dpr|dpk|inc)$/i;
const DELPHI_IMPL_METODO = /^\s*(?:class\s+)?(?:procedure|function|property)\s+[A-Za-z_]\w*\./i;

// Confere se uma declaração Delphi está na seção interface com visibilidade pública (ignora private/protected e implementation).
export function ehAssinaturaPublicaDelphi(textoAntes, numLinha, linha) {
  if (DELPHI_IMPL_METODO.test(String(linha || ''))) return false;
  if (!textoAntes) return true;
  const linhas = String(textoAntes).split(/\r?\n/);
  let alvo = Number(numLinha) || 0;
  if (alvo <= 0) {
    const norm = normalizarLinhaAssinatura(linha);
    const idx = linhas.findIndex((l) => normalizarLinhaAssinatura(l) === norm);
    alvo = idx >= 0 ? idx + 1 : 0;
  }
  if (alvo <= 0) return true;
  const pilha = [];
  let emComentarioBloco = false;
  for (let i = 0; i < Math.min(alvo - 1, linhas.length); i++) {
    let s = linhas[i];
    if (emComentarioBloco) {
      const fim = s.indexOf('}');
      if (fim < 0) continue;
      s = s.slice(fim + 1);
      emComentarioBloco = false;
    }
    s = s.replace(/\/\/.*$/, '').replace(/\{[^}]*\}/g, '').replace(/\(\*[\s\S]*?\*\)/g, '');
    const abre = s.indexOf('{');
    if (abre >= 0) { s = s.slice(0, abre); emComentarioBloco = true; }
    const limpo = s.trim();
    if (!limpo) continue;
    if (/^implementation\b/i.test(limpo)) return false;
    if (/=\s*(?:packed\s+)?(?:class|record|object|interface)\b/i.test(limpo)
      && !/=\s*(?:class|interface)\s*;/i.test(limpo)
      && !/=\s*class\s+of\b/i.test(limpo)
      && !/\bend\s*;/i.test(limpo)) {
      pilha.push('public');
      continue;
    }
    if (pilha.length) {
      const mVis = limpo.match(/^(?:strict\s+)?(private|protected|public|published)\b/i);
      if (mVis) { pilha[pilha.length - 1] = mVis[1].toLowerCase(); continue; }
      if (/^end\b/i.test(limpo)) { pilha.pop(); }
    }
  }
  const vis = pilha.at(-1) || 'public';
  return vis === 'public' || vis === 'published';
}

function lerAntesParaAssinatura(cfg, raiz, arq, listaTasks, usaGit) {
  if (usaGit) {
    try {
      const raw = execFileSync('git', ['-C', raiz, 'show', `HEAD:${arq}`], { encoding: 'latin1', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      return raw.split('\n').map(decodificarLinha).join('\n');
    } catch { /* arquivo novo ou indisponível */ }
  }
  if (cfg?.principal) {
    for (const t of listaTasks || []) {
      const copia = path.join(cfg.principal, '.kit', 'base', t.id, arq);
      if (fs.existsSync(copia)) return lerTexto(copia);
    }
  }
  return '';
}

function mapearSujoRelativo(raiz, sujo) {
  const mapa = new Map();
  for (const [k, ts] of Object.entries(sujo || {})) {
    const rel = path.isAbsolute(k) ? relativo(raiz, k) : barras(k);
    if (!rel) continue;
    const chave = barras(rel).toLowerCase();
    const num = Number(ts || 0);
    if (!mapa.has(chave) || num > mapa.get(chave)) mapa.set(chave, num);
  }
  return mapa;
}

// Arquivo novo no formato do git, com "@@": é ele que diz quantas linhas são conteúdo.
function diffDeNovo(rel, corpo) {
  const linhas = corpo.split('\n');
  return `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${linhas.length} @@\n${linhas.map((l) => `+${l}`).join('\n')}`;
}

function coletarDiffGit(raiz, { escrita = [], sujoRelMap = new Map() } = {}) {
  const git = (...a) => execFileSync('git', ['-C', raiz, ...a], { encoding: 'latin1', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    .split('\n').map(decodificarLinha).join('\n');
  const modificados = git('diff', '--name-only', '--relative', 'HEAD').split('\n').map(barras).filter(Boolean);
  const novosBrutos = git('ls-files', '--others', '--exclude-standard').split('\n').map(barras).filter(Boolean);
  // Untracked pré-existentes fora do escopo (.env local, arquivos soltos do usuário) não são mudanças da task;
  // só entram novos de ARQ, arquivos tocados nesta sessão (sujo) ou sobras .bak.
  const novos = novosBrutos.filter((f) => !INTERNO_KIT.test(f) && (
    !escrita.length
    || escrita.some((a) => casa(a.caminho, f))
    || sujoRelMap.has(f.toLowerCase())
    || /\.bak$/i.test(f)
  ));
  const arquivos = [...new Set([...modificados, ...novos])];
  if (arquivos.length) {
    let diffTexto = modificados.length ? git('diff', '-U0', 'HEAD', '--', ...modificados) : '';
    for (const f of novos) {
      const abs = path.join(raiz, f);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      const corpo = lerTexto(abs).replace(/\r\n/g, '\n');
      diffTexto += `\n${diffDeNovo(f, corpo)}\n`;
    }
    return { arquivos, novos, diffTexto };
  }
  // Checkout limpo: confere o último commit (HEAD), caso a task já tenha sido integrada/commitada.
  const doHead = git('show', '--name-only', '--relative', '--format=', 'HEAD').split('\n').map(barras).filter(Boolean);
  // Commit que não toca em nada de ARQ é de outro trabalho: não vira "fora de ARQ" desta task.
  if (escrita.length && !doHead.some((f) => escrita.some((a) => casa(a.caminho, f)))) return { arquivos: [], novos: [], diffTexto: '' };
  const diffTexto = doHead.length ? git('show', '-U0', '--format=', 'HEAD') : '';
  return { arquivos: doHead, novos: [], diffTexto };
}

function coletarDiffSemGit(cfg, raiz, listaTasks) {
  const arquivos = [];
  const novos = [];
  const blocos = [];
  const vistos = new Set();
  for (const task of listaTasks || []) {
    const dirBase = cfg?.principal && task?.id ? path.join(cfg.principal, '.kit', 'base', task.id) : null;
    for (const a of task?.escrita || []) {
      if (!a?.caminho || /[*?]/.test(a.caminho)) continue;
      const rel = barras(a.caminho);
      if (vistos.has(rel.toLowerCase())) continue;
      vistos.add(rel.toLowerCase());
      const abs = path.resolve(raiz, rel);
      const existe = fs.existsSync(abs) && fs.statSync(abs).isFile();
      const copia = dirBase ? path.join(dirBase, rel) : null;
      const ausente = copia ? `${copia}.ausente` : null;
      if (copia && fs.existsSync(copia)) {
        const antes = lerTexto(copia).replace(/\r\n/g, '\n');
        const depois = existe ? lerTexto(abs).replace(/\r\n/g, '\n') : '';
        if (antes !== depois) {
          arquivos.push(rel);
          blocos.push(diffLinhas(rel, antes, depois, { contexto: 0 }));
        }
      } else if (existe && ((ausente && fs.existsSync(ausente)) || a.novo)) {
        arquivos.push(rel);
        novos.push(rel);
        const corpo = lerTexto(abs).replace(/\r\n/g, '\n');
        blocos.push(diffDeNovo(rel, corpo));
      }
    }
  }
  return { arquivos, novos, diffTexto: blocos.join('\n') };
}

// origens: Map<símbolo, Set<arquivo onde a assinatura mudou>>. Quem depende desse arquivo por import vai em locais; quem só cita o nome, em citam.
function buscarChamadores(cfg, raiz, simbolos, origens, ignorarArquivos) {
  if (!simbolos.length) return [];
  const ignorar = new Set(ignorarArquivos.map((f) => barras(f).toLowerCase()));
  const alvos = (lista) => lista.filter((f) => !ignorar.has(barras(f).toLowerCase()));
  let indice = null;
  let ligacoes = null;
  try {
    indice = indiceDe(raiz, cfg?.ativo ? cfg.principal : '');
    ligacoes = montarLigacoes(indice);
  } catch { indice = null; /* sem índice: tudo em locais */ }
  const todos = alvos(indice ? indice.arquivos : listarArquivos(raiz));
  const ler = (rel) => (indice ? indice.texto(rel) : lerTexto(path.join(raiz, rel)));
  const ocorrencias = (arquivos, simbolo) => {
    const re = new RegExp(`(?<![\\w$])${simbolo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);
    const achados = [];
    for (const rel of arquivos) {
      let texto;
      try { texto = ler(rel); } catch { continue; }
      if (!texto.includes(simbolo)) continue;
      const linhas = texto.split(/\r?\n/);
      for (let i = 0; i < linhas.length; i++) {
        if (!re.test(linhas[i])) continue;
        achados.push(`${rel}:${i + 1}`);
        if (achados.length >= 10) return achados;
      }
    }
    return achados;
  };
  return simbolos.slice(0, 6).map((simbolo) => {
    const de = [...(origens.get(simbolo) || [])];
    // Linguagem sem ligações, ou arquivo apagado (o import dele não tem mais destino): não dá para separar.
    const separa = indice && de.length && de.every((f) => temLigacoes(f) && indice.arquivos.includes(f));
    if (!separa) return { simbolo, locais: ocorrencias(todos, simbolo), citam: [] };
    const ligados = de.map((f) => dependentes(ligacoes, f));
    const dependem = new Set([...ligados.flatMap((d) => d.diretos), ...ligados.flatMap((d) => d.indiretos)]);
    return {
      simbolo,
      locais: ocorrencias(alvos([...dependem]), simbolo),
      citam: ocorrencias(todos.filter((f) => !dependem.has(f) && !ehDocumento(f, cfg.docsDir)), simbolo),
    };
  });
}

// Inspeciona o diff de uma task (ou lote de tasks / checkout) sem LLM. Grava resultado em estado.revisoesRapidas quando há task.
export function checarDiff(cfg, { taskId = '', task: taskPassada = null, tasks: tasksPassadas = null, outrasPermitidas = [], pasta = '', gravarEstado = true } = {}) {
  const raiz = pasta ? path.resolve(cfg.raiz, pasta) : cfg.raiz;
  const taskUnica = taskPassada || (taskId ? acharTask(cfg, taskId) : null);
  if (taskId && !taskUnica) throw new Error(`${taskId} não existe em ${cfg.docsDir}/`);
  const listaTasks = Array.isArray(tasksPassadas) && tasksPassadas.length ? tasksPassadas : (taskUnica ? [taskUnica] : []);
  const escritaTodos = listaTasks.flatMap((t) => t.escrita || []);
  const emEscrita = (f) => escritaTodos.some((a) => casa(a.caminho, f));
  const rotuloTask = listaTasks.length > 1 ? listaTasks.map((t) => t.id).join(', ') : (listaTasks[0]?.id || '');

  const estado = cfg?.ativo ? lerEstado(cfg.principal) : null;
  const sujoRelMap = mapearSujoRelativo(raiz, estado?.sujo);
  const usaGit = temGit(raiz);
  const coletado = usaGit ? coletarDiffGit(raiz, { escrita: escritaTodos, sujoRelMap }) : coletarDiffSemGit(cfg, raiz, listaTasks);
  const relevantesBrutos = coletado.arquivos.filter((f) => !INTERNO_KIT.test(f));
  const bloqueantes = [];
  const avisos = [];
  const arquivosForaArq = [];
  const arquivosOutrasTasks = [];
  const arquivosPreExistentes = [];

  const idsAtuais = new Set(listaTasks.map((t) => t.id));
  const emSvn = temSvn(raiz);
  const outrasTasks = listaTasks.length && cfg?.ativo
    ? listarTasks(cfg, { arquivadas: true }).filter((t) => !idsAtuais.has(t.id) && (t.feita || emSvn))
    : [];
  const ignorarConfig = Array.isArray(cfg?.ignorarNoDiff) ? cfg.ignorarNoDiff : [];
  const ehIgnoradoManual = (f) => ignorarConfig.some((p) => p && casa(p, f))
    || outrasPermitidas.some((a) => casa(a.caminho || a, f));
  const ehDeOutraTask = (f) => outrasTasks.some((t) => t.escrita.some((a) => casa(a.caminho, f)));

  // Menor horário de início de agentes/despachos de escrita das tasks deste diff (quando há rastreio ativo).
  const iniciosEscrita = [];
  if (estado && idsAtuais.size) {
    for (const a of Object.values(estado.agentes || {})) {
      if (a?.escreve && idsAtuais.has(a.task) && a.inicio) iniciosEscrita.push(Number(a.inicio));
    }
    for (const d of estado.despachos || []) {
      if (d?.escreve && idsAtuais.has(d.task) && d.quando) iniciosEscrita.push(Number(d.quando));
    }
  }
  const inicioLote = iniciosEscrita.length ? Math.min(...iniciosEscrita) : 0;
  const tsArq = [];
  for (const a of escritaTodos) {
    if (!a?.caminho || /[*?]/.test(a.caminho)) continue;
    const ts = sujoRelMap.get(barras(a.caminho).toLowerCase());
    if (ts) tsArq.push(ts);
  }
  const inicioRef = inicioLote > 0 ? inicioLote : (tsArq.length ? Math.min(...tsArq) : 0);

  const ignorarNoDiff = new Set();
  if (listaTasks.length) {
    for (const f of relevantesBrutos) {
      if (ehDocumento(f, cfg.docsDir) && !emEscrita(f)) continue;
      if (!emEscrita(f)) {
        const fLower = f.toLowerCase();
        if (ehIgnoradoManual(f)) {
          arquivosPreExistentes.push(f);
          ignorarNoDiff.add(fLower);
        } else if (ehDeOutraTask(f)) {
          arquivosOutrasTasks.push(f);
          ignorarNoDiff.add(fLower);
        } else if (cfg?.ativo && sujoRelMap.size > 0 && (!sujoRelMap.has(fLower) || (inicioRef > 0 && sujoRelMap.get(fLower) < inicioRef))) {
          // Arquivo já estava sujo antes desta task (ex.: plano já arquivado ou edição manual do usuário).
          arquivosPreExistentes.push(f);
          ignorarNoDiff.add(fLower);
        } else {
          arquivosForaArq.push(f);
        }
      }
    }
    if (arquivosOutrasTasks.length) {
      avisos.push(`arquivo(s) de outra(s) task(s) sem commit (ignorados neste diff): ${arquivosOutrasTasks.join(', ')}`);
    }
    if (arquivosPreExistentes.length) {
      avisos.push(`arquivo(s) pré-existente(s) não alterado(s) nesta task (ignorados neste diff): ${arquivosPreExistentes.join(', ')}`);
    }
    if (arquivosForaArq.length) bloqueantes.push(`arquivo(s) fora de ARQ da ${rotuloTask}: ${arquivosForaArq.join(', ')}`);

    // Confere se os arquivos de teste declarados em ARQ existem (ou foram criados/editados) quando a task exige testes.
    for (const t of listaTasks) {
      const exigeTeste = t.campos?.TESTES && !/^\s*(manual|nenhum)\b/i.test(t.campos.TESTES);
      if (exigeTeste) {
        for (const a of t.escrita.filter((x) => x.teste)) {
          const abs = path.resolve(raiz, a.caminho);
          if (!fs.existsSync(abs)) bloqueantes.push(`arquivo de teste previsto em ARQ (${t.id}) não existe: ${a.caminho}`);
        }
      }
    }
  }

  const relevantes = relevantesBrutos.filter((f) => !ignorarNoDiff.has(f.toLowerCase()));
  const permiteConfigLint = listaTasks.some((t) => /^\s*(infra|config)\b/i.test(t.campos?.TIPO || ''));

  for (const f of relevantes) {
    if (ehSegredo(f)) bloqueantes.push(`arquivo de segredo alterado: ${f}`);
    if (/\.bak$/i.test(f)) bloqueantes.push(`cópia .bak deixada no projeto: ${f}`);
    if (ehConfigDeLint(f) && !coletado.novos.includes(f) && listaTasks.length && !permiteConfigLint) {
      bloqueantes.push(`config de lint/formatador alterada fora de TIPO config/infra: ${f}`);
    }
  }

  // Analisa linhas adicionadas/removidas do diff para volume, segredos e mudanças de assinatura pública.
  let linhasAdicionadas = 0;
  let linhasRemovidas = 0;
  let arquivoOrigem = '';
  let arquivoAtual = '';
  let linhaOrig = 0;
  // Linhas do trecho que ainda faltam, pelo "@@". Dentro dele, "--- x" é comentário SQL removido e "+++ x" é linha nova, não cabeçalho.
  let faltaMenos = 0;
  let faltaMais = 0;
  const removidasPorArq = new Map();
  const adicionadasPorArq = new Map();

  for (const linha of String(coletado.diffTexto || '').split(/\r?\n/)) {
    const noTrecho = (linha.startsWith('-') && faltaMenos > 0) || (linha.startsWith('+') && faltaMais > 0);
    if (noTrecho) {
      if (linha.startsWith('-')) faltaMenos--;
      else faltaMais--;
    } else if (linha.startsWith('diff --git ')) { arquivoOrigem = ''; arquivoAtual = ''; linhaOrig = 0; continue; }
    if (!noTrecho && linha.startsWith('--- a/')) { arquivoOrigem = barras(linha.slice(6)); continue; }
    if (!noTrecho && linha.startsWith('+++ b/')) { arquivoAtual = barras(linha.slice(6)); linhaOrig = 0; continue; }
    if (!noTrecho && linha.startsWith('+++ /dev/null')) { arquivoAtual = arquivoOrigem; linhaOrig = 0; continue; }
    if (linha.startsWith('@@ ')) {
      const mh = linha.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/);
      linhaOrig = mh ? Number(mh[1]) : 0;
      faltaMenos = mh ? Number(mh[2] ?? 1) : 0;
      faltaMais = mh ? Number(mh[3] ?? 1) : 0;
      continue;
    }
    if (!noTrecho && (linha.startsWith('--- ') || linha.startsWith('+++ '))) continue;
    if (INTERNO_KIT.test(arquivoAtual) || ignorarNoDiff.has(arquivoAtual.toLowerCase())) continue;
    if (listaTasks.length && ehDocumento(arquivoAtual, cfg.docsDir) && !emEscrita(arquivoAtual)) continue;
    const ehDoc = Boolean(arquivoAtual && ehDocumento(arquivoAtual, cfg.docsDir));
    if (linha.startsWith('+')) {
      linhasAdicionadas++;
      const corpo = linha.slice(1);
      if (SEGREDO_LITERAL.test(corpo) && !ehTeste(arquivoAtual)) {
        bloqueantes.push(`possível segredo literal adicionado em ${arquivoAtual}`);
      }
      if (arquivoAtual && !ehTeste(arquivoAtual) && !ehDoc) {
        if (!adicionadasPorArq.has(arquivoAtual)) adicionadasPorArq.set(arquivoAtual, new Set());
        adicionadasPorArq.get(arquivoAtual).add(normalizarLinhaAssinatura(corpo));
      }
    } else if (linha.startsWith('-')) {
      linhasRemovidas++;
      const corpo = linha.slice(1);
      if (arquivoAtual && !ehTeste(arquivoAtual) && !ehDoc) {
        if (!removidasPorArq.has(arquivoAtual)) removidasPorArq.set(arquivoAtual, []);
        removidasPorArq.get(arquivoAtual).push({ texto: corpo, linha: linhaOrig });
      }
      if (linhaOrig > 0) linhaOrig++;
    } else if (linha.startsWith(' ') && linhaOrig > 0) {
      linhaOrig++;
      faltaMenos--;
      faltaMais--;
    }
  }

  const assinaturasAlteradas = [];
  const origens = new Map();
  const cacheAntes = new Map();
  for (const [arq, removidas] of removidasPorArq) {
    const adds = adicionadasPorArq.get(arq) || new Set();
    const ehDelphi = DELPHI_FONTE.test(arq);
    for (const item of removidas) {
      const simbolo = extrairSimboloAssinatura(item.texto);
      if (!simbolo) continue;
      if (adds.has(normalizarLinhaAssinatura(item.texto))) continue;
      if (ehDelphi) {
        if (!cacheAntes.has(arq)) cacheAntes.set(arq, lerAntesParaAssinatura(cfg, raiz, arq, listaTasks, usaGit));
        if (!ehAssinaturaPublicaDelphi(cacheAntes.get(arq), item.linha, item.texto)) continue;
      }
      if (!assinaturasAlteradas.includes(simbolo)) assinaturasAlteradas.push(simbolo);
      if (!origens.has(simbolo)) origens.set(simbolo, new Set());
      origens.get(simbolo).add(arq);
    }
  }

  const arquivosCodigo = relevantes.filter((f) => !ehDocumento(f, cfg.docsDir));
  const arquivosNoDiff = listaTasks.length
    ? relevantes.filter((f) => !ehDocumento(f, cfg.docsDir) || emEscrita(f))
    : relevantes;
  if (listaTasks.length && !arquivosNoDiff.length && !linhasAdicionadas && !linhasRemovidas) {
    bloqueantes.push(`nenhuma alteração encontrada para ${rotuloTask}`);
  }

  const chamadores = buscarChamadores(cfg, raiz, assinaturasAlteradas, origens, arquivosCodigo);
  const totalLinhas = linhasAdicionadas + linhasRemovidas;
  const maxLinhas = Number(cfg.execucao?.maxLinhasSemRevisao ?? 120);
  const ok = bloqueantes.length === 0;
  const riscoAltoTask = listaTasks.find((t) => ehRiscoAlto(t));
  const todasDiretas = listaTasks.length > 0 && listaTasks.every((t) => direta(t));

  let precisaRevisorLlm = false;
  let motivoLlm = '';
  if (ok) {
    if (riscoAltoTask) {
      precisaRevisorLlm = true;
      motivoLlm = `risco alto (${riscoAltoTask.campos.RISCO})`;
    } else if (cfg.execucao?.perfil === 'rigoroso' || cfg.execucao?.revisaoBaixoRisco === 'sempre') {
      precisaRevisorLlm = true;
      motivoLlm = 'perfil configurado exige revisor LLM em todas as tasks';
    } else if (assinaturasAlteradas.length) {
      precisaRevisorLlm = true;
      motivoLlm = `assinatura pública alterada (${assinaturasAlteradas.join(', ')})`;
    } else if (listaTasks.length && !todasDiretas && totalLinhas > maxLinhas) {
      precisaRevisorLlm = true;
      motivoLlm = `diff com ${totalLinhas} linhas (acima do limite sem revisão de ${maxLinhas})`;
    }
  }

  const linhasOut = [
    `DIFF${rotuloTask ? ` (${rotuloTask})` : ''}: ${arquivosNoDiff.length} arquivo(s) · +${linhasAdicionadas} / -${linhasRemovidas} linhas`,
  ];
  if (avisos.length) {
    linhasOut.push(`AVISOS:\n${avisos.map((a) => `- ${a}`).join('\n')}`);
  }
  if (assinaturasAlteradas.length) {
    linhasOut.push(`ASSINATURAS ALTERADAS: ${assinaturasAlteradas.join(', ')}`);
    for (const c of chamadores) {
      linhasOut.push(`  chamadores de ${c.simbolo}: ${c.locais.length ? c.locais.join(', ') : 'nenhum externo encontrado'}${c.citam.length ? ` · só citam o nome: ${c.citam.join(', ')}` : ''}`);
    }
  }
  if (bloqueantes.length) {
    linhasOut.push(`BLOQUEANTES (sem LLM):\n${bloqueantes.map((b) => `- ${b}`).join('\n')}`);
    linhasOut.push('VEREDITO: REPROVADO (corrija os bloqueantes antes de seguir)');
  } else if (precisaRevisorLlm) {
    linhasOut.push(`MODO: ESCALAR PARA REVISOR LLM (${motivoLlm})`);
  } else {
    linhasOut.push('MODO: APROVADO SEM LLM (diff dentro de ARQ, sem mudança de assinatura pública e dentro do limite de risco baixo)');
  }

  if (gravarEstado && cfg.ativo && listaTasks.length) {
    const registro = {
      ok,
      precisaRevisorLlm,
      motivoLlm,
      linhas: totalLinhas,
      assinaturasAlteradas,
      chamadores,
      bloqueantes,
      quando: Date.now(),
    };
    atualizar(cfg.principal, (e) => {
      e.revisoesRapidas ||= {};
      for (const t of listaTasks) e.revisoesRapidas[t.id] = registro;
    });
    registrarAtividade(cfg, {
      tipo: 'revisao-rapida',
      task: rotuloTask,
      detalhe: !ok ? 'REPROVADO SEM LLM' : precisaRevisorLlm ? `ESCALAR REVISOR (${motivoLlm})` : 'APROVADO SEM LLM',
      extra: { ok, precisaRevisorLlm, linhas: totalLinhas, assinaturas: assinaturasAlteradas.length },
    });
  }

  return {
    ok,
    precisaRevisorLlm,
    motivoLlm,
    arquivos: arquivosNoDiff,
    arquivosForaArq,
    arquivosOutrasTasks,
    arquivosPreExistentes,
    linhasAdicionadas,
    linhasRemovidas,
    assinaturasAlteradas,
    chamadores,
    bloqueantes,
    avisos,
    texto: linhasOut.join('\n'),
  };
}
