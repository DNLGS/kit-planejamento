// Monta o que o subagente recebe junto com o pedido: task, regras, aprendizados e mapa dos arquivos.
// Assim ele começa sabendo onde olhar e não precisa varrer o projeto.
import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ehAnsi, lerFaixa, projetoDelphi, TROCAS } from './ansi.mjs';
import { buscar, carregar, formatar, pegarFila } from './aprendizados.mjs';
import { comandoBuild, logDoBuild } from './build.mjs';
import { comandosDe, dicaSaidaLonga, emPedacos, jaExistem, juntarFaixas, perfilDe, tetoLeitura } from './escopo.mjs';
import { barras, contarLinhas, ehTeste, lerTexto, MAX_LINHAS_MD, temGit, temRg } from './caminhos.mjs';
import { mapa, textoDoMapa } from './mapa.mjs';
import { procurarDireto } from './procurar.mjs';
import { comandosDoPronto, direta, ehFormatadorEmMassa, proximoId, semTestador } from './tarefas.mjs';

const MODELOS = path.join(import.meta.dirname, '..', 'textos', 'modelos');
// Do teto, o mínimo que sobra para regras, aprendizados, mapa e teste vizinho quando a task é longa.
const PARTE_DO_RESTO = 1 / 4;

const ler = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

function docs(cfg, nome) {
  const d = path.join(cfg.raiz, cfg.docsDir);
  const sub = path.join(d, nome.toLowerCase());
  const partes = fs.existsSync(sub) ? fs.readdirSync(sub).filter((f) => f.endsWith('.md')).map((f) => ler(path.join(sub, f))) : [];
  return [ler(path.join(d, `${nome}.md`)), ...partes].join('\n');
}

// Texto das regras (AR-01, SE-03...) e critérios (CA-02) citados na task.
export function citados(cfg, texto) {
  const ids = [...new Set(texto.match(/\b(AR|QC|ST|CO|GO|SE|CA)-\d+\b/g) || [])];
  if (!ids.length) return '';
  const regras = docs(cfg, 'CONSTITUTION').split(/\r?\n/);
  const spec = `${docs(cfg, 'SPEC')}\n`;
  return ids.map((id) => {
    if (!id.startsWith('CA-')) return regras.find((l) => l.startsWith(`- ${id}:`));
    const i = spec.search(new RegExp(`^###\\s+${id}\\b`, 'm'));
    return i < 0 ? null : spec.slice(i).split(/\n(?=#{1,3}\s)/)[0].replace(/```\n?/g, '').trim();
  }).filter(Boolean).join('\n');
}

// Começo de um teste que já existe na mesma pasta, para o testador seguir a ferramenta e o estilo do projeto.
function testeVizinho(raiz, task) {
  for (const a of task.escrita.filter((x) => x.teste)) {
    const dir = path.join(raiz, path.dirname(a.caminho));
    if (!fs.existsSync(dir)) continue;
    const irmao = fs.readdirSync(dir).find((f) => f !== path.basename(a.caminho) && path.extname(f) === path.extname(a.caminho) && ehTeste(barras(path.join(path.dirname(a.caminho), f))));
    if (irmao) return { rel: barras(path.join(path.dirname(a.caminho), irmao)), texto: lerTexto(path.join(dir, irmao)).split(/\r?\n/).slice(0, 30).join('\n') };
  }
  return null;
}

// Em projetos sem Git (ex.: SVN), guarda cópia inicial dos arquivos de ARQ antes da 1ª edição para montar diff ao revisor.
export function salvarBaseSemGit(cfg, task, raiz) {
  if (!cfg?.ativo || !task?.id || !task.escrita?.length || temGit(raiz)) return;
  const dirBase = path.join(cfg.principal, '.kit', 'base', task.id);
  for (const a of task.escrita) {
    if (!a?.caminho || /[*?]/.test(a.caminho)) continue;
    const orig = path.resolve(raiz, a.caminho);
    const copia = path.join(dirBase, a.caminho);
    const ausente = `${copia}.ausente`;
    if (fs.existsSync(copia) || fs.existsSync(ausente)) continue;
    fs.mkdirSync(path.dirname(copia), { recursive: true });
    if (fs.existsSync(orig) && fs.statSync(orig).isFile()) fs.copyFileSync(orig, copia);
    else fs.writeFileSync(ausente, '');
  }
}

// Diff unificado compacto entre dois textos (com 3 linhas de contexto), para projetos sem Git.
function diffLinhas(rel, antes, depois) {
  if (antes === depois) return '';
  const a = antes.replace(/\r\n/g, '\n').split('\n');
  const b = depois.replace(/\r\n/g, '\n').split('\n');
  // Arquivos muito longos: recorta pelo prefixo/sufixo em comum para manter O(n) rápido.
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fimA = a.length - 1;
  let fimB = b.length - 1;
  while (fimA >= ini && fimB >= ini && a[fimA] === b[fimB]) { fimA--; fimB--; }
  const subA = a.slice(ini, fimA + 1);
  const subB = b.slice(ini, fimB + 1);
  const ctxAntes = a.slice(Math.max(0, ini - 3), ini);
  const ctxDepois = a.slice(fimA + 1, Math.min(a.length, fimA + 4));
  const corpo = [
    ...ctxAntes.map((l) => ` ${l}`),
    ...subA.map((l) => `-${l}`),
    ...subB.map((l) => `+${l}`),
    ...ctxDepois.map((l) => ` ${l}`),
  ];
  const linA = Math.max(1, ini - ctxAntes.length + 1);
  const linB = Math.max(1, ini - ctxAntes.length + 1);
  return `--- a/${rel}\n+++ b/${rel}\n@@ -${linA},${ctxAntes.length + subA.length + ctxDepois.length} +${linB},${ctxAntes.length + subB.length + ctxDepois.length} @@\n${corpo.join('\n')}\n`;
}

function diffSemGit(cfg, raiz, task, arquivos) {
  if (!arquivos.length) return '';
  const dirBase = cfg?.principal && task?.id ? path.join(cfg.principal, '.kit', 'base', task.id) : null;
  const blocos = [];
  for (const rel of arquivos) {
    if (!rel || /[*?]/.test(rel)) continue;
    const abs = path.resolve(raiz, rel);
    const existe = fs.existsSync(abs) && fs.statSync(abs).isFile();
    const copia = dirBase ? path.join(dirBase, rel) : null;
    const ausente = copia ? `${copia}.ausente` : null;
    if (copia && fs.existsSync(copia)) {
      if (!existe) blocos.push(`--- removido: ${rel}\n`);
      else {
        const d = diffLinhas(rel, lerTexto(copia), lerTexto(abs));
        if (d) blocos.push(d);
      }
    } else if (existe) {
      const rotulo = ausente && fs.existsSync(ausente) ? 'novo' : 'arquivo (sem git)';
      blocos.push(`--- ${rotulo}: ${rel}\n${lerTexto(abs).slice(0, 8000)}\n`);
    }
  }
  return blocos.join('\n').trim();
}

const pathspecGit = (f) => {
  const p = barras(f).replace(/^\.\//, '');
  if (!p || p.startsWith(':(')) return p;
  return process.platform === 'win32' ? `:(icase)${p}` : p;
};

function diff(raiz, arquivos, { cfg, task } = {}) {
  if (!temGit(raiz)) return diffSemGit(cfg, raiz, task, arquivos);
  // O diff pode misturar arquivos UTF-8 e Windows-1252: decodifica linha a linha.
  const linha = (l) => { const b = Buffer.from(l, 'latin1'); return isUtf8(b) ? b.toString() : new TextDecoder('windows-1252').decode(b); };
  const git = (...a) => execFileSync('git', ['-C', raiz, ...a], { encoding: 'latin1', maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).split('\n').map(linha).join('\n');
  try {
    const alvo = arquivos.length ? ['--', ...arquivos.map(pathspecGit)] : [];
    const novos = git('ls-files', '--others', '--exclude-standard', ...alvo).split('\n').filter(Boolean);
    const texto = `${git('diff', 'HEAD', ...alvo)}${novos.map((f) => `\n--- novo: ${f}\n${lerTexto(path.join(raiz, f)).slice(0, 8000)}`).join('')}`;
    if (texto.trim()) return texto;
    return git('show', '--format=%h %s', 'HEAD', ...alvo);
  } catch {
    return diffSemGit(cfg, raiz, task, arquivos);
  }
}

// Arquivos do escopo que não cabem numa leitura, com as faixas da task: sem isto o agente abre inteiro e é barrado.
function grandes(raiz, itens, max) {
  const porArquivo = new Map();
  for (const { caminho, faixa } of itens) {
    if (/[*?]/.test(caminho)) continue;
    const faixas = porArquivo.get(caminho) || [];
    if (faixa) faixas.push(faixa);
    porArquivo.set(caminho, faixas);
  }
  return [...porArquivo].flatMap(([caminho, faixas]) => {
    const total = contarLinhas(path.resolve(raiz, caminho));
    return total > max ? [`${caminho} (${total} linhas)${faixas.length ? `: ${juntarFaixas(faixas).flatMap((f) => emPedacos(f, max)).join(', ')}` : ''}`] : [];
  });
}

// Documentos em que quase não cabe mais nada: sem o aviso, o planejador só descobre o limite depois de escrever.
function quaseCheios(cfg) {
  const d = path.join(cfg.raiz, cfg.docsDir);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d, { recursive: true }).map((f) => barras(f)).filter((f) => /\.md$/i.test(f) && !f.startsWith('arquivo/'))
    .map((f) => [`${cfg.docsDir}/${f}`, contarLinhas(path.join(d, f))]).filter(([, n]) => n >= MAX_LINHAS_MD * 0.9).map(([f, n]) => `${f} (${n})`);
}

// Pré-injeta trechos de arquivos Windows-1252 já decodificados em UTF-8 para agentes sem shell (ex.: planejador) ou revisor.
function trechosAnsi(raiz, itens, { maxLinhas = 500, maxChars = 10000 } = {}) {
  const porArquivo = new Map();
  for (const item of itens) {
    if (!item?.caminho || /[*?]/.test(item.caminho)) continue;
    const abs = path.resolve(raiz, item.caminho);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile() || !ehAnsi(abs)) continue;
    const lista = porArquivo.get(item.caminho) || [];
    if (item.faixa) lista.push(item.faixa);
    porArquivo.set(item.caminho, lista);
  }
  const ordenados = [...porArquivo].sort(([cA, fA], [cB, fB]) => {
    const temFaixaA = fA.length > 0 ? 0 : 1;
    const temFaixaB = fB.length > 0 ? 0 : 1;
    if (temFaixaA !== temFaixaB) return temFaixaA - temFaixaB;
    if (!fA.length && !fB.length) return (contarLinhas(path.resolve(raiz, cA)) || 0) - (contarLinhas(path.resolve(raiz, cB)) || 0);
    return 0;
  });
  const blocos = [];
  let total = 0;
  for (const [caminho, faixasBrutas] of ordenados) {
    const abs = path.resolve(raiz, caminho);
    const totalLinhas = contarLinhas(abs);
    const faixas = faixasBrutas.length ? juntarFaixas(faixasBrutas) : [[1, Math.min(totalLinhas, maxLinhas)]];
    const cortadoPorTamanho = !faixasBrutas.length && totalLinhas > maxLinhas;
    for (const [ini, fimOriginal] of faixas) {
      const fim = Math.min(fimOriginal, ini + maxLinhas - 1, totalLinhas);
      if (fim < ini) continue;
      const corpo = lerFaixa(abs, ini, fim);
      const aviso = (fim < fimOriginal || cortadoPorTamanho)
        ? `\n… arquivo tem ${totalLinhas} linhas; se precisar de outro trecho, peça FALTA: ${caminho}:<ini>-<fim>`
        : '';
      const bloco = `## ${caminho}:${ini}-${fim}\n${corpo}${aviso}`;
      const sobra = maxChars - total;
      if (sobra < 300) break;
      const final = bloco.length > sobra ? `${bloco.slice(0, sobra - 30)}\n… trecho cortado pelo teto` : bloco;
      blocos.push(final);
      total += final.length + 2;
    }
  }
  return blocos.join('\n\n');
}

// Pré-injeta trechos de arquivos do escopo (UTF-8 e Windows-1252) já decodificados para evitar 4–8 round-trips de leitura.
function trechosEscopo(raiz, itens, { maxLinhasArquivo = 200, maxLinhasFaixa = 300, maxChars = 12000, somenteAnsi = false } = {}) {
  const porArquivo = new Map();
  for (const item of itens) {
    if (!item?.caminho || /[*?]/.test(item.caminho)) continue;
    const abs = path.resolve(raiz, item.caminho);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    if (somenteAnsi && !ehAnsi(abs)) continue;
    const lista = porArquivo.get(item.caminho) || [];
    if (item.faixa) lista.push(item.faixa);
    porArquivo.set(item.caminho, lista);
  }
  const ordenados = [...porArquivo].sort(([cA, fA], [cB, fB]) => {
    const temFaixaA = fA.length > 0 ? 0 : 1;
    const temFaixaB = fB.length > 0 ? 0 : 1;
    if (temFaixaA !== temFaixaB) return temFaixaA - temFaixaB;
    if (!fA.length && !fB.length) return (contarLinhas(path.resolve(raiz, cA)) || 0) - (contarLinhas(path.resolve(raiz, cB)) || 0);
    return 0;
  });
  const blocos = [];
  let total = 0;
  for (const [caminho, faixasBrutas] of ordenados) {
    const abs = path.resolve(raiz, caminho);
    const totalLinhas = contarLinhas(abs);
    if (!totalLinhas) continue;
    if (!faixasBrutas.length && totalLinhas > maxLinhasArquivo) continue;
    const faixas = faixasBrutas.length ? juntarFaixas(faixasBrutas) : [[1, Math.min(totalLinhas, maxLinhasArquivo)]];
    for (const [ini, fimOriginal] of faixas) {
      const fim = Math.min(fimOriginal, ini + maxLinhasFaixa - 1, totalLinhas);
      const corpo = lerFaixa(abs, ini, fim);
      const aviso = fim < fimOriginal
        ? `\n… arquivo tem ${totalLinhas} linhas; se precisar de outro trecho, leia por faixa`
        : '';
      const bloco = `## ${caminho}:${ini}-${fim}\n${corpo}${aviso}`;
      const sobra = maxChars - total;
      if (sobra < 300) break;
      const final = bloco.length > sobra ? `${bloco.slice(0, sobra - 30)}\n… trecho cortado pelo teto` : bloco;
      blocos.push(final);
      total += final.length + 2;
    }
  }
  return blocos.join('\n\n');
}

export function montar({ cfg, ia, agente, task, tasks = null, worktree, liberados = [], cli, nivel, buscaPrevia = null, rodarPreviaLeitor = false, consultaLeitor = '', revisaoPrevia = null, meta = null }) {
  const perfil = perfilDe(agente);
  const raiz = worktree || cfg.raiz;
  const listaTasks = Array.isArray(tasks) && tasks.length ? tasks : (task ? [task] : []);
  // Se o projeto/teste ajustou limites.pacote manualmente (<> 8000 padrão), respeita esse valor; na nuvem, agentes de código usam pacoteNuvem para pré-injetar trechos.
  const usaTetoNuvem = ia !== 'ollama' && cfg.limites.pacote === 8000 && ['programador', 'testador', 'revisor', 'planejador'].includes(perfil.base);
  const teto = usaTetoNuvem
    ? Number(cfg.limites.pacoteNuvem ?? 32000)
    : cfg.limites.pacote;
  // partes encolhem no teto; inteiras e fixos nunca são cortados: sem eles o agente adivinha a task, o comando e o formato.
  const inteiras = [];
  const partes = [];
  const fixos = [];
  // PowerShell 5.1 (Antigravity no Windows) não aceita "&&": usa Set-Location com ";".
  const mudarPasta = (p) => (ia === 'antigravity' ? `Set-Location "${p}"; <comando>` : `cd "${p}" && <comando>`);
  if (worktree) inteiras.push(`PASTA: ${worktree}\nTrabalhe só nela, com caminhos absolutos. Comandos: ${mudarPasta(worktree)}`);

  if (listaTasks.length && perfil.base !== 'escriba') {
    // Cortada, o agente ia buscar o resto no documento, que na worktree pode estar velho, ou adivinhava os casos de TESTES.
    const textoTasks = listaTasks.map((t) => t.texto).join('\n\n');
    inteiras.push(listaTasks.length > 1 ? `# TASKS DO LOTE (${listaTasks.map((t) => t.id).join(', ')})\n${textoTasks}` : `# TASK\n${textoTasks}`);
    const c = citados(cfg, textoTasks);
    if (c) partes.push(`# REGRAS CITADAS\n${c}`);
    if (perfil.base !== 'verificador') {
      const consultaObs = listaTasks.map((t) => `${t.titulo} ${t.campos.OBJ || ''} ${t.campos.LIB || ''} ${t.escrita.map((x) => path.basename(x.caminho)).join(' ')}`).join(' ');
      const a = buscar(consultaObs, carregar(cfg));
      if (a.length) partes.push(`# DO OBSIDIAN (já registrado; não repita o que está em falha)\n${formatar(a)}`);
    }
  }

  const escritaTodas = listaTasks.flatMap((t) => t.escrita);
  const leituraTodas = listaTasks.flatMap((t) => t.leitura);
  let ansiSemShell = null;
  if (['task', 'docs'].includes(perfil.le) && perfil.base !== 'escriba') {
    const vistos = new Set();
    const mapas = [...leituraTodas, ...escritaTodas, ...liberados].map((a) => {
      const abs = path.join(raiz, a.caminho);
      const k = `${a.caminho}:${a.faixa}`;
      if (vistos.has(k) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) return null;
      vistos.add(k);
      return textoDoMapa(`${a.caminho}${a.faixa ? `:${a.faixa.join('-')}` : ''}`, mapa(abs, { faixa: a.faixa }));
    }).filter(Boolean);
    if (mapas.length) partes.push(`# MAPA (linha: declaração)\n${mapas.join('\n')}`);
    const tetoLinhas = tetoLeitura(cfg, perfil, { task, liberados: [...liberados, ...listaTasks.slice(1).flatMap((t) => [...t.leitura, ...t.escrita])], raiz });
    const dicaFaixa = { antigravity: 'StartLine e EndLine', ollama: 'inicio e fim' }[ia] || 'início e quantidade';
    const lista = grandes(raiz, [...leituraTodas, ...escritaTodas, ...liberados], cfg.limites.linhasPorLeitura);
    fixos.push(`LEITURA: até ${cfg.limites.linhasPorLeitura} linhas por vez, mesmo com faixa (teto: ${tetoLinhas}). Arquivo maior: informe ${dicaFaixa}.${lista.length ? `\nSÓ COM FAIXA (uma por vez): ${lista.join(' · ')}` : ''}${perfil.le === 'task' && !perfil.busca ? '\nBusca: livre nos arquivos do projeto dentro da pasta de trabalho (no shell, pode usar Select-String/rg/grep/git diff; escrita continua restrita a ARQ).' : ''}${perfil.base === 'planejador' ? `\nBusca: ${cfg.docsDir}/ inteira (exceto ${cfg.docsDir}/arquivo/, que é arquivo morto); fora dela, só os arquivos de LER, um por vez, não pasta. Outro arquivo → FALTA, todos de uma vez.` : ''}`);
    const itensEscopo = [...leituraTodas, ...escritaTodas, ...liberados];
    const ansi = [...new Set(itensEscopo.map((a) => a.caminho))].filter((f) => ehAnsi(path.resolve(raiz, f)));
    const agenteTemShell = Boolean(perfil.build || perfil.shell.length > 0 || (ia === 'antigravity' && perfil.le !== 'docs'));
    const maxLinhasPre = Number(cfg.limites.maxLinhasPreInjecao ?? 200);
    if (ia !== 'ollama' && ['programador', 'testador'].includes(perfil.base)) {
      const preEscopo = trechosEscopo(raiz, itensEscopo, {
        maxLinhasArquivo: maxLinhasPre,
        maxLinhasFaixa: Math.min(300, cfg.limites.linhasPorLeitura),
        maxChars: Math.min(14000, Math.floor(teto * 0.42)),
      });
      if (preEscopo) partes.push(`# CÓDIGO NO ESCOPO (já carregado em UTF-8; não releia estes trechos antes de editar)\n${preEscopo}`);
    }
    if (ia !== 'ollama' && perfil.base === 'revisor') {
      const itensLer = [...leituraTodas, ...liberados];
      const preLerUtf8 = trechosEscopo(raiz, itensLer.filter((a) => !ehAnsi(path.resolve(raiz, a.caminho))), {
        maxLinhasArquivo: maxLinhasPre,
        maxLinhasFaixa: Math.min(200, cfg.limites.linhasPorLeitura),
        maxChars: Math.min(8000, Math.floor(teto * 0.25)),
      });
      if (preLerUtf8) partes.push(`# CONTEXTO DE LER (já carregado; não releia antes de revisar)\n${preLerUtf8}`);
    }
    if (ansi.length) {
      if (!agenteTemShell) {
        const pre = trechosAnsi(raiz, itensEscopo, { maxLinhas: cfg.limites.linhasPorLeitura, maxChars: Math.min(10000, Math.floor(teto * 0.35)) });
        if (pre) partes.unshift(`# WINDOWS-1252 (já decodificado em UTF-8; você não tem shell e read_file recusa CP1252)\n${pre}`);
        ansiSemShell = ansi;
      } else if (cli) {
        const editar = perfil.escreve === 'codigo' || perfil.escreve === 'teste'
          ? `\nAlterar: nunca com a ferramenta de edição. Crie <arquivo>${TROCAS} com um bloco por troca, em linhas inteiras:\n<<<<<<<\n<linhas atuais>\n=======\n<linhas novas>\n>>>>>>>\ne rode: ${cli} trocar <arquivo>` : '';
        fixos.push(`# WINDOWS-1252: ${ansi.join(' · ')}\nLer (vá direto por shell, NÃO tente read_file/Read antes; leia a faixa inteira de uma vez, até ${cfg.limites.linhasPorLeitura} linhas): ${cli} ler <arquivo> <início>-<fim>${editar}`);
        if (perfil.base === 'revisor') {
          const leituraAnsi = [...leituraTodas, ...liberados];
          const preRev = trechosAnsi(raiz, leituraAnsi, { maxLinhas: Math.min(200, cfg.limites.linhasPorLeitura), maxChars: 6000 });
          if (preRev) partes.push(`# CONTEXTO WINDOWS-1252 DE LER (já decodificado; só use "${cli} ler" se precisar de outra faixa)\n${preRev}`);
        }
      }
    }
    if (['teste', 'codigo'].includes(perfil.escreve) && cfg.normalizarDelphi !== false && projetoDelphi(raiz)) {
      fixos.push(`DELPHI (CRLF/Windows-1252): o kit normaliza automaticamente ao gravar .pas/.dpr/.dfm/.dpk/.inc; não rode script para converter ou conferir encoding/EOL${cli ? ` (se precisar inspecionar, use: ${cli} formato <arquivo>)` : ''}.`);
    }
  }

  if (perfil.base === 'leitor') {
    let resumoPrevia = buscaPrevia?.resumo || '';
    if (!resumoPrevia && rodarPreviaLeitor && consultaLeitor) {
      try {
        const previa = procurarDireto(cfg, { consulta: consultaLeitor, dir: raiz, liberados, max: 6, registrarNoEstado: false });
        if (previa.totalAchados || previa.totalExatos) resumoPrevia = previa.resumo.slice(0, 1800);
      } catch { /* segue sem prévia */ }
    }
    if (resumoPrevia) {
      partes.push(`# BUSCA PRÉVIA DO KIT (arquivo:linha já localizados sem LLM; comece por eles)\n${resumoPrevia}`);
    }
    if (ia !== 'ollama' && cli) {
      fixos.push(`WINDOWS-1252 / BINÁRIO: se a ferramenta de leitura recusar um arquivo (ex.: .pas/.dpr/.dfm grande em Windows-1252), leia por faixa com \`${cli} ler <arquivo> <início>-<fim>\` (até ${cfg.limites.linhasPorLeitura} linhas). Nunca adivinhe ou invente conteúdo; se não conseguir ler, devolva FALTA.`);
    }
  }

  if (perfil.base === 'construtor') {
    const dicaFaixa = { antigravity: 'StartLine e EndLine', ollama: 'inicio e fim' }[ia] || 'início e quantidade';
    fixos.push(`LEITURA: até ${cfg.limites.linhasPorLeitura} linhas por vez. Arquivo ou build.log maior: informe ${dicaFaixa} (prefira o fim do log).\nLOG DO BUILD: ${barras(logDoBuild(raiz))}`);
  }

  // O pedido pode dizer "reescreva", e a task marcar (novo) o que a rodada anterior já criou: sem isto o agente recria e é barrado.
  const prontos = jaExistem(perfil, task, raiz, cfg).filter((f) => !ehAnsi(path.resolve(raiz, f)));
  const dicaEditar = { ollama: 'editar_arquivo', antigravity: 'edit_file, write_file é recusado' }[ia] || 'edição pontual, Write é recusado';
  if (prontos.length) fixos.push(`JÁ EXISTE (só ${dicaEditar}, mesmo que o pedido diga reescrever): ${prontos.join(' · ')}`);

  const escreveTudo = perfil.base === 'programador' && semTestador(task, cfg);
  if (escreveTudo) {
    fixos.push(direta(task)
      ? '# TASK DIRETA\nVocê escreve também o teste: primeiro ele, falhando, depois o código. Não enfraqueça teste que já existe.'
      : /^\s*(infra|config)\b/i.test(task?.campos?.TIPO || '')
        ? '# SEM TESTADOR (infra/config)\nVocê escreve também os testes listados em ARQ. Não enfraqueça teste que já existe.'
        : '# TDD INTEGRADO (RISCO BAIXO)\nVocê escreve o teste (vermelho) e o código (verde) na mesma passada. Não enfraqueça teste que já existe.');
  }
  if (task && (perfil.base === 'testador' || escreveTudo)) {
    const v = testeVizinho(raiz, task);
    if (v) {
      // Vizinho grande não está no MAPA nem em SÓ COM FAIXA: sem o tamanho, o testador abre inteiro e é barrado.
      const n = contarLinhas(path.join(raiz, v.rel));
      const tamanho = n > cfg.limites.linhasPorLeitura ? ` (${n} linhas: se precisar de mais, só com faixa)` : '';
      partes.push(`# TESTE VIZINHO (copie o estilo): ${v.rel}${tamanho}\n${v.texto}`);
    }
  }

  if (perfil.base === 'planejador') {
    const modelo = ['completo', 'enxuto', 'direto'].find((n) => String(nivel).toLowerCase().includes(n));
    const comandos = Object.entries(cfg.comandos).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ');
    fixos.push(`docsDir: ${cfg.docsDir}\nPRÓXIMO ID: ${proximoId(cfg)}\nCOMANDOS DO PROJETO: ${comandos || 'nenhum'}`);
    const cheios = quaseCheios(cfg);
    if (cheios.length) fixos.push(`PERTO DO LIMITE de ${MAX_LINHAS_MD} linhas: ${cheios.join(' · ')}. Vai acrescentar em um deles → antes, divida: índice curto no arquivo e partes em subpasta de mesmo nome, sem perder conteúdo.`);
    if (modelo) fixos.push(ler(path.join(MODELOS, `${modelo}.md`)).trim());
  }

  if (perfil.base === 'escriba') {
    // O que não couber fica na fila para a próxima: item entregue é apagado quando ele termina.
    const linha = (x) => `- ${x.tipo}: ${x.texto} [${[x.task, x.agente, x.data].filter(Boolean).join(' · ')}]`;
    const { fila, resto } = pegarFila(cfg.principal || cfg.raiz, { teto: teto * 0.6, tamanho: (x) => linha(x).length + 1 });
    fixos.push(`# FILA DE APRENDIZADOS (${fila.length}${resto ? `; mais ${resto} ficam para a próxima` : ''})\n${fila.map(linha).join('\n') || 'Vazia: não procure em arquivo. Devolva PENDENTES: 0 e VEREDITO: OK.'}`);
    const blocos = carregar(cfg);
    const ja = new Map(fila.flatMap((x) => buscar(x.texto, blocos, 2)).map((r) => [r.texto, r]));
    if (ja.size) partes.push(`# JÁ NO OBSIDIAN (não repita)\n${[...ja.values()].slice(0, 10).map((r) => r.texto.slice(0, 300)).join('\n\n')}`);
  }

  const comandos = Object.entries(comandosDe(perfil, { cfg, task, cli, agente })).map(([k, c]) => `${k}: ${c}`);
  const comandosDaTask = comandos.length;
  if (perfil.busca || perfil.le === 'projeto') {
    const usaGit = Boolean(worktree) || temGit(raiz);
    const usaRg = temRg();
    if (usaGit) {
      const exemploBusca = worktree ? `git -C "${worktree}" grep -n "<termo>"` : 'git grep -n "<termo>"';
      const exemploLista = worktree ? `git -C "${worktree}" ls-files` : 'git ls-files';
      const exemploDiff = worktree ? `git -C "${worktree}" diff -- <arq>` : 'git diff -- <arq>';
      const extras = [...(usaRg ? ['rg', 'rg --files'] : []), 'Select-String'].join(' / ');
      comandos.push(`busca: ${exemploBusca} · diff: ${exemploDiff} · listar arquivos: ${exemploLista} (ou ${extras} simples, sem ;, $ ou redirecionamento)`);
    } else if (process.platform === 'win32') {
      const extras = usaRg ? ' (ou rg / rg --files)' : '';
      comandos.push(`busca: Select-String -Path "*.ext" -Pattern "A|B" · listar arquivos: Get-ChildItem -Recurse -Name${extras} (projeto sem git; não use git grep${usaRg ? '' : ' nem rg'}; sem ;, |, $ ou subexpressões)`);
    } else {
      const exemploBusca = usaRg ? 'rg -n "<termo>"' : 'grep -rn "<termo>" .';
      const exemploLista = usaRg ? 'rg --files' : 'find . -maxdepth 4';
      comandos.push(`busca: ${exemploBusca} · listar arquivos: ${exemploLista} (projeto sem git; sem ;, |, $ ou subexpressões)`);
    }
  }
  if (perfil.suite && cli && cfg.comandos.test) comandos.push(`"suíte" já roda ${cfg.comandos.test}: não rode à parte, mesmo que o pedido ou PRONTO cite.`);
  // Cada agente rodando a suíte antes de entregar custa minutos por task e disputa a CPU com os outros; quem prova o conjunto é o fechamento.
  const { test: suite } = cfg.comandos;
  const testesDaTask = (task?.escrita || []).filter((a) => a.teste).map((a) => barras(a.caminho));
  if (suite && ['teste', 'codigo'].includes(perfil.escreve) && comandosDoPronto(task).livres.some((c) => c !== suite && testesDaTask.some((f) => barras(c).includes(f)))) {
    comandos.push(`"${suite}" é a suíte inteira: o kit roda uma vez no fechamento. Rode só o teste desta task, mesmo que o pedido ou PRONTO cite os dois.`);
  }
  // O comando do Delphi é montado pelo kit e não aparece em PRONTO: não precisa do aviso.
  const build = perfil.build && cli ? comandoBuild(cfg) : null;
  if (build && !build.preservar) comandos.push(`"build" já roda ${build.comando}: não rode à parte, mesmo que o pedido ou PRONTO cite.`);
  // Sem isto o agente filtra a saída com grep, é barrado e perde uma rodada.
  if (comandosDaTask && perfil.shell.length) comandos.push(dicaSaidaLonga(ia));
  // PRONTO de task antiga pode citar o formatador do projeto inteiro: sem este aviso, o agente tenta ou reclama que falta o comando.
  if (perfil.shell.length) {
    for (const c of comandosDoPronto(task).livres.filter((x) => ehFormatadorEmMassa(x, cfg))) comandos.push(`"${c}" em PRONTO formata o projeto inteiro: não rode nem devolva FALTA; é do orquestrador.`);
  }
  // O Git Bash reescreve "/opt/x" para "C:/Program Files/Git/opt/x" antes de chamar o programa.
  if (ia !== 'antigravity' && comandos.some((c) => /: wsl\s/i.test(c))) comandos.push('wsl com caminho Linux (/opt/...): rode pela ferramenta PowerShell; o Git Bash troca o caminho.');
  // Em segundo plano o Claude Code encerra o comando quando o agente entrega o relatório: a suíte morre no meio.
  if (ia === 'claude' && comandosDaTask) comandos.push('Rode em primeiro plano, com timeout 600000: em segundo plano o comando morre quando você entrega o relatório, e não há comando de espera.');
  // A sessão pode estar numa subpasta, e o comando é relativo à raiz.
  // Com worktree aberta, o ambiente do agente pode anunciar a dela como pasta de trabalho.
  const outraPasta = fs.existsSync(path.join(raiz, '.worktrees')) ? ' (vale esta pasta, mesmo que o ambiente mostre uma worktree)' : '';
  const onde = worktree ? '' : `Rode na raiz: ${mudarPasta(raiz)}${outraPasta}\n`;
  if (comandos.length) fixos.push(`# COMANDOS PERMITIDOS (só estes, um por vez; nunca leia/edite por shell)\n${onde}${comandos.join('\n')}`);
  if (['teste', 'codigo'].includes(perfil.escreve)) fixos.push('CÓPIA DE SEGURANÇA: não crie .bak nem copie arquivo (git, .kit/base em SVN e "trocar" já guardam).');

  if (perfil.suite && cfg.comandos.coverage) fixos.push(`COBERTURA MÍNIMA: ${cfg.coberturaMinima}%`);

  const avisoAnsiOk = ansiSemShell
    ? `# WINDOWS-1252: ${ansiSemShell.join(' · ')}\nOs trechos no escopo já foram decodificados acima em UTF-8. NÃO tente read_file/Read neles; se faltar outra faixa, devolva: FALTA: <arquivo>:<início>-<fim> — <motivo>`
    : '';
  const avisoAnsiCortado = ansiSemShell
    ? `# WINDOWS-1252: ${ansiSemShell.join(' · ')}\nO trecho foi cortado pelo teto do pacote ou não coube acima. NÃO tente read_file/Read neles; devolva: FALTA: <arquivo>:<início>-<fim> — <motivo>`
    : '';
  const reservaAnsi = ansiSemShell ? Math.max(avisoAnsiOk.length, avisoAnsiCortado.length) + 2 : 0;

  const fixoBase = fixos.join('\n\n');
  const inteiro = inteiras.join('\n\n');
  // Task longa não pode zerar o resto: regra citada e mapa sempre têm um pedaço.
  const cabe = Math.max(teto - fixoBase.length - reservaAnsi - inteiro.length, Math.floor(teto * PARTE_DO_RESTO));
  let resto = partes.join('\n\n');
  const restoCortado = resto.length > cabe;
  if (restoCortado) {
    const aviso = `\n… pacote cortado aqui (${teto} caracteres)${inteiro ? '; a task acima está inteira' : ''}`;
    resto = `${resto.slice(0, Math.max(0, cabe - aviso.length))}${aviso}`;
  }
  if (ansiSemShell) {
    fixos.push(resto.includes('# WINDOWS-1252 (') && !restoCortado ? avisoAnsiOk : avisoAnsiCortado);
  }
  const fixo = fixos.join('\n\n');
  let corpo = [inteiro, resto, fixo].filter(Boolean).join('\n\n');

  if (perfil.base === 'revisor') {
    if (revisaoPrevia?.texto) {
      corpo += `\n\n# CHECAGEM AUTOMÁTICA E CHAMADORES (0 LLM; já conferido pelo kit)\n${revisaoPrevia.texto}`;
    }
    const alvosDiff = [...new Set((listaTasks.length ? escritaTodas : liberados).map((a) => a.caminho))];
    const d = diff(raiz, alvosDiff, { cfg, task });
    if (d) {
      const limiteDiff = Math.min(36000, 24000 + Math.max(0, listaTasks.length - 1) * 4000);
      const cortado = d.length > limiteDiff;
      if (cortado && meta) meta.diffCortado = true;
      const trecho = d.slice(0, limiteDiff);
      const trechoCmp = process.platform === 'win32' ? trecho.toLowerCase() : trecho;
      const omitidos = cortado
        ? alvosDiff.filter((f) => {
          const norm = process.platform === 'win32' ? barras(f).toLowerCase() : barras(f);
          return !trechoCmp.includes(`+++ b/${norm}`) && !trechoCmp.includes(`--- novo: ${norm}`) && !trechoCmp.includes(`--- arquivo (sem git): ${norm}`);
        })
        : [];
      const cab = cortado ? '# DIFF' : '# DIFF (completo; não releia inteiros os arquivos já mostrados abaixo)';
      const notaCorte = omitidos.length
        ? `\n… diff cortado (arquivos omitidos: ${omitidos.join(', ')}); leia por faixa ou rode git diff -- <arquivo>`
        : '\n… diff cortado; leia o resto por faixa ou rode git diff -- <arquivo>';
      corpo += `\n\n${cab}\n${trecho}${cortado ? notaCorte : ''}`;
    }
  }
  return corpo;
}
