// Gate determinístico de diff (sem LLM): confere ARQ, segredos, testes, assinaturas públicas e chamadores antes do revisor LLM.
import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { registrarAtividade } from './atividade.mjs';
import { barras, casa, ehConfigDeLint, ehDocumento, ehTeste, lerTexto, mesmo, temGit } from './caminhos.mjs';
import { atualizar, lerEstado } from './estado.mjs';
import { listarArquivos } from './procurar.mjs';
import { ehSegredo } from './seguranca.mjs';
import { acharTask, direta, ehRiscoAlto } from './tarefas.mjs';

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

function coletarDiffGit(raiz, { task = null, sujo = {} } = {}) {
  const git = (...a) => execFileSync('git', ['-C', raiz, ...a], { encoding: 'latin1', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    .split('\n').map(decodificarLinha).join('\n');
  const modificados = git('diff', '--name-only', '--relative', 'HEAD').split('\n').map(barras).filter(Boolean);
  const novosBrutos = git('ls-files', '--others', '--exclude-standard').split('\n').map(barras).filter(Boolean);
  const sujoSet = new Set(Object.keys(sujo || {}).map((f) => barras(f).toLowerCase()));
  // Untracked pré-existentes fora do escopo (.env local, arquivos soltos do usuário) não são mudanças da task;
  // só entram novos de ARQ, arquivos tocados nesta sessão (sujo) ou sobras .bak.
  const novos = novosBrutos.filter((f) => !INTERNO_KIT.test(f) && (
    !task
    || task.escrita.some((a) => casa(a.caminho, f))
    || sujoSet.has(f.toLowerCase())
    || /\.bak$/i.test(f)
  ));
  const arquivos = [...new Set([...modificados, ...novos])];
  if (arquivos.length) {
    let diffTexto = modificados.length ? git('diff', '-U0', 'HEAD', '--', ...modificados) : '';
    for (const f of novos) {
      const abs = path.join(raiz, f);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      const corpo = lerTexto(abs).replace(/\r\n/g, '\n');
      diffTexto += `\n--- /dev/null\n+++ b/${f}\n${corpo.split('\n').map((l) => `+${l}`).join('\n')}\n`;
    }
    return { arquivos, novos, diffTexto };
  }
  // Checkout limpo: confere o último commit (HEAD), caso a task já tenha sido integrada/commitada.
  const doHead = git('show', '--name-only', '--relative', '--format=', 'HEAD').split('\n').map(barras).filter(Boolean);
  const diffTexto = doHead.length ? git('show', '-U0', '--format=', 'HEAD') : '';
  return { arquivos: doHead, novos: [], diffTexto };
}

function coletarDiffSemGit(cfg, raiz, task) {
  const dirBase = cfg?.principal && task?.id ? path.join(cfg.principal, '.kit', 'base', task.id) : null;
  const arquivos = [];
  const novos = [];
  const blocos = [];
  for (const a of task?.escrita || []) {
    if (!a?.caminho || /[*?]/.test(a.caminho)) continue;
    const rel = barras(a.caminho);
    const abs = path.resolve(raiz, rel);
    const existe = fs.existsSync(abs) && fs.statSync(abs).isFile();
    const copia = dirBase ? path.join(dirBase, rel) : null;
    const ausente = copia ? `${copia}.ausente` : null;
    if (copia && fs.existsSync(copia)) {
      const antes = lerTexto(copia).replace(/\r\n/g, '\n');
      const depois = existe ? lerTexto(abs).replace(/\r\n/g, '\n') : '';
      if (antes !== depois) {
        arquivos.push(rel);
        const aLin = antes.split('\n');
        const bLin = depois.split('\n');
        const setA = new Set(aLin);
        const setB = new Set(bLin);
        const rem = aLin.filter((l) => !setB.has(l)).map((l) => `-${l}`);
        const add = bLin.filter((l) => !setA.has(l)).map((l) => `+${l}`);
        blocos.push(`--- a/${rel}\n+++ b/${rel}\n${[...rem, ...add].join('\n')}`);
      }
    } else if (existe && ((ausente && fs.existsSync(ausente)) || a.novo)) {
      arquivos.push(rel);
      novos.push(rel);
      const corpo = lerTexto(abs).replace(/\r\n/g, '\n');
      blocos.push(`--- /dev/null\n+++ b/${rel}\n${corpo.split('\n').map((l) => `+${l}`).join('\n')}`);
    }
  }
  return { arquivos, novos, diffTexto: blocos.join('\n') };
}

function buscarChamadores(raiz, simbolos, ignorarArquivos) {
  if (!simbolos.length) return [];
  const ignorar = new Set(ignorarArquivos.map((f) => barras(f).toLowerCase()));
  const todos = listarArquivos(raiz).filter((f) => !ignorar.has(barras(f).toLowerCase()));
  const res = [];
  for (const simbolo of simbolos.slice(0, 6)) {
    const re = new RegExp(`(?<![\\w$])${simbolo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);
    const locais = [];
    for (const rel of todos) {
      let texto;
      try { texto = lerTexto(path.join(raiz, rel)); } catch { continue; }
      if (!texto.includes(simbolo)) continue;
      const linhas = texto.split(/\r?\n/);
      for (let i = 0; i < linhas.length; i++) {
        if (re.test(linhas[i])) {
          locais.push(`${rel}:${i + 1}`);
          if (locais.length >= 10) break;
        }
      }
      if (locais.length >= 10) break;
    }
    res.push({ simbolo, locais });
  }
  return res;
}

export function ehPrivadaDelphi(linhas, numLinha) {
  const idx = Math.max(0, Math.min(numLinha - 1, linhas.length - 1));
  for (let i = idx; i >= 0; i--) {
    const l = linhas[i].replace(/\/\/.*$/, '');
    if (/^\s*implementation\b/i.test(l)) return true;
  }
  for (let i = idx; i >= 0; i--) {
    const l = linhas[i].replace(/\/\/.*$/, '').trim();
    if (!l) continue;
    const vis = l.match(/^(?:strict\s+)?(private|protected|public|published)\b/i);
    if (vis) return vis[1].toLowerCase() === 'private';
    if (/\b(?:class|record|interface)\b/i.test(l) && /=/.test(l)) return false;
    if (/^interface\b/i.test(l)) return false;
  }
  return false;
}

function lerAntesDelphi(raiz, cfg, tasks, arq) {
  if (!/\.pas$/i.test(arq)) return null;
  if (temGit(raiz)) {
    try {
      const bruto = execFileSync('git', ['-C', raiz, 'show', `HEAD:${arq}`], { encoding: 'latin1', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      return bruto.split('\n').map(decodificarLinha);
    } catch { return null; }
  }
  for (const t of tasks || []) {
    if (!cfg?.principal || !t?.id) continue;
    const copia = path.join(cfg.principal, '.kit', 'base', t.id, arq);
    if (fs.existsSync(copia)) return lerTexto(copia).replace(/\r\n/g, '\n').split('\n');
  }
  return null;
}

// Inspeciona o diff de uma task (ou lote de tasks / checkout) sem LLM. Grava resultado em estado.revisoesRapidas quando há task única.
export function checarDiff(cfg, { taskId = '', task: taskPassada = null, tasks: tasksPassadas = null, pasta = '', gravarEstado = true } = {}) {
  const raiz = pasta ? path.resolve(cfg.raiz, pasta) : cfg.raiz;
  const task = taskPassada || (taskId ? acharTask(cfg, taskId) : null);
  if (taskId && !task) throw new Error(`${taskId} não existe em ${cfg.docsDir}/`);
  const listaTasks = Array.isArray(tasksPassadas) && tasksPassadas.length ? tasksPassadas : (task ? [task] : []);
  const escritaCombinada = listaTasks.flatMap((t) => t.escrita || []);
  const rotuloTasks = listaTasks.length > 1 ? listaTasks.map((t) => t.id).join(', ') : (task?.id || '');
  const taskParaColeta = listaTasks.length > 1 ? { ...task, escrita: escritaCombinada } : task;

  const sujo = cfg?.ativo ? lerEstado(cfg.principal).sujo : {};
  const coletado = temGit(raiz) ? coletarDiffGit(raiz, { task: taskParaColeta, sujo }) : coletarDiffSemGit(cfg, raiz, taskParaColeta);
  const relevantes = coletado.arquivos.filter((f) => !INTERNO_KIT.test(f));
  const bloqueantes = [];
  const avisos = [];
  const arquivosForaArq = [];

  if (listaTasks.length) {
    for (const f of relevantes) {
      if (ehDocumento(f, cfg.docsDir) && !escritaCombinada.some((a) => casa(a.caminho, f))) continue;
      if (!escritaCombinada.some((a) => casa(a.caminho, f))) arquivosForaArq.push(f);
    }
    if (arquivosForaArq.length) bloqueantes.push(`arquivo(s) fora de ARQ ${listaTasks.length > 1 ? `do lote (${rotuloTasks})` : `da ${task.id}`}: ${arquivosForaArq.join(', ')}`);

    // Confere se os arquivos de teste declarados em ARQ existem (ou foram criados/editados) quando a task exige testes.
    for (const t of listaTasks) {
      const exigeTeste = t.campos?.TESTES && !/^\s*(manual|nenhum)\b/i.test(t.campos.TESTES);
      if (exigeTeste) {
        for (const a of (t.escrita || []).filter((x) => x.teste)) {
          const abs = path.resolve(raiz, a.caminho);
          if (!fs.existsSync(abs)) bloqueantes.push(`arquivo de teste previsto em ARQ (${t.id}) não existe: ${a.caminho}`);
        }
      }
    }
  }

  for (const f of relevantes) {
    if (ehSegredo(f)) bloqueantes.push(`arquivo de segredo alterado: ${f}`);
    if (/\.bak$/i.test(f)) bloqueantes.push(`cópia .bak deixada no projeto: ${f}`);
    if (ehConfigDeLint(f) && !coletado.novos.includes(f) && task && !/^\s*(infra|config)\b/i.test(task.campos?.TIPO || '')) {
      bloqueantes.push(`config de lint/formatador alterada fora de TIPO config/infra: ${f}`);
    }
  }

  // Analisa linhas adicionadas/removidas do diff para volume, segredos e mudanças de assinatura pública.
  let linhasAdicionadas = 0;
  let linhasRemovidas = 0;
  let arquivoAtual = '';
  let linhaOrig = 0;
  const removidasPorArq = new Map();
  const adicionadasPorArq = new Map();

  for (const linha of String(coletado.diffTexto || '').split(/\r?\n/)) {
    if (linha.startsWith('+++ b/')) { arquivoAtual = barras(linha.slice(6)); linhaOrig = 0; continue; }
    if (linha.startsWith('@@ ')) {
      const mHunk = linha.match(/^@@ -(\d+)/);
      if (mHunk) linhaOrig = Number(mHunk[1]);
      continue;
    }
    if (linha.startsWith('--- ') || linha.startsWith('+++ ')) continue;
    if (INTERNO_KIT.test(arquivoAtual)) continue;
    if (listaTasks.length && ehDocumento(arquivoAtual, cfg.docsDir) && !escritaCombinada.some((a) => casa(a.caminho, arquivoAtual))) continue;
    if (linha.startsWith('+')) {
      linhasAdicionadas++;
      const corpo = linha.slice(1);
      if (SEGREDO_LITERAL.test(corpo) && !ehTeste(arquivoAtual)) {
        bloqueantes.push(`possível segredo literal adicionado em ${arquivoAtual}`);
      }
      if (arquivoAtual && !ehTeste(arquivoAtual)) {
        if (!adicionadasPorArq.has(arquivoAtual)) adicionadasPorArq.set(arquivoAtual, new Set());
        adicionadasPorArq.get(arquivoAtual).add(normalizarLinhaAssinatura(corpo));
      }
    } else if (linha.startsWith('-')) {
      linhasRemovidas++;
      const corpo = linha.slice(1);
      const num = linhaOrig;
      if (linhaOrig > 0) linhaOrig++;
      if (arquivoAtual && !ehTeste(arquivoAtual)) {
        if (!removidasPorArq.has(arquivoAtual)) removidasPorArq.set(arquivoAtual, []);
        removidasPorArq.get(arquivoAtual).push({ corpo, num });
      }
    } else if (linhaOrig > 0) {
      linhaOrig++;
    }
  }

  const assinaturasAlteradas = [];
  for (const [arq, removidas] of removidasPorArq) {
    const adds = adicionadasPorArq.get(arq) || new Set();
    const antesDelphi = /\.pas$/i.test(arq) ? lerAntesDelphi(raiz, cfg, listaTasks, arq) : null;
    for (const { corpo, num } of removidas) {
      const simbolo = extrairSimboloAssinatura(corpo);
      if (!simbolo) continue;
      if (antesDelphi && num > 0 && ehPrivadaDelphi(antesDelphi, num)) continue;
      if (!adds.has(normalizarLinhaAssinatura(corpo)) && !assinaturasAlteradas.includes(simbolo)) {
        assinaturasAlteradas.push(simbolo);
      }
    }
  }

  const arquivosCodigo = relevantes.filter((f) => !ehDocumento(f, cfg.docsDir));
  if (task && !arquivosCodigo.length && !linhasAdicionadas && !linhasRemovidas) {
    bloqueantes.push(`nenhuma alteração de código encontrada para ${task.id}`);
  }

  const chamadores = buscarChamadores(raiz, assinaturasAlteradas, arquivosCodigo);
  const totalLinhas = linhasAdicionadas + linhasRemovidas;
  const maxLinhas = Number(cfg.execucao?.maxLinhasSemRevisao ?? 120);
  const ok = bloqueantes.length === 0;

  let precisaRevisorLlm = false;
  let motivoLlm = '';
  if (ok) {
    if (task && ehRiscoAlto(task)) {
      precisaRevisorLlm = true;
      motivoLlm = `risco alto (${task.campos.RISCO})`;
    } else if (cfg.execucao?.perfil === 'rigoroso' || cfg.execucao?.revisaoBaixoRisco === 'sempre') {
      precisaRevisorLlm = true;
      motivoLlm = 'perfil configurado exige revisor LLM em todas as tasks';
    } else if (assinaturasAlteradas.length) {
      precisaRevisorLlm = true;
      motivoLlm = `assinatura pública alterada (${assinaturasAlteradas.join(', ')})`;
    } else if (task && !direta(task) && totalLinhas > maxLinhas) {
      precisaRevisorLlm = true;
      motivoLlm = `diff com ${totalLinhas} linhas (acima do limite sem revisão de ${maxLinhas})`;
    }
  }

  const linhasOut = [
    `DIFF${task ? ` (${task.id})` : ''}: ${arquivosCodigo.length} arquivo(s) · +${linhasAdicionadas} / -${linhasRemovidas} linhas`,
  ];
  if (assinaturasAlteradas.length) {
    linhasOut.push(`ASSINATURAS ALTERADAS: ${assinaturasAlteradas.join(', ')}`);
    for (const c of chamadores) {
      linhasOut.push(`  chamadores de ${c.simbolo}: ${c.locais.length ? c.locais.join(', ') : 'nenhum externo encontrado'}`);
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

  if (gravarEstado && cfg.ativo && task?.id) {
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
      (e.revisoesRapidas ||= {})[task.id] = registro;
    });
    registrarAtividade(cfg, {
      tipo: 'revisao-rapida',
      task: task.id,
      detalhe: !ok ? 'REPROVADO SEM LLM' : precisaRevisorLlm ? `ESCALAR REVISOR (${motivoLlm})` : 'APROVADO SEM LLM',
      extra: { ok, precisaRevisorLlm, linhas: totalLinhas, assinaturas: assinaturasAlteradas.length },
    });
  }

  return {
    ok,
    precisaRevisorLlm,
    motivoLlm,
    arquivos: arquivosCodigo,
    arquivosForaArq,
    linhasAdicionadas,
    linhasRemovidas,
    assinaturasAlteradas,
    chamadores,
    bloqueantes,
    avisos,
    texto: linhasOut.join('\n'),
  };
}
