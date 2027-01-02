// Decide se um subagente pode fazer uma ação. Devolve null (pode) ou o motivo do bloqueio.
import fs from 'node:fs';
import path from 'node:path';
import { TROCAS } from './ansi.mjs';
import { logDoBuild } from './build.mjs';
import { barras, casa, contarLinhas, ehConfigDeLint, ehConfigDeTeste, ehDependencia, ehDocumento, ehManifesto, ehRelatorioTeste, ehTeste, mesmo, relativo, temGit, temRg } from './caminhos.mjs';
import { comandoTocaSegredo, ehSegredo, perigo } from './seguranca.mjs';
import { comandosDoPronto, ehFormatador, ehFormatadorEmMassa, META, semTestador, soConfereFormato } from './tarefas.mjs';

// le: task (ARQ+LER) | projeto (código) | docs · escreve: teste | codigo | docs | null · shell: comandos do config
// busca: procura no projeto inteiro, mas só abre o que está no escopo
export const PERFIS = {
  leitor: { le: 'projeto', escreve: null, shell: [] },
  planejador: { le: 'docs', escreve: 'docs', shell: [] },
  testador: { le: 'task', escreve: 'teste', shell: ['test', 'lint'] },
  programador: { le: 'task', escreve: 'codigo', shell: ['test', 'lint', 'build'] },
  revisor: { le: 'task', escreve: null, shell: [], busca: true },
  verificador: { le: 'task', escreve: null, shell: ['lint', 'coverage'], suite: true },
  // Só pelo CLI: é ele que grava o resultado no estado.
  construtor: { le: 'projeto', escreve: null, shell: [], build: true },
  // Não grava: devolve as anotações e o kit põe no Obsidian, que fica fora do projeto.
  escriba: { le: 'docs', escreve: null, shell: [] },
};

// programador-tributos, programador-forte → programador. Agente próprio do projeto (ciot-agent) age como programador.
export function perfilDe(agente) {
  const nome = String(agente || '');
  const base = Object.keys(PERFIS).find((p) => nome === p || nome.startsWith(`${p}-`)) || 'programador';
  return { base, ...PERFIS[base] };
}

const SEM_COPIA = 'não faça cópia: o git guarda o que foi commitado e o "trocar" do kit já salva uma em .kit/base (SVN)';
const COPIA = /\b(cp|copy|Copy-Item)\b[^\n]*\.bak\b/i;
const FALTA = 'Não contorne. Devolva ao orquestrador: FALTA: <arquivo> — <motivo>';

// Única forma de encurtar a saída que rodar() aceita. O pacote avisa antes; o bloqueio repete.
// No agente local o kit já devolve só o fim da saída, e o corte trocaria o código de saída do comando pelo do "tail".
const SAIDA_LONGA = 'Saída longa: só "2>&1 | tail -60" no fim (PowerShell: "| Select-Object -Last 60"), sem grep.';
export const dicaSaidaLonga = (ia) => (ia === 'ollama' ? 'Rode o comando puro, sem "| tail" nem "| Select-Object": a saída longa já vem cortada, com o fim.' : SAIDA_LONGA);
// Sufixo inofensivo de PowerShell/shell que só imprime o código de saída ($LASTEXITCODE / $?), sem encadear outro comando.
const SUFIXO_EXIT = /\s*;\s*(?:Write-Output|Write-Host|echo)\s+(?:"[^"$`;&|<>()]*(?:\$LASTEXITCODE|\$\?)[^"$`;&|<>()]*"|'[^'`;&|<>()]*'|\$LASTEXITCODE|\$\?)\s*$/i;
export const semCorteDeSaida = (comando) => String(comando || '').trim()
  .replace(SUFIXO_EXIT, '')
  .replace(/\s*(2>&1)?\s*(\|\s*((tail|head)\s+(-n\s*)?-?|Select-Object\s+-(First|Last)\s+)\d+)?\s*$/i, '');

function permitidos(ctx) {
  const propria = [];
  if (ctx.task?.arquivo) {
    const rel = relativo(ctx.cfg.raiz, ctx.task.arquivo);
    if (rel) propria.push({ caminho: rel, faixa: ctx.task.linha && ctx.task.linhaFim ? [ctx.task.linha, ctx.task.linhaFim] : null });
  }
  return [...(ctx.task ? [...ctx.task.escrita, ...ctx.task.leitura] : []), ...propria, ...(ctx.liberados || [])];
}

// Faixa da task maior que uma leitura vira pedaços que passam: [680, 1008] → 680-979, 980-1008.
export function emPedacos([a, b], max) {
  const r = [];
  for (let i = a; i <= b; i += max) r.push(`${i}-${Math.min(b, i + max - 1)}`);
  return r;
}

// Faixas da task que se encostam ou se sobrepõem são um trecho só: 47-117 e 118-252 → 47-252. Nenhuma linha nova entra.
export function juntarFaixas(faixas) {
  const r = [];
  for (const [a, b] of [...faixas].sort((x, y) => x[0] - y[0])) {
    const ultima = r.at(-1);
    if (ultima && a <= ultima[1] + 1) ultima[1] = Math.max(ultima[1], b);
    else r.push([a, b]);
  }
  return r;
}

// Soma o tamanho real (ou faixa) de ARQ, LER e liberados ao teto da task: o escopo da própria task nunca pode faltar.
export function tetoLeitura(cfg, perfil, { task, liberados = [], raiz } = {}) {
  if (perfil.base === 'leitor') return cfg.limites.linhasLeitor;
  const base = raiz || cfg.raiz;
  const porArquivo = new Map();
  for (const r of [...(task ? [...task.escrita, ...task.leitura] : []), ...(liberados || [])]) {
    if (!r?.caminho || /[*?]/.test(r.caminho)) continue;
    const k = process.platform === 'win32' ? barras(r.caminho).toLowerCase() : barras(r.caminho);
    const atual = porArquivo.get(k);
    if (atual === null) continue;
    if (!r.faixa) porArquivo.set(k, null);
    else {
      const lista = atual || [];
      const chaveFaixa = `${r.faixa[0]}-${r.faixa[1]}`;
      if (!lista.some((f) => `${f[0]}-${f[1]}` === chaveFaixa)) lista.push(r.faixa);
      porArquivo.set(k, lista);
    }
  }
  let doEscopo = 0;
  for (const [caminho, faixas] of porArquivo) {
    if (faixas === null) doEscopo += contarLinhas(path.resolve(base, caminho)) || 0;
    else doEscopo += faixas.reduce((s, [a, b]) => s + Math.max(0, b - a + 1), 0);
  }
  return cfg.limites.linhasPorTask + doEscopo;
}

// Caminho → relativo à pasta de trabalho. Task com worktree só enxerga a worktree, nunca o checkout principal.
function localizar(ctx, caminho) {
  const raiz = ctx.worktree || ctx.cfg.raiz;
  const abs = path.resolve(ctx.dir || ctx.cfg.raiz, caminho);
  // O mesmo caminho costuma existir na worktree (node_modules é atalho): dizer qual é evita a rodada perdida, sem abrir o checkout principal.
  const noPrincipal = ctx.worktree ? relativo(ctx.cfg.raiz, abs) : null;
  const daqui = noPrincipal && path.join(raiz, noPrincipal);
  const copia = daqui && fs.existsSync(daqui) ? daqui : null;
  return { rel: relativo(raiz, abs), abs, copia, fora: `${caminho}: fora de ${raiz}. ${copia ? `Use o mesmo caminho dentro dela: ${copia}` : 'Use caminho absoluto dentro dela'}` };
}

function ler(ctx, perfil) {
  const { rel, abs, copia, fora } = localizar(ctx, ctx.caminho || '.');
  if (ehSegredo(abs)) return `${path.basename(abs)}: arquivo de segredo`;
  // Fora do projeto só entra o que o orquestrador liberou pelo nome completo (um log de servidor, por exemplo).
  // O log que o próprio build gera e a saída truncada de ferramenta do próprio agente também ficam fora.
  const logBuild = perfil.build ? logDoBuild(ctx.worktree || ctx.cfg.raiz) : null;
  const ehLogBuild = Boolean(logBuild && mesmo(path.resolve(logBuild), abs));
  const ehSaida = Boolean(ctx.saida && mesmo(path.resolve(ctx.saida), abs));
  const soltos = [
    ...(ctx.liberados || []),
    ...(ehLogBuild ? [{ caminho: logBuild, faixa: null }] : []),
    ...(ehSaida ? [{ caminho: ctx.saida, faixa: null }] : []),
  ];
  const livreAbs = rel === null && Array.isArray(ctx.cfg.leituraLivre)
    && ctx.cfg.leituraLivre.some((p) => p && path.isAbsolute(p) && casa(barras(p), barras(abs)));
  const solto = rel === null && (soltos.find((l) => path.isAbsolute(l.caminho) && mesmo(path.resolve(l.caminho), abs))
    || (livreAbs ? { caminho: barras(abs), faixa: null } : null));
  if (rel === null && !solto) {
    // Busca sem caminho cai no checkout principal. Se a pasta da worktree também seria recusada, já diz em quais arquivos buscar.
    const la = copia && ctx.acao === 'buscar' ? ler({ ...ctx, caminho: copia }, perfil) : null;
    if (la) return `${ctx.caminho || '.'}: fora de ${ctx.worktree}. Dentro dela, ${la}`;
    return copia ? fora : `${fora}. ${FALTA}`;
  }
  const regras = solto ? [solto] : permitidos(ctx).filter((p) => casa(p.caminho, rel));
  return conferirLeitura(ctx, perfil, rel ?? barras(abs), abs, regras, {
    diagnostico: ehSaida || ehLogBuild || (rel !== null && ehRelatorioTeste(rel)),
    saidaPropria: ehSaida || ehLogBuild,
  });
}

// "src/api/**" já libera todo arquivo de src/api: buscar na pasta (ou subpasta) não mostra nada além disso. "src/*.ts" não libera.
const pastaLiberada = (ctx, rel) => permitidos(ctx).some((p) => {
  const pasta = !p.faixa && barras(p.caminho).match(/^([^*?]+)\/\*\*(?:\/\*)?$/)?.[1];
  return Boolean(pasta) && casa(pasta, rel);
});

function conferirLeitura(ctx, perfil, rel, abs, regras, { diagnostico = false, saidaPropria = false } = {}) {
  const { cfg } = ctx;
  const emDocs = casa(cfg.docsDir, rel);
  const emMorto = casa(`${cfg.docsDir}/arquivo`, rel);
  const emDep = ehDependencia(rel);
  const livreConfig = Array.isArray(cfg.leituraLivre) && cfg.leituraLivre.some((p) => p && casa(p, rel));
  // Subagentes de código (perfil.le === 'task') podem ler e buscar arquivos do projeto dentro da worktree;
  // travas rígidas ficam em escrita (ARQ/TDD), segredos, fora da worktree, arquivo morto e dependências instaladas.
  const livreTask = perfil.le === 'task' && !emMorto && (!emDep || ctx.acao === 'buscar' && perfil.busca);
  const livre = saidaPropria || ehManifesto(rel) || ehConfigDeTeste(rel) || ehConfigDeLint(rel)
    || livreTask
    || (perfil.le === 'task' && (ehTeste(rel) || ehRelatorioTeste(rel) || livreConfig))
    || (ctx.acao === 'buscar' && (perfil.busca || pastaLiberada(ctx, rel)))
    // Quem lê docs/ inteira também busca nela: LER com arquivo ou faixa de docs não pode estreitar a busca nem a leitura. Arquivo morto continua fora.
    || (perfil.le === 'docs' && emDocs && !emMorto);
  if (!regras.length && !livre) {
    // Busca em pasta mostraria arquivo fora do escopo: diz em quais procurar.
    if (ctx.acao === 'buscar' && perfil.le !== 'projeto') {
      const dentro = [...new Set(permitidos(ctx).map((p) => p.caminho).filter((c) => (rel === '.' || c.startsWith(`${rel}/`)) && !/[*?]/.test(c))
        .map((c) => (perfil.le === 'docs' && casa(cfg.docsDir, c) ? `${cfg.docsDir}/` : c)))];
      if (dentro.length) return `${rel}: pasta fora do escopo de busca. Busque em um arquivo por vez: ${dentro.join(' · ')}`;
    }
    if (emMorto) return `${rel}: arquivo morto. ${FALTA}`;
    if (perfil.le === 'task' && emDep) {
      const como = perfil.busca ? 'Confira a API com a ferramenta de busca (termo + linhas de contexto)' : 'Use a API que veio em LIB';
      return `${rel}: dependência instalada, fora do escopo da task ${ctx.task?.id || '(nenhuma informada)'}. Não abra outros arquivos dela. ${como}; se não bastar, devolva ao orquestrador: FALTA: <lib e o que conferir> — <motivo>`;
    }
    if (perfil.le === 'docs' && !emDocs) return `${rel}: ${perfil.base} só lê ${cfg.docsDir}/ e o que veio em LER. ${FALTA}`;
    if (perfil.le === 'projeto' && ehDocumento(rel, cfg.docsDir)) return `${rel}: documento é com o orquestrador. ${FALTA}`;
  }
  if (ctx.acao !== 'ler') return null;

  // Saídas truncadas de comando (output.txt do harness), relatórios de teste (junit.xml) e log de build nunca são bloqueados por limite de linhas.
  if (diagnostico) return null;

  const total = contarLinhas(abs);
  if (total === null) return null;
  const max = cfg.limites.linhasPorLeitura;
  const ini = ctx.faixa?.ini || 1;
  const qtd = Math.min(ctx.faixa?.qtd || total, Math.max(0, total - ini + 1));
  const janela = regras.length && regras.every((r) => r.faixa) ? juntarFaixas(regras.map((r) => r.faixa)) : null;
  // 20 linhas de folga em cada ponta. Folgas que se encostam viram um trecho só: em duas leituras as mesmas linhas já passariam.
  const comFolga = janela && juntarFaixas(janela.map(([a, b]) => [a - 20, b + 20]));
  const dicaFaixa = { antigravity: 'use StartLine e EndLine', ollama: 'use inicio e fim' }[ctx.ia] || 'use início e quantidade de linhas';
  // Faixa rígida de LER só vale para perfis de documentação (planejador/escriba) fora de docs/ ou arquivo morto;
  // subagentes de código não tomam bloqueio por ler outras linhas do arquivo.
  if (janela && !livre && perfil.le === 'docs' && total > max && !comFolga.some(([a, b]) => ini >= a && ini + qtd - 1 <= b)) {
    return `${rel}: leia só ${janela.flatMap((f) => emPedacos(f, max)).join(' ou ')} (${dicaFaixa}; uma por leitura)`;
  }
  const limite = ctx.faixa ? max + 1 : max;
  if (qtd > limite) {
    const dica = 'use as linhas do MAPA no pacote ou busque o termo';
    const pediu = ctx.faixa ? ` (pediu ${qtd}; comece por ${ini}-${ini + max - 1})` : '';
    const dicaTool = ctx.viaCliLer
      ? ` (use: ${ctx.cli || 'kit'} ler ${rel} ${ini}-${ini + max - 1})`
      : ({ antigravity: ' (StartLine e EndLine)', ollama: ' (informe inicio e fim)' }[ctx.ia] || '');
    return `${rel}: ${total} linhas. Leia por faixa de até ${max}${pediu}${dicaTool}; ${dica}`;
  }
  const teto = tetoLeitura(cfg, perfil, { task: ctx.task, liberados: ctx.liberados, raiz: ctx.worktree || cfg.raiz });
  if ((ctx.linhasLidas || 0) + qtd > teto) return `teto de ${teto} linhas lidas nesta task. Devolva o que já tem e diga o que falta: FALTA: <trecho> — <motivo>`;
  ctx.linhas = qtd;
  return null;
}

// Arquivos de ARQ que este perfil altera e que já têm conteúdo: neles a criação é recusada.
export const jaExistem = (perfil, task, raiz, cfg = null) => (['teste', 'codigo'].includes(perfil.escreve) ? task?.escrita || [] : [])
  .filter((a) => semTestador(task, cfg) || a.teste === (perfil.escreve === 'teste'))
  .map((a) => a.caminho)
  .filter((f) => { const s = fs.statSync(path.resolve(raiz, f), { throwIfNoEntry: false }); return s?.isFile() && s.size > 0; });

function escrever(ctx, perfil) {
  const { cfg, task } = ctx;
  if (!perfil.escreve) return `${perfil.base} não altera arquivos. Só reporte`;
  // Pedido de troca vale como edição do arquivo a que se refere.
  const pedido = ctx.caminho?.endsWith(TROCAS);
  const { rel, abs, fora } = localizar(ctx, pedido ? ctx.caminho.slice(0, -TROCAS.length) : ctx.caminho || '');
  if (rel === null) return fora;
  if (ehSegredo(rel)) return `${rel}: arquivo de segredo`;

  if (perfil.escreve === 'docs') {
    return casa(cfg.docsDir, rel) && !casa(`${cfg.docsDir}/arquivo`, rel) ? null : `${perfil.base} só escreve em ${cfg.docsDir}/`;
  }
  if (!task) return `sem task: o orquestrador precisa delegar com "TASK: T-xxx"`;
  const alvo = task.escrita.find((a) => casa(a.caminho, rel));
  if (!alvo) return /\.bak$/i.test(rel) ? `${rel}: ${SEM_COPIA}` : `${rel}: fora de ARQ da ${task.id}. ${FALTA}`;
  // Proteção de configs de lint/formatador: evita relaxar regras para fazer check passar; só altera em task TIPO: config/infra ou arquivo novo.
  if (ehConfigDeLint(rel) && fs.existsSync(abs) && !/^\s*(infra|config)\b/i.test(task.campos?.TIPO || '')) {
    return `${rel}: arquivo de configuração de lint/formatador protegido. Corrija o código em vez de relaxar a regra (para alterar config de propósito, use task TIPO: config ou infra)`;
  }
  const teste = mesmo(alvo.caminho, rel) ? alvo.teste : ehTeste(rel);
  // Manifesto ou config de projeto dentro de pasta de testes (ex.: suite.lpi, Api.Tests.csproj) listado em ARQ sem "(teste)"
  // pode ser editado tanto pelo testador (registrar unidade de teste) quanto pelo programador (dependências/pacotes de build).
  const manifestoTeste = (ehManifesto(rel) || ehConfigDeTeste(rel)) && !alvo.testeExplicito;
  if (perfil.escreve === 'teste' && !teste) return `${rel}: testador só escreve teste. Código é com o programador`;
  if (perfil.escreve === 'codigo' && teste && !manifestoTeste && !semTestador(task, cfg)) return `${rel}: programador não altera teste. Teste errado? Devolva: FALTA: ${rel} — <por que está errado>`;
  const ferramentaEditar = { ollama: 'editar_arquivo', antigravity: 'edit_file' }[ctx.ia] || 'Edit';
  if (ctx.acao === 'criar' && !pedido && fs.existsSync(abs) && fs.statSync(abs).size > 0) return `${rel} já existe: altere com ${ferramentaEditar}, não reescreva o arquivo inteiro`;
  return null;
}

// "a && b" vira a e b: o PowerShell 5.1 não aceita "&&", e o agente pode precisar de um só.
// Fica inteiro quando uma parte prepara a outra (pasta, variável) ou o "&&" está entre aspas.
function partesDe(comando) {
  const p = comando.split(/\s*&&\s*/);
  const presa = (x) => !x || /^(cd|pushd|set|export|source|call|\$env)\b/i.test(x) || (x.match(/["']/g) || []).length % 2;
  return p.some(presa) ? [comando] : p;
}

// Comandos que o perfil pode rodar: { rótulo: comando }. A task também libera o que ela mesma exige em PRONTO.
export function comandosDe(perfil, { cfg, task, cli, agente } = {}) {
  const r = {};
  if (perfil.suite && cli) r.suíte = `${cli} testar`;
  if (perfil.build && cli) r.build = `${cli} compilar`;
  for (const k of perfil.shell) {
    if (cfg.comandos[k]?.trim()) partesDe(cfg.comandos[k].trim()).forEach((c, i, { length }) => { r[length > 1 ? `${k}${i + 1}` : k] = c; });
  }
  if (perfil.shell.length) {
    for (const c of comandosDoPronto(task).livres) {
      if (ehFormatadorEmMassa(c, cfg)) continue;
      if (!Object.values(r).includes(c) && !(perfil.suite && c === cfg.comandos.test)) r[`pronto${Object.keys(r).length}`] = c;
    }
  }
  const extrasCfg = cfg.comandosExtras;
  const extras = Array.isArray(extrasCfg)
    ? (['teste', 'codigo'].includes(perfil.escreve) ? extrasCfg : [])
    : (extrasCfg && typeof extrasCfg === 'object'
      ? [...(extrasCfg['*'] || []), ...(extrasCfg[perfil.base] || []), ...(agente && agente !== perfil.base ? extrasCfg[agente] || [] : [])]
      : []);
  for (const raw of extras) {
    const c = String(raw || '').trim();
    if (c && !perigo(c) && !Object.values(r).includes(c)) r[`extra${Object.keys(r).length}`] = c;
  }
  return r;
}

// "tests\\rodar.bat" e "tests/rodar.bat" são o mesmo comando; "rtk" na frente só resume a saída.
const normal = (c) => barras(c).replace(/(?<!:)\/{2,}/g, '/').replace(/^rtk\s+(proxy\s+)?/, '');
// Literais seguros de busca ('...' ou "..." sem $ nem `) permitem alternação regex (A|B) sem liberar pipe ou expansão.
const semLiteralBusca = (s) => s.replace(/'[^'\r\n]*'|"[^"$`\r\n]*"/g, "''");
// Flags booleanas explícitas do PowerShell em Select-String (-CaseSensitive:$false, -SimpleMatch:$true) não são expansão de variável.
const semBoolSelectString = (s) => (/^select-string\s+/i.test(s)
  ? s.replace(/(^|\s)(-[A-Za-z]+):\$(true|false)(?=\s|$)/gi, '$1$2')
  : s);
const semSeguroBusca = (s) => semBoolSelectString(semLiteralBusca(s));
const EH_BUSCA = /\b(grep|rg|select-string)\b/i;
const BUSCA_SHELL = /^(git(?:\s+-C\s+(?:"[^"$`\r\n]+"|'[^'\r\n]+'|[^\s"'`$;|&<>]+))?\s+(?:grep\s+|ls-files(?:\s+|$)|diff(?:\s+|$)|show(?:\s+|$)|status(?:\s+|$)|log(?:\s+|$))|(?:rg|grep|select-string)\s+|(?:get-childitem|gci)(?:\s+|$))/i;
const BUSCA_PERIGOSA = /(?:^|\s)(--pre(?:-glob)?|--hostname-bin|--no-index|--open-files-in-pager|--ext-diff|--output|-Force)(?:=|\s|$)/i;
// Maiúscula importa: -O abre programa ou lê arquivo de ordem; -o só mostra o trecho achado.
const FLAG_O = /(?:^|\s)-O(?:=|\s|$)/;
const GIT_CONFIG_FLAG = /(?:^|\s)-c(?:=|\s|$)/;
const FLAG_PADRAO = /^(-e|--regexp|-Pattern)$/i;
// Pipes somente-leitura seguros de formatação/recorte no fim de consultas (sem scriptblock, sem $(), sem redirecionamento).
// Só espaço e tab: quebra de linha começa outro comando.
const PIPE_LEITURA_SEGURO = /(?:[ \t]*\|[ \t]*(?:Select-Object(?:[ \t]+(?:-(?:First|Last|Skip)[ \t]+\d+|-(?:ExpandProperty|Property)[ \t]+[A-Za-z_]\w*(?:,[ \t]*[A-Za-z_]\w*)*|-Unique|[A-Za-z_]\w*(?:,[ \t]*[A-Za-z_]\w*)*))*|Measure-Object(?:[ \t]+-[A-Za-z]+)*|Sort-Object(?:[ \t]+(?:-[A-Za-z]+|[A-Za-z_]\w*))*|(?:head|tail)(?:[ \t]+-n?[ \t]*\d+|[ \t]+-\d+)?|wc(?:[ \t]+-[lwcm]+)?))+$/i;
const PIPE_WHERE_SEGURO = /\s*\|\s*(?:Where-Object|where|\?)\s*\{([^{}]*)\}\s*$/i;

export function ehFiltroLineNumberSeguro(bloco) {
  if (typeof bloco !== 'string') return false;
  const texto = bloco.trim();
  if (!texto) return false;
  const tokens = [];
  let pos = 0;
  const re = /\s*(\(|\)|\$_\.LineNumber\b|-(?:ge|le|gt|lt|eq|ne|and|or)\b|\d+)/gi;
  while (pos < texto.length) {
    re.lastIndex = pos;
    const m = re.exec(texto);
    if (!m || m.index !== pos) return false;
    tokens.push(m[1]);
    pos = re.lastIndex;
  }
  let nivel = 0;
  let temLineNumber = false;
  for (const t of tokens) {
    if (t === '(') nivel++;
    else if (t === ')') {
      if (--nivel < 0) return false;
    } else if (/^\$_\.LineNumber$/i.test(t)) {
      temLineNumber = true;
    }
  }
  return temLineNumber && nivel === 0;
}

const LITERAL_FILTRO = '(?:\'[^\'\\r\\n]*\'|"[^"$`\\r\\n]*"|[\\p{L}\\p{N}_./:=+][\\p{L}\\p{N}_./:=+-]*)';
const ARG_SELECT_STRING = new RegExp(`[ \\t]+(?:-(?:SimpleMatch|CaseSensitive|NotMatch|AllMatches|List|Quiet|Raw|NoEmphasis)(?::\\$(?:true|false))?|-Context[ \\t]+\\d+(?:,[ \\t]*\\d+)?|(?:-Pattern[ \\t]+)?(${LITERAL_FILTRO}(?:,[ \\t]*${LITERAL_FILTRO})*))(?=[ \\t]|$)`, 'iuy');

// Só flags que filtram a entrada do pipe e um único padrão: o segundo argumento solto do Select-String é -Path e leria arquivo.
function ehFiltroSelectStringSeguro(args) {
  const texto = args.trimEnd();
  let pos = 0;
  let padroes = 0;
  while (pos < texto.length) {
    ARG_SELECT_STRING.lastIndex = pos;
    const m = ARG_SELECT_STRING.exec(texto);
    if (!m) return false;
    if (m[1] !== undefined) padroes++;
    pos = ARG_SELECT_STRING.lastIndex;
  }
  return padroes === 1;
}

// Tira o último estágio "| Select-String ..." seguro; devolve o comando igual se não houver.
function semSelectStringFinal(cmd) {
  // \" (bash; aqui já chega como /", pela troca de barras) e aspas curvas (PowerShell) fecham ou abrem texto em lugar diferente do que se lê aqui.
  if (/[\\/]"|[‘’‚‛“”„]/.test(cmd)) return cmd;
  // Aspas viram "_" do mesmo tamanho: o que sobra de "|" é pipe de verdade.
  const semAspas = cmd.replace(/'[^'\r\n]*'|"[^"\r\n]*"/g, (s) => '_'.repeat(s.length));
  const corte = semAspas.lastIndexOf('|');
  if (corte < 0) return cmd;
  const m = cmd.slice(corte).match(/^\|[ \t]*Select-String(?=[ \t])([^\r\n]*)$/i);
  return m && ehFiltroSelectStringSeguro(m[1]) ? cmd.slice(0, corte).trim() : cmd;
}

// No bash, \' e \" não abrem nem fecham texto: em "git grep \' | node \'" o pipe é de verdade, embora pareça estar entre aspas.
// Usa o comando antes da troca de barras, para não confundir com pasta terminada em "/" ("src/").
function aspaEscapadaEscondePipe(bruto) {
  if (!/\\['"]/.test(bruto)) return false;
  const fora = bruto.replace(/\\.|'[^']*'|"(?:\\.|[^"\\])*"/g, (s) => (s[0] === '"' && /[$`]/.test(s) ? s : ''));
  return /[|;&<>`]|\$\(/.test(fora);
}

// Aspa escapada ou curva abre e fecha texto em outro lugar: a divisão em palavras não é confiável.
// Aspa dupla dentro de aspas simples, ou dobrada, também: o PowerShell 5.1 não a escapa ao chamar o programa, e 'a" "--pre=x" "b' chega como 3 argumentos.
// Recebe o comando antes da troca de barras: depois dela, a pasta "src/" pareceria ter aspa escapada.
const ASPA_ENGANOSA = /\\["']|[‘’‚‛“”„]|'[^']*"[^']*'|""/;
const semAspaNemBarra = (s) => s.replace(/["'‘’‚‛“”„\\/]/g, '');
const palavrasLimpas = (cmd) => (cmd.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) || []).map(semAspaNemBarra);

// "git grep -O<programa>" executa o programa. Vale colado (-Onode), agrupado (-nOnode), abreviado (--op=node) e com aspas ou barra no meio.
// Depois de -e, -f, -A, -B, -C e -m, o resto da palavra é valor, não flag.
function gitGrepAbrePrograma(cmd, bruto) {
  const abre = (p) => /^--op/.test(p) || /^-[^-efABCm]*O/.test(p);
  if (palavrasLimpas(cmd).some(abre)) return true;
  return ASPA_ENGANOSA.test(bruto) && semAspaNemBarra(cmd).split(/\s+/).some(abre);
}

// O git aceita opção longa abreviada: "--outp=x" grava arquivo como "--output=x".
const GIT_PERIGOSAS = ['--output', '--ext-diff', '--no-index'];
const abreviaPerigosa = (p) => {
  const nome = p.split(/[=\s]/)[0];
  return nome.length > 2 && GIT_PERIGOSAS.some((o) => o.startsWith(nome));
};

// Opção que executa programa ou grava arquivo, mesmo com aspas ou barra no meio ("--pre=x", --pr"e"=x, --pr\e=x).
// Por palavra, só vale no começo dela: "foo --output bar" é texto.
function temOpcaoPerigosa(cmd, bruto, ehGit = /^git\s/i.test(cmd)) {
  if (BUSCA_PERIGOSA.test(cmd) || FLAG_O.test(cmd)) return true;
  if (palavrasLimpas(cmd)
    .some((p) => p.startsWith('-') && (p.startsWith('-O') || BUSCA_PERIGOSA.test(p.split(/\s/)[0]) || (ehGit && abreviaPerigosa(p))))) return true;
  if (!ASPA_ENGANOSA.test(bruto)) return false;
  const inteiro = semAspaNemBarra(cmd);
  return BUSCA_PERIGOSA.test(inteiro) || /(?:^|\s)-O/.test(inteiro) || (ehGit && inteiro.split(/\s+/).some(abreviaPerigosa));
}

// Perfis de código (qualquer um fora de docs-only) podem rodar consulta/busca/git somente-leitura no projeto/worktree.
function ehBuscaLivreSegura(ctx, perfil, cmd, bruto) {
  if (perfil.le === 'docs') return false;
  if (perigo(cmd) || comandoTocaSegredo(cmd)) return false;
  let baseCmd = cmd.trim();
  while (true) {
    const semPipe = baseCmd.replace(PIPE_LEITURA_SEGURO, '').trim();
    if (semPipe !== baseCmd) { baseCmd = semPipe; continue; }
    const whereM = baseCmd.match(PIPE_WHERE_SEGURO);
    if (whereM && ehFiltroLineNumberSeguro(whereM[1])) {
      baseCmd = baseCmd.slice(0, whereM.index).trim();
      continue;
    }
    const semFiltro = semSelectStringFinal(baseCmd);
    if (semFiltro !== baseCmd) { baseCmd = semFiltro; continue; }
    break;
  }
  if (!BUSCA_SHELL.test(baseCmd) || temOpcaoPerigosa(baseCmd, bruto) || GIT_CONFIG_FLAG.test(baseCmd)) return false;
  if (META.test(semSeguroBusca(baseCmd))) return false;
  const raiz = path.resolve(ctx.worktree || ctx.cfg.raiz);
  const gitC = baseCmd.match(/^git\s+-C\s+("[^"$`\r\n]+"|'[^'\r\n]+'|[^\s"'`$;|&<>]+)\s+(grep|ls-files|diff|show|status|log)(?:\s+|$)/i);
  if (gitC) {
    const pasta = desaspar(gitC[1]);
    if (/^\.\.(?:[\\/]|$)|[\\/]\.\.(?:[\\/]|$)|^~(?:[\\/]|$)/.test(pasta)) return false;
    if (relativo(raiz, path.resolve(ctx.dir || raiz, pasta)) === null) return false;
  }
  const gitGrep = Boolean(gitC && gitC[2].toLowerCase() === 'grep') || /^git\s+grep\s+/i.test(baseCmd);
  if (gitGrep && gitGrepAbrePrograma(baseCmd, bruto)) return false;
  const tokens = baseCmd.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i].replace(/^["']|["']$/g, '');
    if (gitGrep || FLAG_PADRAO.test(tokens[i - 1])) {
      if (/^\.\.(?:[\\/]|$)|[\\/]\.\.(?:[\\/]|$)|^~(?:[\\/]|$)/.test(t)) return false;
      continue;
    }
    const partes = t.includes(',') ? t.split(',') : [t];
    if (t.includes(',') && partes.some((p) => !p.trim())) return false;
    for (const bruto of partes) {
      const p = bruto.trim().replace(/^["']|["']$/g, '');
      if (t.includes(',') && !p) return false;
      if (/^\.\.(?:[\\/]|$)|[\\/]\.\.(?:[\\/]|$)|^~(?:[\\/]|$)/.test(p)) return false;
      if (/^[a-zA-Z]:[\\/]/.test(p) && process.platform !== 'win32') return false;
      if (/^[a-zA-Z]:[\\/]/.test(p) || /^\/[^/\s]/.test(p)) {
        const abs = path.resolve(ctx.dir || raiz, p);
        const livreAbs = Array.isArray(ctx.cfg.leituraLivre) && ctx.cfg.leituraLivre.some((l) => l && path.isAbsolute(l) && casa(barras(l), barras(abs)));
        if (relativo(raiz, abs) === null && !livreAbs) return false;
      }
    }
  }
  return true;
}

const desaspar = (t) => (/^(['"])[\s\S]*\1$/.test(t) ? t.slice(1, -1) : t);

// Perfis de escopo fechado (testador, programador, verificador, planejador) podem buscar por shell APENAS em arquivos
// explícitos já permitidos na leitura da task (equivalente à ferramenta Grep quando a IA não a expõe, como no Antigravity CLI).
function ehBuscaEscopadaSegura(ctx, perfil, cmd, bruto) {
  if (temOpcaoPerigosa(cmd, bruto) || META.test(semSeguroBusca(cmd)) || comandoTocaSegredo(cmd)) return false;
  // Aspas desbalanceadas (ou $ / ` dentro de aspas duplas) são recusadas.
  if (/["']/.test(cmd.replace(/'[^'\r\n]*'|"[^"$`\r\n]*"/g, ''))) return false;
  const tokens = cmd.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  if (tokens.length < 3) return false;
  const prog = tokens[0].toLowerCase();
  const alvos = [];

  if (prog === 'select-string') {
    let temPadrao = false;
    const pos = [];
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (/^-(Literal)?Path$/i.test(t)) {
        if (i + 1 >= tokens.length) return false;
        const valor = desaspar(tokens[++i]);
        if (valor.includes(',')) {
          if (/["'`$;&|<>(){}]/.test(valor)) return false;
          const partes = valor.split(',');
          if (partes.some((p) => !p.trim())) return false;
          alvos.push(...partes.map((p) => p.trim()));
        } else {
          alvos.push(valor);
        }
      } else if (/^-(Pattern|Context|Encoding)$/i.test(t)) {
        if (i + 1 >= tokens.length) return false;
        if (/^-Pattern$/i.test(t)) temPadrao = true;
        i++;
      } else if (/^-(SimpleMatch|CaseSensitive|AllMatches|List|Quiet|NotMatch|Raw|NoEmphasis)(?::\$(?:true|false))?$/i.test(t)) {
        continue;
      } else if (t.startsWith('-')) {
        return false;
      } else {
        pos.push(desaspar(t));
      }
    }
    if (!temPadrao && pos.length) pos.shift();
    if (!alvos.length && pos.length === 1) alvos.push(pos.shift());
    if (pos.length) return false;
  } else if (prog === 'rg' || prog === 'grep') {
    let temPadrao = false;
    let fimFlags = false;
    const pos = [];
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (!fimFlags && t === '--') { fimFlags = true; continue; }
      if (!fimFlags && t.startsWith('-')) {
        if (/^(-[eABCm]|--(regexp|context|after-context|before-context|max-count))$/.test(t)) {
          if (i + 1 >= tokens.length) return false;
          if (t === '-e' || t === '--regexp') temPadrao = true;
          i++;
        } else if (/^(--(regexp|context|after-context|before-context|max-count)=|-[ABCm]\d+)$/.test(t)) {
          if (t.startsWith('--regexp=')) temPadrao = true;
        } else if (/^-[niFwclHoEPvs]+$|^--(line-number|ignore-case|fixed-strings|word-regexp|count|files-with-matches|with-filename|only-matching|extended-regexp|pcre2|invert-match|no-messages|no-heading|color=never)$/.test(t)) {
          continue;
        } else {
          return false;
        }
      } else {
        pos.push(desaspar(t));
      }
    }
    if (!temPadrao) {
      if (pos.length < 2) return false;
      pos.shift();
    }
    alvos.push(...pos);
  } else {
    return false;
  }

  if (!alvos.length) return false;
  const raizBase = ctx.dir || ctx.worktree || ctx.cfg.raiz;
  for (const alvo of alvos) {
    if (!alvo || alvo.startsWith('-') || /[*?,`$]/.test(alvo) || /^\.\.(?:[\\/]|$)|[\\/]\.\.(?:[\\/]|$)/.test(alvo)) return false;
    if (/^[a-zA-Z]:[\\/]/.test(alvo) && process.platform !== 'win32') return false;
    const abs = path.resolve(raizBase, alvo);
    try { if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return false; } catch { return false; }
    if (ler({ ...ctx, acao: 'buscar', caminho: alvo }, perfil) !== null) return false;
  }
  return true;
}

// "kit ler", "kit trocar" e "kit formato" seguem as mesmas travas das ferramentas de leitura e edição. undefined = não é um deles.
function rodarKit(ctx, perfil, cmd, dir) {
  const cli = ctx.cli && normal(ctx.cli);
  if (!cli || !cmd.startsWith(`${cli} `)) return undefined;
  const resto = cmd.slice(cli.length + 1);
  if (/^formato\s+/.test(resto) && !META.test(semLiteralBusca(resto))) {
    const tokens = (resto.slice('formato'.length).trim().match(/"[^"$`\r\n]+"|'[^'\r\n]+'|[^\s"'$`;&|<>(){}]+/g) || []).map(desaspar);
    const corrigir = tokens.includes('--corrigir');
    const arquivos = tokens.filter((t) => t !== '--corrigir');
    if (arquivos.length && arquivos.every((t) => !t.startsWith('-'))) {
      for (const arq of arquivos) {
        const alvo = { ...ctx, dir, caminho: arq };
        const erro = corrigir ? escrever({ ...alvo, acao: 'editar' }, perfil) : ler({ ...alvo, acao: 'buscar' }, perfil);
        if (erro) return erro;
      }
      return null;
    }
  }
  const m = resto.match(/^(ler)\s+(?:"([^"$`\r\n]+)"|([^\s"'$`;&|<>(){}]+))(?:\s+(\d+)(?:[-:]|\s+)(\d+))?$/)
    || resto.match(/^(trocar)\s+(?:"([^"$`\r\n]+)"|([^\s"'$`;&|<>(){}]+))$/);
  if (!m) return undefined;
  const [, verbo, aspas, solto, ini, fim] = m;
  const alvo = { ...ctx, dir, caminho: aspas || solto };
  if (verbo === 'trocar') return escrever({ ...alvo, acao: 'editar' }, perfil);
  const pedido = { ...alvo, acao: 'ler', viaCliLer: true, faixa: ini ? { ini: Number(ini) || 1, qtd: Math.max(1, Number(fim) - Number(ini) + 1) } : null };
  const motivo = ler(pedido, perfil);
  ctx.linhas = pedido.linhas;
  return motivo;
}

// "prettier --check a b" em PRONTO também vale só para a ou só para b: conferir menos arquivos não abre nada novo.
function ehParteDoFormato(cmd, lista) {
  if (!soConfereFormato(cmd) || META.test(cmd)) return false;
  const separar = (c) => {
    const tokens = (c.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(desaspar);
    const programa = tokens.findIndex((t) => ehFormatador(t));
    // Depois de "--config" e parecidas vem o valor da opção, não arquivo a conferir.
    const valorDeOpcao = (i) => /^--/.test(tokens[i - 1]) && !/^--(check|list-different|verify-no-changes)$/.test(tokens[i - 1]);
    const ehArquivo = (t, i) => i > programa && !t.startsWith('-') && /[./*]/.test(t) && !valorDeOpcao(i);
    return { arquivos: tokens.filter(ehArquivo), resto: tokens.filter((t, i) => !ehArquivo(t, i)).join(' ') };
  };
  const meu = separar(cmd);
  return meu.arquivos.length > 0 && lista.filter(soConfereFormato).map(separar)
    .some((c) => c.resto === meu.resto && meu.arquivos.every((a) => c.arquivos.includes(a)));
}

// "git diff --stat && git diff -- a.mjs": várias consultas somente-leitura juntas. Cada parte passa pelas mesmas travas de uma sozinha.
// Aspa que engana, ou aberta, não divide: o "&&" poderia estar em outro lugar para o shell.
function partesDeConsulta(bruto) {
  if (ASPA_ENGANOSA.test(bruto)) return [bruto];
  const semTexto = bruto.replace(/'[^'\r\n]*'|"[^"\r\n]*"/g, (s) => '_'.repeat(s.length));
  if (/["']/.test(semTexto)) return [bruto];
  const partes = [];
  let ini = 0;
  for (const m of semTexto.matchAll(/&&/g)) { partes.push(bruto.slice(ini, m.index).trim()); ini = m.index + 2; }
  return [...partes, bruto.slice(ini).trim()];
}

// "node --test --test-name-pattern="x" a.test.mjs": o mesmo teste liberado, só com filtro de nome ou relatório embutido do Node.
// Devolve o comando sem essas opções. As opções do Node só valem antes do arquivo, por isso não cabem como complemento no fim.
const FILTRO_NODE_TEST = /^(node(?:\.exe)?\s+--test)((?:\s+--test-(?:name-pattern=(?:"[^"$`\r\n]*"|'[^'\r\n]*'|[\w.-]+)|reporter=(?:dot|spec|tap)))+)(?=\s)/;
const semFiltroNodeTest = (cmd, bruto) => (ASPA_ENGANOSA.test(bruto) ? cmd : cmd.replace(FILTRO_NODE_TEST, '$1'));

function rodar(ctx, perfil) {
  let { dir } = ctx;
  // "cd / Set-Location <pasta da task> &&/;" antes e "2>&1 | tail -20" (ou Select-Object -Last 20) depois não mudam o que é executado.
  let cmd = semCorteDeSaida(ctx.comando);
  const cd = cmd.match(/^(?:cd(?:\s+\/d)?|chdir|Set-Location(?:\s+-(?:Literal)?Path)?)\s+("[^"$`\r\n]+"|'[^'\r\n]+'|[^\s;&|"'`$]+)\s*(?:&&|;)\s*/i);
  if (cd) {
    const destino = cd[1].replace(/^["']|["']$/g, '').replace(/^\/([a-z])\//i, '$1:/');
    if (mesmo(path.resolve(destino), path.resolve(ctx.worktree || ctx.cfg.raiz))) { cmd = cmd.slice(cd[0].length); dir = destino; }
  }
  const lista = Object.values(comandosDe(perfil, ctx));
  // O comando encadeado do config continua valendo inteiro.
  const inteiros = perfil.shell.map((k) => ctx.cfg.comandos[k]?.trim()).filter(Boolean);
  const bruto = cmd;
  cmd = normal(cmd);
  const doKit = rodarKit(ctx, perfil, cmd, dir);
  if (doKit !== undefined) return doKit;
  if (!aspaEscapadaEscondePipe(bruto) && partesDeConsulta(bruto).every((parte) => {
    const c = normal(parte);
    return ehBuscaLivreSegura({ ...ctx, dir }, perfil, c, parte) || ehBuscaEscopadaSegura({ ...ctx, dir }, perfil, c, parte);
  })) return null;
  cmd = semFiltroNodeTest(cmd, bruto);
  if ([...lista, ...inteiros].map(normal).some((c) => {
    if (cmd === c) return true;
    if (!cmd.startsWith(`${c} `)) return false;
    const resto = cmd.slice(c.length);
    if (aspaEscapadaEscondePipe(bruto) || temOpcaoPerigosa(resto, bruto, /^git\s/i.test(cmd))) return false;
    if (/^git\s(?:.*[\s"'])?grep[\s"']/i.test(cmd) && gitGrepAbrePrograma(cmd, bruto)) return false;
    return !META.test(EH_BUSCA.test(c) ? semLiteralBusca(resto) : resto);
  }) || ehParteDoFormato(cmd, lista.map(normal))) return null;
  if (COPIA.test(cmd)) return `${perfil.base}: ${SEM_COPIA}`;
  const dicaBusca = perfil.le !== 'docs'
    ? (() => {
      const usaGit = temGit(ctx.worktree || ctx.cfg.raiz);
      const usaRg = temRg();
      const opcoes = usaGit
        ? ['git grep -n "<termo>"', 'git diff -- <arq>', 'git ls-files', ...(usaRg ? ['rg'] : []), 'Select-String']
        : process.platform === 'win32'
          ? ['Select-String -Path "*.ext" -Pattern "<termo>"', 'Get-ChildItem', ...(usaRg ? ['rg'] : [])]
          : [...(usaRg ? ['rg'] : []), 'grep -rn "<termo>" .'];
      return ` Para consulta/busca somente-leitura no projeto, use um comando simples: ${opcoes.join(' | ')} (sem ;, $ ou redirecionamento).`;
    })()
    : '';
  const dicaExtras = ['teste', 'codigo'].includes(perfil.escreve)
    ? 'comando fixo do projeto entra em comandosExtras (lista ou por agente) no .kit/config.json'
    : `comando fixo do projeto para ${perfil.base} entra em comandosExtras.${perfil.base} (ou comandosExtras["*"]) no .kit/config.json`;
  const dicaSaida = perfil.shell.length ? ` ${dicaSaidaLonga(ctx.ia)}` : '';
  const dicaKit = ctx.cli && cmd.startsWith(`${normal(ctx.cli)} `) && /^(ler|trocar|formato)(?:\s|$)/.test(cmd.slice(normal(ctx.cli).length + 1))
    ? ` Sintaxe válida do kit: ${ctx.cli} ler <arquivo> <início>-<fim> | ${ctx.cli} formato <arquivo...> (sem encadear com ;).`
    : '';
  return `${perfil.base} só roda, um por vez e sem juntar com outro: ${lista.join(' | ') || 'nada (nenhum comando em .kit/config.json)'}.${dicaSaida}${dicaBusca}${dicaKit} Ler e editar arquivo é só pelas ferramentas dedicadas${ctx.ia === 'ollama' ? ' (ler_arquivo, buscar_texto, editar_arquivo; não use cat nem grep)' : ''}, mesmo que a sessão sugira o shell; ${dicaExtras}`;
}

const BLOQUEADAS = {
  web: 'pesquisa na internet é só do orquestrador. Devolva: FALTA: <o que precisa saber>',
  delegar: 'subagente não chama outro agente. Devolva ao orquestrador',
  mcp: 'ferramenta externa é só do orquestrador. Devolva: FALTA: <o que precisa>',
};

// ctx: { cfg, agente, task, liberados, worktree, dir, linhasLidas, cli, acao, caminho, faixa, comando }
export function decidir(ctx) {
  const perfil = perfilDe(ctx.agente);
  if (BLOQUEADAS[ctx.acao]) return BLOQUEADAS[ctx.acao];
  if (ctx.acao === 'ler' || ctx.acao === 'buscar') return ler(ctx, perfil);
  if (ctx.acao === 'listar') {
    const { rel, fora } = localizar(ctx, ctx.caminho || '.');
    return rel === null ? fora : null;
  }
  if (ctx.acao === 'editar' || ctx.acao === 'criar') return escrever(ctx, perfil);
  if (ctx.acao === 'shell') return rodar(ctx, perfil);
  return null;
}
