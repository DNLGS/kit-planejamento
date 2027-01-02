// O que acontece em cada evento, igual para todas as IAs. O adaptador só traduz nomes e formato de resposta.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { regrasLocais } from '../adaptadores/gerar.mjs';
import { avisoDesatualizados } from '../adaptadores/instalador.mjs';
import { resumo } from './andamento.mjs';
import { DELPHI, normalizarDelphi, projetoDelphi, TROCAS } from './ansi.mjs';
import { buscar, carregar, formatar } from './aprendizados.mjs';
import { registrarAtividade } from './atividade.mjs';
import { comandoBuild, editouDesde } from './build.mjs';
import { barras, contarLinhas, ehDocumento, MAX_LINHAS_MD, mesmo, noCheckout, relativo } from './caminhos.mjs';
import { CASA, lerConfig, quemAtende } from './config.mjs';
import { conferir, edicoesDe, registrarEdicao } from './despacho.mjs';
import { atualizar, lerEstado } from './estado.mjs';
import { registrar } from './melhorias.mjs';
import { comandoTocaSegredo, ehSegredo, perigo, segredoNoComando, semDados } from './seguranca.mjs';

const GRANDE_PADRAO_KB = 60; // ~15 mil tokens (configurável em limites.kbLeituraOrquestrador)
const BINARIO = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|ipynb)$/i;

function bytesDesde(caminho, linha) {
  const b = fs.readFileSync(caminho);
  let i = 0;
  for (let n = 1; n < linha; n++) {
    i = b.indexOf(10, i) + 1;
    if (!i) return 0;
  }
  return b.length - i;
}

// Arquivo grande inteiro vai para o leitor, não para o contexto principal. Vale em qualquer projeto.
function leituraGrande(caminho, faixa, cfg) {
  const kbLimite = Number(cfg?.limites?.kbLeituraOrquestrador ?? GRANDE_PADRAO_KB);
  if (!kbLimite || kbLimite <= 0 || !caminho || BINARIO.test(caminho) || (faixa?.qtd && faixa.qtd <= 1500)) return null;
  const limiteBytes = kbLimite * 1024;
  let kb;
  try { kb = Math.round(fs.statSync(caminho).size / 1024); } catch { return null; }
  if (kb * 1024 <= limiteBytes) return null;
  // Só o início informado: vale o que falta até o fim do arquivo, não o tamanho dele inteiro.
  if (faixa?.ini > 1 && !faixa.qtd && bytesDesde(caminho, faixa.ini) <= limiteBytes) return null;
  const quem = quemAtende(cfg, 'leitor');
  const comoLer = quem.startsWith('kit ') ? `${quem} --ler "${caminho}" "<o que procurar>"` : `${quem}, com "LER: ${caminho}" e o que procurar`;
  return `${path.basename(caminho)}: ${kb} KB. Não leia inteiro aqui. Entender ou extrair → ${comoLer} (para busca objetiva em arquivos menores, use kit procurar). Editar → ache com busca e leia só a faixa (até 1500 linhas)`;
}

const ASPAS = /"[^"]*"|'[^']*'/g;
const LE_OU_ENTRA = /^\s*(?:rtk\s+(?:proxy\s+)?)?(cat|type|less|more|gc|Get-Content|cd|pushd|Set-Location)\s+(.+)$/is;
const RECORTE = /\s-(TotalCount|First|Head|Tail|Last)\b/i;

// "cat grande.log" e "Get-Content grande.log" põem o arquivo inteiro no contexto, igual à ferramenta de leitura.
// shortcut: só arquivo citado pelo nome; curinga, variável, sed e "head -n 99999" passam. Trocar por parser de shell se escapar algo real.
function leituraGrandeNoShell(comando, dir, cfg) {
  // Corpo de heredoc é texto, não comando.
  if (!comando || comando.includes('<<')) return null;
  let pasta = dir || cfg.raiz || '.';
  const partes = comando.replace(/(^|\s)2>\s*(?:&1|\S+)/g, '$1').replace(/\|\|/g, ';').match(/(?:"[^"]*"|'[^']*'|[^;&\n"'])+/g) || [];
  for (const parte of partes) {
    const [, verbo, resto] = parte.match(LE_OU_ENTRA) || [];
    // Com pipe ou redirecionamento, o que chega ao contexto é outra coisa.
    if (!verbo || /[|<>]/.test(resto.replace(ASPAS, '')) || RECORTE.test(parte)) continue;
    const alvos = (resto.match(/"[^"]*"|'[^']*'|[^\s,"']+/g) || []).filter((x) => !x.startsWith('-')).map((x) => {
      const p = barras(x.replace(/["']/g, '')).replace(/^~(?=\/|$)/, () => CASA());
      return path.resolve(pasta, process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/|$)/i, '$1:') : p);
    });
    if (/^(cd|pushd|Set-Location)$/i.test(verbo)) {
      pasta = alvos[0] || pasta;
      continue;
    }
    for (const alvo of alvos) {
      const motivo = leituraGrande(alvo, undefined, cfg);
      if (motivo) return motivo;
    }
  }
  return null;
}

function alvoDo(comando) {
  const segredo = segredoNoComando(comando);
  return segredo ? path.basename(segredo.replace(/["']/g, '').replace(/\\/g, '/')) : semDados(comando);
}

function alvoAtividade(a) {
  if (a.caminho) {
    if (ehSegredo(a.caminho)) return path.basename(a.caminho);
    return relativo(a.cfg?.raiz || '.', a.caminho) || path.basename(a.caminho);
  }
  return a.comando ? alvoDo(a.comando) : '';
}

const ACOES_VISIVEIS = new Set(['ler', 'buscar', 'listar', 'editar', 'criar', 'shell', 'web', 'mcp']);

// a: { cfg, ia, agenteId, agente, sub, acao, caminho, faixa, comando, dir, cli, jaRegistrados }. Devolve null ou o motivo do bloqueio.
// jaRegistrados (Set, opcional): recusa repetida na mesma execução bloqueia sempre, mas entra na caixa de melhorias uma vez só.
export function antes(a) {
  const motivo = motivoDe(a);
  const alvo = alvoAtividade(a);
  const quem = a._agente || a.agente || (a.sub ? 'subagente' : 'orquestrador');
  // Comando que mexe em segredo pode trazer o próprio valor: fica só o nome do arquivo que disparou.
  const chave = JSON.stringify([motivo, a.caminho || a.comando]);
  if (motivo && !a.jaRegistrados?.has(chave)) {
    a.jaRegistrados?.add(chave);
    for (const x of a._caixa || [{ tipo: 'bloqueio', texto: motivo }]) registrar(a.cfg, { ...x, alvo: a.caminho || alvoDo(a.comando), ia: a.ia, agente: a.agente });
  }
  if (motivo) {
    registrarAtividade(a.cfg, { tipo: 'bloqueio', ia: a.ia, agente: quem, agenteId: a.agenteId || '', task: a._task || '', detalhe: motivo, extra: { acao: a.acao, alvo } });
  } else if (ACOES_VISIVEIS.has(a.acao)) {
    const faixa = a.faixa?.ini ? `:${a.faixa.ini}${a.faixa.qtd ? `-${a.faixa.ini + a.faixa.qtd - 1}` : '+'}` : '';
    registrarAtividade(a.cfg, { tipo: 'acao', ia: a.ia, agente: quem, agenteId: a.agenteId || '', task: a._task || '', detalhe: `${a.acao} ${alvo}${faixa}`.trim(), extra: { acao: a.acao, alvo } });
  }
  return motivo;
}

// Extensão pura ("\.pfx" num grep) costuma ser termo de busca. A trava não distingue: continua barrando, e a mensagem diz como procurar.
function dicaDeBusca(comando) {
  const ext = alvoDo(comando).match(/^\.(pem|key|p12|pfx|jks|keystore)$/i)?.[1];
  if (ext) return `. Era só termo de busca? Procure sem o ponto: "${ext}"`;
  // "$_.Key" e "x[0]?.key" também são nome de arquivo para o shell (variável e curinga): a trava fica, e a mensagem diz como escrever.
  const campo = alvoDo(comando).match(/[$[\]?{}].*\.(pem|key|p12|pfx|jks|keystore)$/i)?.[1];
  return campo ? `. Era propriedade de objeto em código, não arquivo? Escreva ["${campo}"] no lugar de .${campo}` : '';
}

function motivoDe(a) {
  if (a.acao === 'shell') {
    const p = perigo(a.comando);
    if (p) return `comando perigoso (${p}). Explique ao usuário e peça que ele execute, se concordar`;
  }
  if (a.sub && a.cfg.ativo) return conferir(a);
  if (a.sub || a.cfg.segredos[a.ia]) {
    if (a.acao === 'shell' && comandoTocaSegredo(a.comando)) return `comando toca arquivo de segredo. ${/\b(ssh|scp|sftp)\b|-SshIdentityFile/i.test(a.comando) ? 'Chave de SSH: peça ao usuário um Host com IdentityFile em ~/.ssh/config e conecte pelo nome dele, sem citar a chave' : `Peça o valor ao usuário ou use variável de ambiente${dicaDeBusca(a.comando)}`}`;
    if (a.caminho && ehSegredo(a.caminho)) return `${path.basename(a.caminho)}: arquivo de segredo. Use o .env.example`;
  }
  if (a.sub) return null;
  if (a.acao === 'shell') return leituraGrandeNoShell(a.comando, a.dir, a.cfg);
  return a.acao === 'ler' ? leituraGrande(a.caminho, a.faixa, a.cfg) : null;
}

// Formatador do projeto inteiro (ex.: "npm run format" ou "prettier --write ."): não pode rodar em cada edição nem no shell do subagente.
export const ehFormatadorGlobal = (cmd) => {
  const c = String(cmd || '').trim();
  if (!c || /\{(file|arquivo)\}/.test(c)) return false;
  return /^(npm|pnpm|yarn|bun)\s+(run\s+)?[\w:-]+$/i.test(c) || /\s\.(\s|$)/.test(c);
};

function executarFormatador(cfg, arquivos) {
  const { format } = cfg.comandos;
  if (!format || ehFormatadorGlobal(format)) return null;
  const existentes = [...new Set(arquivos)].filter((rel) => fs.existsSync(path.resolve(cfg.raiz, rel)));
  if (!existentes.length) return null;
  const rodar = (cmd, rotulo) => {
    try {
      execSync(cmd, { cwd: cfg.raiz, stdio: 'pipe', timeout: 60000, windowsHide: true });
      return null;
    } catch (e) {
      const msg = String(e.stderr || e.message);
      // Antes do primeiro install, o formatador pode ainda não existir: pule sem poluir cada escrita.
      if (e.code === 'ENOENT' || e.status === 127 || e.status === 9009 || /n.o .+ reconhecido|is not recognized|command not found|ENOENT/i.test(msg)) return null;
      return `formatador falhou em ${rotulo}: ${msg.slice(0, 300)}`;
    }
  };
  if (/\{(file|arquivo)\}/.test(format)) {
    for (const rel of existentes) {
      const erro = rodar(format.replace(/\{(file|arquivo)\}/g, `"${rel}"`), rel);
      if (erro) return erro;
    }
    return null;
  }
  const alvos = existentes.map((rel) => `"${rel}"`).join(' ');
  return rodar(`${format} ${alvos}`, existentes.length === 1 ? existentes[0] : `${existentes.length} arquivo(s)`);
}

// Depois de editar: marca que falta testar e formata (em lote no Stop ou imediatamente se formatarEmLote=false). Devolve um aviso para o agente, se houver.
export function depoisDeEditar(caminho, sessao) {
  const cfg = lerConfig(path.dirname(caminho));
  const rel = cfg.ativo ? relativo(cfg.raiz, caminho) : null;
  if (rel === null || rel.endsWith(TROCAS) || /^\.(kit|claude|opencode|agents)\//.test(rel)) return null;
  if (ehDocumento(rel, cfg.docsDir)) {
    const n = /\.md$/i.test(rel) ? contarLinhas(caminho) : 0;
    return n > MAX_LINHAS_MD ? `${rel} tem ${n} linhas (máximo ${MAX_LINHAS_MD}). Divida: índice curto neste arquivo e partes em subpasta de mesmo nome. Sem perder conteúdo` : null;
  }
  registrarEdicao(cfg, caminho, sessao);
  registrarAtividade(cfg, { tipo: 'edicao', agenteId: sessao || '', detalhe: rel });
  let avisoDelphi = null;
  if (DELPHI.test(rel) && cfg.normalizarDelphi !== false && projetoDelphi(cfg.raiz)) {
    try {
      const r = normalizarDelphi(caminho);
      if (r.aviso) avisoDelphi = r.aviso;
    } catch { /* arquivo removido ou inacessível */ }
  }
  const { format } = cfg.comandos;
  if (!format || ehFormatadorGlobal(format)) return avisoDelphi;
  if (cfg.formatarEmLote !== false) {
    const chave = sessao || '?';
    atualizar(cfg.principal, (e) => {
      const dona = e.agentes[chave]?.sessao || chave;
      (e.formatar ||= {});
      (e.formatar[dona] ||= {})[rel] = { ts: Date.now(), raiz: cfg.raiz };
    });
    return avisoDelphi;
  }
  return executarFormatador(cfg, [rel]) || avisoDelphi;
}

// Formata em lote os arquivos pendentes desta sessão (chamado no Stop/SubagentStop). Limpa a fila antes de rodar.
export function formatarPendentes(cfg, sessao) {
  if (!cfg?.ativo || !cfg.comandos?.format || ehFormatadorGlobal(cfg.comandos.format)) return null;
  const chave = sessao || '?';
  const porRaiz = new Map();
  atualizar(cfg.principal, (e) => {
    const dona = e.agentes[chave]?.sessao || chave;
    const chaves = [...new Set([chave, dona])];
    for (const k of chaves) {
      if (!e.formatar?.[k]) continue;
      for (const [rel, meta] of Object.entries(e.formatar[k])) {
        const raiz = (meta && typeof meta === 'object' && meta.raiz) || cfg.raiz;
        if (!porRaiz.has(raiz)) porRaiz.set(raiz, new Set());
        porRaiz.get(raiz).add(rel);
      }
      delete e.formatar[k];
    }
  });
  for (const [raiz, arquivos] of porRaiz) {
    const erro = executarFormatador({ ...cfg, raiz }, [...arquivos]);
    if (erro) return erro;
  }
  return null;
}

// Monitor de pressão de contexto: sugere conversa nova ou /compact entre tasks quando a sessão cruza o limiar de tokens.
// Re-arma automaticamente se o contexto cair abaixo do limiar (após /compact).
export function verificarPressaoContexto(cfg, { sessao, tokens }) {
  if (!cfg?.ativo || !sessao) return null;
  const limiar = Number(cfg.limites?.alertaContexto ?? 100000);
  const passo = Math.max(10000, Number(cfg.limites?.intervaloAlertaContexto ?? 50000));
  const atual = Number(tokens || 0);
  if (!limiar || limiar <= 0 || !Number.isFinite(atual) || atual <= 0) return null;
  const estado = lerEstado(cfg.principal);
  const ultimo = Number(estado.contextoAviso?.[sessao] || 0);
  if (atual < limiar) {
    if (ultimo > 0) {
      atualizar(cfg.principal, (e) => {
        if (e.contextoAviso) delete e.contextoAviso[sessao];
      });
    }
    return null;
  }
  const proximo = ultimo > 0 ? ultimo + passo : limiar;
  if (atual < proximo) return null;
  atualizar(cfg.principal, (e) => {
    (e.contextoAviso ||= {})[sessao] = atual;
  });
  return `Contexto alto (~${Math.round(atual / 1000)}k tokens): cada resposta relê tudo isso. Ao concluir a task ou etapa atual (não no meio de uma edição), diga ao usuário: próxima task é outro assunto → conversa nova (/kit-executar T-xxx); mesmo assunto → /compact.`;
}

// Vazio para quem não usa o Ollama.
export function regrasDoLocal({ local }) {
  if (!local?.ativo || !local.papeis?.length) return '';
  return `Local (Ollama ${local.modelo}${local.fallback ? ` · fallback ${local.fallback}` : ''}): delegue ${local.papeis.join(', ')} ao agente local; os outros papéis (planejar, revisar, programar.forte) continuam na nuvem.\n${regrasLocais()}`;
}

export const aoIniciar = (cfg) => {
  if (!cfg.ativo) return '';
  return [
    `# KIT (projeto ativo)\n${[resumo(cfg, { curto: true }), avisoDesatualizados(cfg)].filter(Boolean).join('\n')}\nCódigo é delegado por task: /kit-planejar cria, /kit-executar roda. Você orquestra.`,
    regrasDoLocal(cfg),
  ].filter(Boolean).join('\n');
};

export function aoPedir(cfg, texto) {
  if (!cfg.ativo || /^\s*(<|$)/.test(texto)) return '';
  const a = buscar(texto, carregar(cfg), 2);
  return a.length ? `# DO OBSIDIAN (já registrado; não repita o que está em falha)\n${formatar(a)}` : '';
}

// Esta sessão editou código neste checkout e a suíte ainda não o conferiu? Edição de outra sessão é com ela.
export function precisaTestar(cfg, sessao) {
  if (!cfg.ativo || !cfg.testarAoEncerrar || !(cfg.comandos.test || cfg.comandos.testReport)) return false;
  const e = lerEstado(cfg.principal);
  // Vermelha na mão de outra sessão não prova nada sobre esta: roda uma vez aqui também.
  const vermelhaDeOutra = e.testes?.status === 'FALHOU' && e.testes.sessao && e.testes.sessao !== sessao;
  return edicoesDe(e, sessao).flatMap(Object.entries).some(([f, q]) => (vermelhaDeOutra || q >= (e.testes?.inicio || 0)) && noCheckout(cfg.raiz, f));
}

// Esta sessão editou código e ninguém compilou depois? Devolve o pedido para rodar o build direto.
// Cobra uma vez por leva de edição: build que não dá para consertar não pode prender a sessão.
export function pedirBuild(cfg, sessao, cli) {
  if (!cfg.ativo || !cfg.compilarAoEncerrar || !comandoBuild(cfg)) return null;
  const e = lerEstado(cfg.principal);
  const quem = sessao || 'geral';
  const compilado = e.build && mesmo(e.build.raiz, cfg.raiz) ? e.build.inicio : 0;
  if (!editouDesde(cfg.raiz, edicoesDe(e, sessao, e.semBuild), Math.max(compilado, (e.cobrouBuild[quem] || 0) + 1))) return null;
  atualizar(cfg.principal, (x) => { x.cobrouBuild[quem] = Date.now(); });
  return `Código editado e ainda não compilado. Rode agora \`${cli} compilar\`, sem perguntar ao usuário (não chame subagente construtor: o comando compila e grava a prova direto). Reprovou por causa do que esta sessão mudou → corrija e rode \`${cli} compilar\` de novo. Falha só em arquivo de outra sessão ou de ambiente → não mexa: diga em 1 linha e encerre.`;
}

export const motivoFalha = (texto) => `A suíte falhou depois das últimas edições. Falha ligada ao que esta sessão mudou → corrija a causa, sem alterar o teste para passar. Falha só em arquivo de outra sessão ou de ambiente → não mexa: diga em 1 linha e encerre.\n\n${texto.slice(0, 4000)}`;
