// Lê, confere e marca tasks em markdown. Aceita o formato telegráfico e os rótulos do kit antigo.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { barras, casa, contarLinhas, ehConfigDeLint, ehConfigDeTeste, ehDocumento, ehManifesto, ehTeste, lerLista, relativo } from './caminhos.mjs';
import { perigo } from './seguranca.mjs';

const APELIDOS = {
  'depende de': 'DEP', 'módulo/agent': 'MODULO', 'arquivos (escopo)': 'ARQ', arquivos: 'ARQ', 'referências': 'REF',
  objetivo: 'OBJ', input: 'LER', output: 'SAIDA', passos: 'FAZER', 'testes tdd': 'TESTES', 'pronto quando': 'PRONTO',
  'fora do escopo': 'FORA', 'notas para a ia': 'NOTAS', tipo: 'TIPO', contrato: 'CONTRATO', 'padrão': 'PADRAO', 'saída': 'SAIDA',
};
const CAMPOS = ['TIPO', 'DEP', 'RISCO', 'TDD', 'OBJ', 'LIB', 'ARQ', 'LER', 'REF', 'CONTRATO', 'PADRAO', 'ESQUELETO', 'FAZER',
  'TESTES', 'NUNCA', 'PRONTO', 'FORA', 'SAIDA', 'NOTAS', 'MODULO'];
const OBRIGATORIOS = ['TIPO', 'OBJ', 'ARQ', 'FAZER', 'TESTES', 'PRONTO'];
const RISCO_ALTO = /fiscal|dinheiro|dados|seguran[cç]a/i;
// O \r? é para arquivo CRLF: marcarFeitas separa só por \n, para regravar a quebra de linha original.
const TASK = /^###\s+(T-\d+[a-z]?)\b[\s:—–-]*(.*)\r?$/;

// Lacuna é "<preencher>". Genérico (Task<Dto>), tag XML/JSX e <T>(x) são código.
const lacuna = (s) => /\bTODO\b/.test(s) || /a definir/i.test(s)
  || [...s.matchAll(/(?<![\w)\]])<([^<>\n]{2,60})>(?!\()/g)].some(([, x]) => !/^\/|\/$|=/.test(x) && !s.includes(`</${x.split(/\s/)[0]}>`));

function nomeCampo(cru) {
  const n = cru.replace(/\*/g, '').trim();
  const semNota = n.replace(/\s*\(escrever.*$|\s*\(opcional\)$/i, '').toLowerCase();
  if (APELIDOS[semNota]) return APELIDOS[semNota];
  const alto = n.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return CAMPOS.includes(alto) ? alto : null;
}

function lerCampos(linhas) {
  const campos = {};
  let atual = null;
  for (const l of linhas) {
    const m = l.match(/^- (\*\*)?([^:*]+?)\s*:(?:\*\*)?\s*(.*)$/);
    const nome = m && nomeCampo(m[2]);
    if (nome) {
      atual = nome;
      // "- TIPO: api · DEP: T-011 · RISCO: fiscal": vários campos curtos na mesma linha.
      const [valor, ...outros] = m[3].split(/\s+·\s+(?=[A-Z]{3,}:)/);
      campos[nome] = valor.trim();
      for (const o of outros) {
        const i = o.indexOf(':');
        const k = nomeCampo(o.slice(0, i));
        if (k) campos[k] = o.slice(i + 1).trim();
      }
    } else if (atual && /^\s+\S|^```/.test(l)) {
      campos[atual] += `\n${l.replace(/^ {2}/, '')}`;
    } else if (/^- /.test(l)) {
      atual = null;
    }
  }
  return campos;
}

export function lerTasks(md, arquivo = '') {
  const linhas = md.split(/\r?\n/);
  const tasks = [];
  const nivel = (md.match(/^\W*NIVEL\W+(\w+)/im)?.[1] || '').toLowerCase();
  let grupo = '';
  for (let i = 0; i < linhas.length; i++) {
    if (/^##\s/.test(linhas[i])) grupo = linhas[i].replace(/^##\s*/, '');
    const m = linhas[i].match(TASK);
    if (!m) continue;
    let fim = i + 1;
    let cerca = false;
    while (fim < linhas.length && (cerca || !/^#{1,3}\s/.test(linhas[fim]))) {
      if (/^\s*```/.test(linhas[fim])) cerca = !cerca;
      fim++;
    }
    const corpo = linhas.slice(i + 1, fim);
    const campos = lerCampos(corpo);
    const caixa = corpo.find((l) => /^\s*- \[[ xX]\]/.test(l)) || '';
    tasks.push({
      id: m[1], titulo: m[2].trim(), grupo, nivel, arquivo, linha: i + 1, linhaFim: fim,
      antiga: corpo.some((l) => /^- \*{0,2}(Arquivos \(escopo\)|Testes TDD|Pronto quando)/i.test(l)),
      feita: /\[[xX]\]/.test(caixa),
      dep: (campos.DEP || '').match(/T-\d+[a-z]?/g) || [],
      escrita: lerLista(campos.ARQ),
      leitura: [...lerLista(campos.LER), // PADRÃO é texto livre: pasta, módulo e curinga não liberam leitura nem impedem a task.
        ...lerLista(campos.PADRAO).filter((a) => /\.\w+$/.test(a.caminho) && !/[*?]/.test(a.caminho)).map((a) => ({ ...a, opcional: true }))],
      campos,
      texto: linhas.slice(i, fim).join('\n').trim(),
    });
    i = fim - 1;
  }
  return tasks;
}

const mds = (dir) => (fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(dir, f)) : []);

export function arquivosDeTasks(cfg, { arquivadas = false } = {}) {
  const d = path.join(cfg.raiz, cfg.docsDir);
  const principal = path.join(d, 'TASKS.md');
  return [...(fs.existsSync(principal) ? [principal] : []), ...mds(path.join(d, 'tasks')), ...mds(path.join(d, 'planos')),
    ...(arquivadas ? mds(path.join(d, 'arquivo')) : [])];
}

export const listarTasks = (cfg, op) => arquivosDeTasks(cfg, op).flatMap((f) => lerTasks(fs.readFileSync(f, 'utf8'), f));
export const acharTask = (cfg, id) => listarTasks(cfg).find((t) => t.id === id) || null;

// IDs nunca se repetem, nem com os do arquivo morto.
export function proximoId(cfg) {
  const n = Math.max(0, ...listarTasks(cfg, { arquivadas: true }).map((t) => Number(t.id.match(/\d+/)[0])));
  return `T-${String(n + 1).padStart(3, '0')}`;
}

export function marcarFeitas(md, ids) {
  const linhas = md.split('\n');
  const marcadas = [];
  for (const id of ids) {
    const ini = linhas.findIndex((l) => l.match(TASK)?.[1] === id);
    if (ini < 0) continue;
    for (let i = ini + 1; i < linhas.length && !/^#{1,3}\s/.test(linhas[i]); i++) {
      if (/^\s*- \[ \]/.test(linhas[i])) {
        linhas[i] = linhas[i].replace('- [ ]', '- [x]');
        marcadas.push(id);
        break;
      }
    }
  }
  return { md: linhas.join('\n'), marcadas };
}

export function reabrirTask(md, id) {
  const linhas = md.split('\n');
  const ini = linhas.findIndex((l) => l.match(TASK)?.[1] === id);
  if (ini < 0) return { md, reaberta: false };
  for (let i = ini + 1; i < linhas.length && !/^#{1,3}\s/.test(linhas[i]); i++) {
    if (/^\s*- \[[xX]\]/.test(linhas[i])) {
      linhas[i] = linhas[i].replace(/- \[[xX]\]/, '- [ ]');
      return { md: linhas.join('\n'), reaberta: true };
    }
  }
  return { md, reaberta: false };
}

export const ehRiscoAlto = (t) => RISCO_ALTO.test(t?.campos?.RISCO || '');

// Plano direto sem risco alto: o programador escreve também o teste e não há revisão (regra do /executar).
export const direta = (t) => t?.nivel === 'direto' && !ehRiscoAlto(t);

// Tasks sem etapa de testador: direta, TIPO infra/config, ou RISCO baixo no modo adaptativo (salvo TDD: separado ou perfil rigoroso).
export const semTestador = (t, cfg = null) => {
  if (!t) return false;
  if (direta(t) || /^\s*(infra|config)\b/i.test(t?.campos?.TIPO || '')) return true;
  const exec = cfg?.execucao;
  if (!exec || exec.perfil === 'rigoroso') return false;
  if (/separado/i.test(t.campos?.TDD || '')) return false;
  if (ehRiscoAlto(t)) return exec.tddIntegradoAltoRisco === true;
  return exec.tddIntegradoBaixoRisco !== false;
};

// Task elegível a revisão determinística (checar-diff) ou revisão consolidada por lote em vez de revisor LLM individual obrigatório.
export const revisaoDispensavel = (t, cfg = null) => {
  if (!t) return false;
  if (direta(t)) return true;
  const exec = cfg?.execucao;
  if (!exec || exec.perfil === 'rigoroso' || exec.revisaoBaixoRisco === 'sempre') return false;
  return !ehRiscoAlto(t);
};

// Revisão que aceita o modelo leve (papel "revisar.leve"): fora de fiscal, dinheiro e segurança, ou task já revisada, em que falta só conferir a correção.
const RISCO_REVISAO_FORTE = /fiscal|dinheiro|seguran[cç]a/i;
export const revisaoLeve = (tasks, estado) => tasks.length > 0
  && tasks.every((t) => Boolean(estado?.vereditos?.[t.id]?.revisor) || !RISCO_REVISAO_FORTE.test(t.campos?.RISCO || ''));

export const sobrepoe = (a, b) => a.escrita.some((x) => b.escrita.some((y) => casa(x.caminho, y.caminho) || casa(y.caminho, x.caminho)));

// Próximas executáveis: dependências prontas e sem arquivo em comum entre elas.
export function prontas(cfg) {
  const todas = listarTasks(cfg, { arquivadas: true });
  const feitas = new Set(todas.filter((t) => t.feita).map((t) => t.id));
  const lote = [];
  for (const t of todas) {
    if (t.feita || !t.dep.every((d) => feitas.has(d))) continue;
    if (lote.length < cfg.limites.paralelo && !lote.some((o) => sobrepoe(o, t))) lote.push(t);
  }
  return lote;
}

// Validar o plano inteiro pergunta isto uma vez por task: a resposta vale por alguns segundos.
let lista = { raiz: '', quando: 0, arquivos: [] };
function arquivosDoProjeto(raiz) {
  if (lista.raiz === raiz && Date.now() - lista.quando < 3000) return lista.arquivos;
  let arquivos;
  try {
    arquivos = execFileSync('git', ['-C', raiz, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 50e6, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).split('\n');
  } catch {
    arquivos = fs.readdirSync(raiz, { recursive: true }).map(String).filter((f) => !/(^|[\\/])(node_modules|\.git|\.worktrees)[\\/]/.test(f));
  }
  lista = { raiz, quando: Date.now(), arquivos: arquivos.filter(Boolean).map(barras) };
  return lista.arquivos;
}

// Texto dos manifestos de dependência do projeto, para conferir se a lib da task existe mesmo.
const manifestos = (raiz) => arquivosDoProjeto(raiz).filter((f) => ehManifesto(f) && !/\.dproj$/i.test(f))
  .map((f) => { try { return fs.readFileSync(path.join(raiz, f), 'utf8'); } catch { return ''; } }).join('\n').toLowerCase();

// "Copiar de publica.ts" sem publica.ts em LER: o agente é mandado abrir um arquivo que a trava recusa.
function citadosForaDoEscopo(cfg, t) {
  const texto = ['OBJ', 'CONTRATO', 'FAZER', 'TESTES', 'NOTAS'].map((c) => t.campos[c] || '').join('\n');
  const citados = [...new Set(lerLista(texto).map((a) => a.caminho))].filter((c) => /\.\w+$/.test(c) && !/[*?]/.test(c));
  if (!citados.length) return [];
  const doEscopo = [...t.escrita, ...t.leitura];
  const temNome = (c) => doEscopo.some((a) => casa(a.caminho, c) || path.posix.basename(a.caminho) === c);
  const soltos = citados.filter((c) => !temNome(c));
  if (!soltos.length) return [];
  const todos = arquivosDoProjeto(cfg.raiz).filter((f) => !ehManifesto(f) && !ehConfigDeTeste(f) && !ehConfigDeLint(f) && !ehTeste(f) && !ehDocumento(f, cfg.docsDir));
  return soltos.flatMap((c) => {
    const achados = todos.filter((f) => f === c || f.endsWith(`/${c}`));
    // Nome comum demais (index.ts) não diz qual é: melhor calar que acusar o arquivo errado.
    return achados.length === 1 ? [achados[0]] : [];
  }).filter((c, i, l) => l.indexOf(c) === i && !doEscopo.some((a) => casa(a.caminho, c))).slice(0, 5);
}

// Caractere que encadeia, redireciona ou expande algo no shell.
export const META = /[;&|<>`$\r\n(){}]/;
// Em comando de busca, aspas simples são só texto. Nos outros (bash -c, ssh) o conteúdo pode ser executado.
const semLiteral = (c) => (c.includes('"') || !/^(select-string|grep|rg|git grep)\s/i.test(c) ? c : c.replace(/'[^'\n]*'/g, "''"));
const NAO_COMANDO = /^manual\b|^\S*[^\x20-\x7e]|^\S+\s+=\s|\s\.{3}(\s|$)/i;
const PARECE_COMANDO = /^([a-z][\w.-]*|[A-Za-z]+-[A-Za-z]+|\S+\.(exe|ps1|bat|cmd|sh))\s/;

// O que está entre crases em PRONTO: livres o agente pode rodar; barrados parecem comando, mas a trava não libera.
export function comandosDoPronto(task) {
  const todos = [...(task?.campos.PRONTO || '').matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter((c) => /\s/.test(c) && !NAO_COMANDO.test(c));
  const livre = (c) => !META.test(semLiteral(c)) && !perigo(c);
  return { livres: todos.filter(livre), barrados: todos.filter((c) => !livre(c) && PARECE_COMANDO.test(c)) };
}

// Formatador do projeto inteiro em PRONTO não entra no shell de subagente: reformataria arquivos fora de ARQ.
export const ehFormatadorEmMassa = (cmd, cfg) => {
  const c = String(cmd || '').trim();
  if (!c) return false;
  if (cfg.comandos.format && c === cfg.comandos.format.trim()) return true;
  return /^(npm|pnpm|yarn|bun)\s+(run\s+)?format(?::[\w-]+)?$/i.test(c) || /\b(prettier|biome)\b.*\s\.(\s|$)/i.test(c);
};

// Formatador, mesmo citando arquivo de teste, não é teste. Só a versão que confere, sem gravar, o kit roda sozinho.
export const ehFormatador = (cmd) => /(^|\s)(prettier|dprint|biome\s+format|dotnet\s+format|ruff\s+format|black|gofmt|rustfmt)(\s|$)/i.test(String(cmd || ''));
export const soConfereFormato = (cmd) => ehFormatador(cmd) && /\s(--check|-c|--list-different|-l|--verify-no-changes)(\s|$)|\bdprint\s+check\b/.test(cmd) && !/\s(--write|-w)(\s|$)/.test(cmd);

// Confere sem IA se a task está pronta para executar. Devolve a lista de problemas; os que começam com "aviso:" não impedem.
// Quem valida várias passa "todas" (listarTasks com arquivadas) já lida: sem isso, cada task relê todos os planos.
export function validar(cfg, t, { todas = listarTasks(cfg, { arquivadas: true }) } = {}) {
  const p = [];
  for (const c of OBRIGATORIOS) if (!(t.campos[c] || '').trim()) p.push(`falta ${c}`);
  for (const c of ['CONTRATO', 'LIB', 'PRONTO']) if (lacuna(t.campos[c] || '')) p.push(`${c} ainda com lacuna (<preencher>, TODO ou "a definir")`);
  if (t.campos.ARQ && !t.escrita.length) p.push('ARQ sem caminho de arquivo');

  // Como acharTask: sem o arquivo morto, e a primeira de cada ID vence.
  const morto = path.join(cfg.raiz, cfg.docsDir, 'arquivo') + path.sep;
  const porId = new Map(todas.filter((x) => !x.arquivo.startsWith(morto)).reverse().map((x) => [x.id, x]));
  const criadoAntes = (caminho) => t.dep.some((d) => porId.get(d)?.escrita.some((e) => casa(e.caminho, caminho)));
  const fora = (caminho) => relativo(cfg.raiz, caminho) === null;
  const motivoFora = `fora de ${cfg.raiz}, e o agente só mexe dentro dela. Monorepo: planeje e execute com o kit na raiz do repositório`;
  for (const a of t.escrita) {
    if (fora(a.caminho)) { p.push(`ARQ ${a.caminho}: ${motivoFora}`); continue; }
    const existe = fs.existsSync(path.join(cfg.raiz, a.caminho));
    if (/[*?]/.test(a.caminho)) p.push(`ARQ ${a.caminho}: liste os arquivos, sem curinga`);
    else if (!existe && !a.novo && !criadoAntes(a.caminho)) p.push(`ARQ ${a.caminho}: não existe; marque (novo) ou corrija`);
  }
  for (const l of t.leitura.filter((x) => !x.opcional)) {
    if (fora(l.caminho)) { p.push(`LER ${l.caminho}: ${motivoFora}`); continue; }
    if (/[*?]/.test(l.caminho)) { p.push(`LER ${l.caminho}: liste os arquivos, sem curinga`); continue; }
    const abs = path.join(cfg.raiz, l.caminho);
    if (!fs.existsSync(abs)) { if (!criadoAntes(l.caminho)) p.push(`LER ${l.caminho}: não existe`); continue; }
    if (fs.statSync(abs).isDirectory()) { p.push(`LER ${l.caminho}: é pasta; liste os arquivos`); continue; }
    const n = contarLinhas(abs);
    // Arquivo que nasceu em outra task do plano: quando esta foi escrita, ninguém sabia o tamanho. O MAPA do pacote mostra as linhas.
    const nasceuNoPlano = () => todas.some((x) => x.id !== t.id && x.escrita.some((e) => e.novo && casa(e.caminho, l.caminho)));
    const nota = (l.faixa ? l.faixa[1] > n : n > cfg.limites.linhasPorLeitura) && nasceuNoPlano() ? 'aviso: ' : '';
    if (l.faixa && l.faixa[1] > n) p.push(`${nota}LER ${l.caminho}:${l.faixa.join('-')}: arquivo tem ${n} linhas`);
    if (!l.faixa && n > cfg.limites.linhasPorLeitura) p.push(`${nota}LER ${l.caminho}: ${n} linhas; informe a faixa (arquivo:ini-fim)`);
  }
  for (const c of citadosForaDoEscopo(cfg, t)) p.push(`aviso: a task cita ${c}, que não está em ARQ, LER nem PADRÃO: o agente não vai poder abrir. Precisa dele → ponha em LER`);

  if (t.escrita.length && t.escrita.every((a) => a.teste) && !/teste/i.test(t.campos.TIPO || '')) p.push('ARQ só tem teste: junte com a task do código (ou TIPO: teste, se é só cobertura)');

  const ids = new Set(todas.map((x) => x.id));
  for (const d of t.dep) if (!ids.has(d)) p.push(`DEP ${d}: não existe`);

  const testes = (t.campos.TESTES || '').split(/\s+·\s+|\n/).filter((x) => /\w/.test(x)).length;
  if (RISCO_ALTO.test(t.campos.RISCO || '') && testes < 3) p.push(`RISCO ${t.campos.RISCO}: pede 3+ casos em TESTES (sucesso, erro e borda), há ${testes}`);
  if (t.campos.TESTES && !/^\s*(manual|nenhum)/i.test(t.campos.TESTES) && !t.escrita.some((a) => a.teste)) p.push('TESTES definidos, mas ARQ não tem arquivo de teste');

  const pronto = t.campos.PRONTO || '';
  if (pronto && !/`[^`]+`|manual/i.test(pronto) && !Object.values(cfg.comandos).some((c) => c && pronto.includes(c))) p.push('aviso: PRONTO sem comando que prove (ou "manual: ...")');
  for (const c of comandosDoPronto(t).barrados) p.push(`aviso: PRONTO \`${c}\`: o agente não vai poder rodar. Um comando por par de crases, sem encadear, redirecionar nem expandir; $ e {} só em busca (Select-String, grep), entre aspas simples`);
  for (const c of comandosDoPronto(t).livres.filter((x) => ehFormatadorEmMassa(x, cfg))) p.push(`aviso: PRONTO \`${c}\`: formata o projeto inteiro e o agente não vai poder rodar; cite o formatador só com os arquivos de ARQ`);

  const libs = (t.campos.LIB || '').split(/\s*;\s*/).filter((l) => l && !/instalar|nenhuma|nativ|padr[aã]o|na imagem/i.test(l)).map((l) => l.replace(/`/g, '').match(/^@?[^\s@(·]+/)?.[0]).filter(Boolean);
  const m = libs.length ? manifestos(cfg.raiz) : '';
  // Sem manifesto conhecido (Delphi, por exemplo) não há como conferir.
  if (m) for (const l of libs) if (!m.includes(l.toLowerCase())) p.push(`LIB ${l}: não está no manifesto; marque (instalar) ou corrija`);
  // Task do kit antigo não tinha faixa, lib nem contrato: só a falta de escopo impede.
  return t.antiga ? p.map((x) => (/^(falta ARQ|ARQ sem|aviso:)/.test(x) ? x : `aviso: ${x}`)) : p;
}
export const impeditivos = (problemas) => problemas.filter((p) => !p.startsWith('aviso:'));
