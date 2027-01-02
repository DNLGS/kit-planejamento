// Copia o núcleo para ~/.kit-agentes e gera agentes, comandos e hooks nas pastas globais de cada IA.
// Tudo que é sobrescrito vai antes para ~/.kit-agentes/backup/<data>/. --remover desfaz só o que o kit criou.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as pausa } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { barras } from '../nucleo/caminhos.mjs';
import { CASA, INSTALADO, lerConfig, lerJson } from '../nucleo/config.mjs';
import { lerServidor, pararServidor } from '../nucleo/servidor-hooks.mjs';
import { comandoCli, doProjeto, globais, MARCA, PAPEL_AGENTE, PASTA_PROJETO } from './gerar.mjs';

const FONTE = path.join(import.meta.dirname, '..');
const PARTES = ['cli.mjs', 'package.json', 'nucleo', 'textos', 'adaptadores'];
export const IAS = {
  claude: { nome: 'Claude Code', dir: () => process.env.CLAUDE_CONFIG_DIR || path.join(CASA(), '.claude') },
  opencode: { nome: 'OpenCode', dir: () => path.join(process.env.XDG_CONFIG_HOME || path.join(CASA(), '.config'), 'opencode') },
  antigravity: { nome: 'Antigravity', dir: () => path.join(process.env.ANTIGRAVITY_CONFIG_DIR || path.join(CASA(), '.gemini', 'config'), 'plugins', 'kit-agentes') },
};
const EVENTOS = { PreToolUse: 30, PostToolUse: 90, SubagentStop: 30, SessionStart: 30, UserPromptSubmit: 15, Stop: 600 };
const registro = () => path.join(INSTALADO(), 'instalado.json');
const HOST = '127.0.0.1';
const PORTA_INICIAL = 4790;
const VERSAO_CLAUDE = '2.1.295'; // a primeira com onFailure: antes dela, servidor fora do ar soltaria a trava
const ESPERA_SERVIDOR = 10000;
const DO_SERVIDOR = ['servidor.json', 'servidor.on', 'curl-hook.cfg', 'sessoes'];
const urlClaude = (porta) => `http://${HOST}:${porta}/claude`;
// Sem o cabeçalho, um hook na mesma url é do usuário.
const httpDoKit = (h) => h.type === 'http' && /^http:\/\/127\.0\.0\.1:\d+\/claude$/.test(h.url || '')
  && Object.keys(h.headers || {}).some((k) => k.toLowerCase() === 'x-kit-token');
const doKit = (h) => /\.kit-agentes[\\/]/.test(JSON.stringify(h)) || httpDoKit(h);
const temHttp = (s) => Object.values(s?.hooks || {}).flat().some((g) => g.hooks?.some(httpDoKit));
export const BIN_GLOBAL = () => path.join(CASA(), '.local', 'bin');

function shimsCli() {
  const cli = path.join(INSTALADO(), 'cli.mjs');
  const posix = `#!/bin/sh\n# ${MARCA}\nexec node "${barras(cli)}" "$@"\n`;
  const cmd = `@echo off\r\n:: ${MARCA}\r\nnode "${cli}" %*\r\n`;
  return {
    kit: posix,
    ...(process.platform === 'win32' ? { 'kit.cmd': cmd } : {}),
  };
}

// Saída de comando que deu certo e passa disto vai para arquivo, e a conversa recebe só a prévia e o caminho (Claude Code 2.1.261+; o padrão dele é 30000).
const SAIDA_MAXIMA = 12000;

// Troca só as entradas do kit; o resto do settings.json fica como está. servidor: { porta, token } quando ligado.
export function ajustarSettings(s, instalar, servidor = null) {
  const hooks = {};
  for (const [evento, grupos] of Object.entries(s.hooks || {})) {
    const resto = grupos.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !doKit(h)) })).filter((g) => g.hooks.length);
    if (resto.length) hooks[evento] = resto;
  }
  if (instalar) {
    const args = [barras(path.join(INSTALADO(), 'adaptadores', 'claude', 'hook.mjs'))];
    for (const [evento, timeout] of Object.entries(EVENTOS)) {
      // Sem matcher no PreToolUse: toda ferramenta de subagente passa pela trava. No PostToolUse só as que o kit usa.
      const matcher = evento === 'PostToolUse' ? { matcher: 'Bash|PowerShell|Edit|MultiEdit|NotebookEdit|Write|Agent|Task' } : {};
      const entrada = servidor && ['PreToolUse', 'PostToolUse'].includes(evento)
        ? { type: 'http', url: urlClaude(servidor.porta), timeout, ...(evento === 'PreToolUse' ? { onFailure: 'block' } : {}), headers: { 'x-kit-token': servidor.token } }
        : { type: 'command', command: 'node', args, timeout };
      (hooks[evento] ||= []).push({ ...matcher, hooks: [entrada] });
    }
  }
  const r = { ...s, hooks };
  if (!Object.keys(hooks).length) delete r.hooks;
  // Valor escolhido pelo usuário vence, e fica quando o kit sai.
  if (instalar) r.bashOutputMaxChars ??= SAIDA_MAXIMA;
  else if (r.bashOutputMaxChars === SAIDA_MAXIMA) delete r.bashOutputMaxChars;
  return r;
}

// Não use fs.cpSync recursivo: no Windows ele grava na pasta errada quando o caminho tem acento (usuário "João", por exemplo).
function copiar(de, para) {
  const pasta = fs.statSync(de).isDirectory();
  fs.mkdirSync(pasta ? para : path.dirname(para), { recursive: true });
  if (!pasta) return fs.copyFileSync(de, para);
  for (const f of fs.readdirSync(de)) copiar(path.join(de, f), path.join(para, f));
}

function operador(simular) {
  const passos = [];
  const pasta = path.join(INSTALADO(), 'backup', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
  const faz = (txt, f) => { passos.push(txt); if (!simular) f(); };
  return {
    passos,
    guardar(f) {
      if (!fs.existsSync(f)) return;
      const destino = path.join(pasta, barras(path.relative(path.parse(f).root, f)));
      faz(`backup ${f}`, () => copiar(f, destino));
    },
    escrever(f, texto) {
      // O git pode ter trocado a quebra de linha no checkout.
      if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') === texto.replace(/\r\n/g, '\n')) return;
      if (fs.existsSync(f) && !fs.readFileSync(f, 'utf8').slice(0, 3000).includes(MARCA)) this.guardar(f);
      faz(`${fs.existsSync(f) ? 'atualiza' : 'cria'} ${f}`, () => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); });
    },
    apagar(f) { if (fs.existsSync(f)) faz(`remove ${f}`, () => fs.rmSync(f, { recursive: true, force: true })); },
    faz,
  };
}

const limparVazias = (f, ate) => {
  for (let d = path.dirname(f); d !== ate && d.startsWith(ate); d = path.dirname(d)) {
    if (!fs.existsSync(d)) continue;
    if (fs.readdirSync(d).length) return;
    fs.rmdirSync(d);
  }
};

export function instalar({ ias = Object.keys(IAS), simular = false } = {}) {
  const op = operador(simular);
  const antes = lerJson(registro()).valor || { arquivos: [], ias: [] };
  if (path.resolve(FONTE) !== path.resolve(INSTALADO())) {
    op.faz(`copia o núcleo para ${INSTALADO()}`, () => {
      for (const p of PARTES) {
        fs.rmSync(path.join(INSTALADO(), p), { recursive: true, force: true });
        copiar(path.join(FONTE, p), path.join(INSTALADO(), p));
      }
    });
  }
  const padrao = lerJson(path.join(INSTALADO(), 'padrao.json')).valor || {};
  const arquivos = [];
  const dirBin = BIN_GLOBAL();
  for (const [nome, texto] of Object.entries(shimsCli())) {
    const f = path.join(dirBin, nome);
    op.escrever(f, texto);
    if (!simular && nome === 'kit' && process.platform !== 'win32') {
      try { fs.chmodSync(f, 0o755); } catch { /* ok */ }
    }
    arquivos.push(f);
  }
  for (const ia of ias) {
    const dir = IAS[ia].dir();
    for (const [rel, texto] of Object.entries(globais(ia, padrao.ias))) {
      const f = path.join(dir, rel);
      op.escrever(f, texto);
      arquivos.push(f);
    }
    if (ia === 'claude') {
      const f = path.join(dir, 'settings.json');
      const s = lerJson(f);
      if (s.erro) throw new Error(`settings.json ilegível, nada foi alterado nele: ${s.erro}`);
      // Mantém o modo atual; quem para e religa o servidor é religarServidor, depois da cópia.
      const srv = lerServidor();
      const novo = `${JSON.stringify(ajustarSettings(s.valor || {}, true, srv?.ativo && temHttp(s.valor) ? srv : null), null, 2)}\n`;
      if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== novo) {
        op.guardar(f);
        op.faz(`hooks em ${f}`, () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, novo); });
      }
    }
  }
  // O que uma versão anterior criou e esta não cria mais. IA não citada agora continua instalada.
  const deOutra = (f) => antes.ias.some((ia) => !ias.includes(ia) && f.startsWith(IAS[ia].dir() + path.sep));
  for (const f of antes.arquivos) {
    if (arquivos.includes(f) || deOutra(f)) continue;
    op.apagar(f);
    const ia = antes.ias.find((x) => IAS[x] && f.startsWith(IAS[x].dir() + path.sep));
    if (!simular && ia) limparVazias(f, ia === 'antigravity' ? path.dirname(IAS[ia].dir()) : IAS[ia].dir());
  }
  const todos = [...arquivos, ...antes.arquivos.filter(deOutra)];
  const fonte = path.resolve(FONTE) !== path.resolve(INSTALADO()) ? path.resolve(FONTE) : (antes.fonte || '');
  op.faz(`registro em ${registro()}`, () => fs.writeFileSync(registro(), JSON.stringify({ quando: new Date().toISOString(), ...(fonte ? { fonte } : {}), ias: [...new Set([...antes.ias, ...ias])], arquivos: todos }, null, 2)));
  return op.passos;
}

// Com o servidor no ar, chame antes pararParaRemover: sem servidor.json não há token para pará-lo.
export function remover({ simular = false } = {}) {
  const op = operador(simular);
  const reg = lerJson(registro()).valor;
  if (!reg) throw new Error('o kit não está instalado');
  for (const f of reg.arquivos) {
    op.apagar(f);
    const ia = reg.ias.find((x) => IAS[x] && f.startsWith(IAS[x].dir() + path.sep));
    if (!simular && ia) limparVazias(f, ia === 'antigravity' ? path.dirname(IAS[ia].dir()) : IAS[ia].dir());
    else if (!simular && f.startsWith(BIN_GLOBAL() + path.sep)) limparVazias(f, path.dirname(BIN_GLOBAL()));
  }
  if (reg.ias.includes('claude')) {
    const f = path.join(IAS.claude.dir(), 'settings.json');
    const s = lerJson(f);
    if (s.valor) { op.guardar(f); op.faz(`tira os hooks de ${f}`, () => fs.writeFileSync(f, `${JSON.stringify(ajustarSettings(s.valor, false), null, 2)}\n`)); }
  }
  // padrao.json e backup são do usuário: ficam.
  for (const p of [...PARTES, 'instalado.json', ...DO_SERVIDOR]) op.apagar(path.join(INSTALADO(), p));
  return op.passos;
}

function lerSettings() {
  const f = path.join(IAS.claude.dir(), 'settings.json');
  const s = lerJson(f);
  if (s.erro) throw new Error(`settings.json ilegível, nada foi alterado nele: ${s.erro}`);
  return { f, valor: s.valor || {} };
}

const temClaude = () => Boolean(lerJson(registro()).valor?.ias?.includes('claude'));
// Não lança: settings.json ilegível não pode impedir de desligar o servidor em quem nem usa o Claude.
const httpSobrando = () => temHttp(lerJson(path.join(IAS.claude.dir(), 'settings.json')).valor);

// servidor null: modo direto. Entrada http do kit sai mesmo sem instalado.json: com o servidor parado ela bloquearia tudo.
function trocarModo(servidor) {
  const claude = temClaude();
  if (!claude && !httpSobrando()) return;
  const { f, valor } = lerSettings();
  // Registro sem o Claude: só tira as entradas, porque o remover não limparia as novas.
  const novo = `${JSON.stringify(ajustarSettings(valor, claude || !fs.existsSync(registro()), servidor), null, 2)}\n`;
  const existe = fs.existsSync(f);
  if (servidor && existe) fs.chmodSync(f, 0o600); // vai guardar o token: fecha antes de gravar
  if (existe && fs.readFileSync(f, 'utf8') === novo) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, novo, servidor ? { mode: 0o600 } : {});
}

// Os dois arquivos guardam o token: só o dono lê. mode só vale ao criar, por isso o chmod.
function gravarPrivado(nome, texto) {
  const f = path.join(INSTALADO(), nome);
  fs.writeFileSync(f, texto, { mode: 0o600 });
  fs.chmodSync(f, 0o600);
}

const gravarServidor = ({ ativo, porta, token }) => gravarPrivado('servidor.json', `${JSON.stringify({ ativo, porta, token }, null, 2)}\n`);
const gravarCurl = ({ porta, token }) => gravarPrivado('curl-hook.cfg', [
  `url = "http://${HOST}:${porta}/antigravity"`,
  `header = "x-kit-token: ${token}"`,
  'header = "content-type: application/json"',
  'header = "Expect:"', // corpo acima de 1 MB não espera o 100-continue
  'data-binary = "@-"',
  'silent',
  'fail',
  'noproxy = "*"',
  '',
].join('\n'));
// O Windows recusa apagar enquanto um hook lê o arquivo; maxRetries só vale com recursive.
const apagarOn = () => fs.rmSync(path.join(INSTALADO(), 'servidor.on'), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });

async function portaLivre(porta) {
  const { createServer } = await import('node:net');
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(porta, HOST, () => s.close(() => ok(true)));
  });
}

async function acharPorta() {
  for (let p = PORTA_INICIAL; p < PORTA_INICIAL + 100; p++) if (await portaLivre(p)) return p;
  throw new Error(`nenhuma porta livre entre ${PORTA_INICIAL} e ${PORTA_INICIAL + 99}`);
}

// Para o servidor e espera a porta soltar. false: a porta está com outro programa.
// Pede de novo a cada volta: um hook pode ter reaberto o servidor no meio.
async function pararEEsperar(porta, limiteMs = 5000) {
  const fim = Date.now() + limiteMs;
  let nosso;
  do {
    nosso = await pararServidor();
    if (await portaLivre(porta)) {
      // Ele apaga o arquivo antes de soltar a porta: o que sobrou é de servidor que caiu.
      apagarOn();
      return true;
    }
    await pausa(100);
  } while (Date.now() < fim);
  return nosso;
}

function exigirVersaoClaude() {
  // Fora da pasta do projeto: o cmd procura o executável primeiro na pasta atual.
  const r = spawnSync('claude --version', { shell: true, cwd: CASA(), encoding: 'utf8', timeout: 15000, windowsHide: true });
  const achada = r.status === 0 && String(r.stdout).match(/(\d+)\.(\d+)\.(\d+)/);
  if (!achada) throw new Error(`não consegui conferir a versão do Claude Code (claude --version). O servidor exige ${VERSAO_CLAUDE} ou mais novo`);
  const minima = VERSAO_CLAUDE.split('.').map(Number);
  const i = minima.findIndex((n, k) => Number(achada[k + 1]) !== n);
  if (i >= 0 && Number(achada[i + 1]) < minima[i]) throw new Error(`Claude Code ${achada[0]} não serve: o servidor exige ${VERSAO_CLAUDE} ou mais novo. Atualize com: claude update`);
}

// Ausente libera tudo; lista vazia não libera nada.
function exigirUrlLiberada(porta) {
  const lista = lerSettings().valor.allowedHttpHookUrls;
  if (lista === undefined) return;
  const url = urlClaude(porta);
  const cobre = (p) => new RegExp(`^${String(p).split('*').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(url);
  if (!Array.isArray(lista) || !lista.some(cobre)) throw new Error(`allowedHttpHookUrls do settings.json não libera o servidor. Inclua "http://${HOST}:*/claude" (ou "${url}") e repita`);
}

function validarLigar(porta) {
  if (!fs.existsSync(registro()) || !fs.existsSync(path.join(INSTALADO(), 'nucleo', 'servidor-hooks.mjs'))) {
    throw new Error('o kit não está instalado, ou é de versão sem servidor. Rode: node cli.mjs instalar');
  }
  if (!temClaude()) return;
  exigirVersaoClaude();
  exigirUrlLiberada(porta);
}

// O settings.json vem primeiro: se o resto falhar, a trava já não depende do servidor.
async function voltarDireto({ suave = false } = {}) {
  trocarModo(null);
  const s = lerServidor();
  if (s) gravarServidor({ ...s, ativo: false });
  apagarOn();
  await pararServidor({ suave });
}

export async function ligarServidor() {
  const atual = lerServidor();
  let mexeu = Boolean(atual?.ativo);
  try {
    let porta = atual?.porta ?? await acharPorta();
    validarLigar(porta);
    mexeu = true;
    if (atual) {
      trocarModo(null); // enquanto não há servidor, vale o modo direto
      if (!(await pararEEsperar(porta))) {
        porta = await acharPorta();
        if (temClaude()) exigirUrlLiberada(porta);
      }
    }
    const novo = { ativo: true, porta, token: atual?.token || randomBytes(32).toString('hex') };
    gravarServidor(novo);
    gravarCurl(novo);
    // Sempre a cópia instalada: a do checkout é código editável do projeto.
    const { garantirServidor } = await import(pathToFileURL(path.join(INSTALADO(), 'nucleo', 'servidor-hooks.mjs')));
    if (!['vivo', 'voltou'].includes(await garantirServidor({ esperaMs: ESPERA_SERVIDOR }))) throw new Error(`o servidor de hooks não respondeu na porta ${porta}`);
    trocarModo(novo);
    return { porta };
  } catch (e) {
    if (!mexeu) throw e;
    await voltarDireto();
    throw new Error(`${e.message}. O servidor ficou desligado e os hooks estão no modo direto`);
  }
}

// Depois de instalar: o servidor no ar ainda tem o código antigo na memória.
export const religarServidor = async () => (lerServidor()?.ativo ? ligarServidor() : null);

// false: já estava desligado. O servidor segue atendendo as sessões abertas até ficar 30 min sem pedido.
export async function desligarServidor() {
  const ativo = Boolean(lerServidor()?.ativo) || httpSobrando();
  await voltarDireto({ suave: true });
  return ativo;
}

export async function pararParaRemover() {
  const s = lerServidor();
  await voltarDireto();
  if (s) await pararEEsperar(s.porta);
}

// httpNoSettings: o Claude aponta para o servidor, esteja ele ligado ou não.
export async function estadoServidor() {
  const s = lerServidor();
  const httpNoSettings = httpSobrando();
  if (!s) return { ativo: false, responde: false, httpNoSettings };
  let pid = 0;
  try {
    const r = await fetch(`http://${HOST}:${s.porta}/saude`, { headers: { 'x-kit-token': s.token }, signal: AbortSignal.timeout(1500) });
    if (r.ok) pid = (await r.json()).pid || 0;
  } catch { /* não responde */ }
  const on = lerJson(path.join(INSTALADO(), 'servidor.on')).valor;
  return { ativo: s.ativo, httpNoSettings, porta: s.porta, responde: Boolean(pid), pid: pid || on?.pid, desde: on && (!pid || on.pid === pid) ? on.desde : undefined };
}

// Aplica modelo, esforço e especialidades do .kit/config.json nas pastas do projeto.
export function sincronizar(raiz, { simular = false } = {}) {
  const cfg = lerConfig(raiz);
  if (!cfg.ativo) throw new Error('projeto sem .kit/config.json; rode /iniciar');
  const op = operador(simular);
  const iasProjeto = lerJson(path.join(cfg.raiz, '.kit', 'config.json')).valor?.ias || {};
  for (const ia of Object.keys(IAS)) {
    const pasta = path.join(cfg.raiz, PASTA_PROJETO[ia]);
    const arquivos = doProjeto(cfg, ia, iasProjeto);
    for (const [rel, texto] of Object.entries(arquivos)) op.escrever(path.join(cfg.raiz, rel), texto);
    const ag = path.join(pasta, 'agents');
    for (const f of fs.existsSync(ag) ? fs.readdirSync(ag) : []) {
      const abs = path.join(ag, f);
      if (f.endsWith('.md') && !arquivos[`${path.basename(pasta)}/agents/${f}`] && fs.readFileSync(abs, 'utf8').includes(`<!-- ${MARCA} -->`)) op.apagar(abs);
    }
  }
  sincronizarOpencode(cfg, iasProjeto.opencode || {}, op);
  return op.passos;
}

// Reinstalar o kit não mexe nos projetos, e o agente gravado no projeto vence o global: o texto antigo continuaria valendo.
export function avisoDesatualizados(cfg) {
  if (!cfg.ativo || !fs.existsSync(path.join(cfg.raiz, '.kit', 'config.json'))) return '';
  let n;
  try { n = sincronizar(cfg.raiz, { simular: true }).length; } catch { return ''; } // config ilegível: o doutor mostra
  return n ? `Agentes deste projeto são de outra versão do kit ou da config (${n}). Antes de delegar, rode: ${comandoCli()} sincronizar` : '';
}

// No OpenCode o modelo vai em agents.<id>.model do .opencode/opencode.json; o resto do arquivo é do usuário.
function sincronizarOpencode(cfg, ias, op) {
  const f = path.join(cfg.raiz, '.opencode', 'opencode.json');
  const lido = lerJson(f);
  if (lido.erro) throw new Error(`não dá para ajustar o modelo sem estragar o arquivo (tem comentário?): ${lido.erro}`);
  const novo = structuredClone(lido.valor || {});
  for (const [papel, nome] of Object.entries(PAPEL_AGENTE)) {
    if (papel === 'programar.forte') continue;
    if (ias[papel]) ((novo.agents ||= {})[nome] ||= {}).model = ias[papel];
    else if (novo.agents?.[nome]) {
      delete novo.agents[nome].model;
      if (!Object.keys(novo.agents[nome]).length) delete novo.agents[nome];
    }
  }
  if (novo.agents && !Object.keys(novo.agents).length) delete novo.agents;
  if (JSON.stringify(novo) === JSON.stringify(lido.valor || {})) return;
  op.faz(`modelos em ${f}`, () => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(novo, null, 2)}\n`); });
}
