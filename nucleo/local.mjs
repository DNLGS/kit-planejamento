// Executor local de subagentes via Ollama (/api/chat com tool calling), aplicando todas as travas do kit.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { especialidades, lerMd, PAPEL_AGENTE } from '../adaptadores/gerar.mjs';
import { ehAnsi, lerFaixa } from './ansi.mjs';
import { barras, lerTexto, relativo } from './caminhos.mjs';
import { INSTALADO, lerJson } from './config.mjs';
import { encerrar, preparar, vincular } from './despacho.mjs';
import { perfilDe } from './escopo.mjs';
import { antes, depoisDeEditar } from './eventos.mjs';
import { ehSegredo } from './seguranca.mjs';

const TEXTOS = path.join(import.meta.dirname, '..', 'textos');
const IGNORAR = new Set(['.git', 'node_modules', '.worktrees', 'dist', 'build', '.next', 'coverage']);
const MAX_SAIDA_TOOL = 12000;
const MAX_SAIDA_SHELL = 6000;
const MAX_RECUSAS = 3;
const BYTE_ANSI = new Map(Array.from({ length: 256 }, (_, i) => [new TextDecoder('windows-1252').decode(Uint8Array.of(i)), i]));

export function resolverAgenteLocal(nome) {
  const limpo = String(nome || '').trim().toLowerCase();
  if (!limpo) return '';
  if (PAPEL_AGENTE[limpo]) return PAPEL_AGENTE[limpo];
  return limpo;
}

export function papelDoAgenteLocal(agente) {
  const base = perfilDe(agente).base;
  return Object.keys(PAPEL_AGENTE).find((p) => PAPEL_AGENTE[p] === agente)
    || Object.keys(PAPEL_AGENTE).find((p) => PAPEL_AGENTE[p] === base)
    || base;
}

function promptSistema(cfg, agente, cli) {
  const base = perfilDe(agente).base;
  const { corpo } = lerMd(path.join(TEXTOS, 'agentes', `${base}.md`));
  const comum = /RETORNO/.test(corpo) ? '' : `\n${lerMd(path.join(TEXTOS, 'agentes', '_retorno.md')).corpo}`;
  const esp = cfg.ativo ? especialidades(cfg).find((e) => e.nome === agente) : null;
  const texto = `${corpo}${esp?.corpo ? `\n\n## ESPECIALIDADE\n${esp.corpo}` : ''}\n${comum}`
    .replaceAll('{{KIT}}', cli || 'kit')
    .trim();
  const guia = [
    '',
    '## EXECUÇÃO LOCAL (ferramentas)',
    '- Use APENAS as ferramentas disponíveis (ler_arquivo, buscar_texto, listar_arquivos, editar_arquivo, escrever_arquivo, executar_comando).',
    '- Nunca invente conteúdo de arquivo nem resultado de comando.',
    '- escrever_arquivo só cria. Arquivo que já existe, inclusive o que você acabou de criar → editar_arquivo.',
    `- Resposta que começa com [kit] é recusa: siga o motivo, não repita a chamada. Na ${MAX_RECUSAS}ª igual a execução é encerrada.`,
    '- Ao concluir, responda direto no formato RETORNO sem chamar mais ferramentas.',
  ].join('\n');
  return `${texto}\n${guia}`;
}

export function ferramentasDoPerfil(perfil) {
  const lista = [
    {
      type: 'function',
      function: {
        name: 'ler_arquivo',
        description: 'Lê um arquivo de texto com numeração de linhas. Em arquivos grandes, informe inicio e fim (até o limite da task).',
        parameters: {
          type: 'object',
          properties: {
            caminho: { type: 'string', description: 'Caminho relativo à pasta de trabalho ou absoluto dentro dela.' },
            inicio: { type: 'integer', description: 'Linha inicial (1-indexed, opcional).' },
            fim: { type: 'integer', description: 'Linha final inclusive (opcional).' },
          },
          required: ['caminho'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'buscar_texto',
        description: 'Busca uma string (ou regex simples) em um arquivo ou pasta permitida e retorna arquivo:linha: trecho.',
        parameters: {
          type: 'object',
          properties: {
            padrao: { type: 'string', description: 'Texto ou expressão regular a buscar.' },
            caminho: { type: 'string', description: 'Arquivo ou pasta onde buscar (padrão ".").' },
          },
          required: ['padrao'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'listar_arquivos',
        description: 'Lista arquivos e subpastas dentro de um diretório do projeto.',
        parameters: {
          type: 'object',
          properties: {
            caminho: { type: 'string', description: 'Pasta relativa à raiz (padrão ".").' },
          },
        },
      },
    },
  ];

  if (perfil.escreve) {
    lista.push(
      {
        type: 'function',
        function: {
          name: 'editar_arquivo',
          description: 'Substitui exatamente uma ocorrência única de "antigo" por "novo" em um arquivo existente.',
          parameters: {
            type: 'object',
            properties: {
              caminho: { type: 'string', description: 'Caminho do arquivo.' },
              antigo: { type: 'string', description: 'Trecho exato atual (deve aparecer uma única vez).' },
              novo: { type: 'string', description: 'Novo trecho que substituirá "antigo".' },
            },
            required: ['caminho', 'antigo', 'novo'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'escrever_arquivo',
          description: 'Cria um arquivo novo (ou preenche um vazio) com o conteúdo completo. Arquivo que já tem conteúdo: use editar_arquivo.',
          parameters: {
            type: 'object',
            properties: {
              caminho: { type: 'string', description: 'Caminho do novo arquivo.' },
              conteudo: { type: 'string', description: 'Conteúdo completo do arquivo.' },
            },
            required: ['caminho', 'conteudo'],
          },
        },
      },
    );
  }

  if (perfil.build || perfil.suite || perfil.shell.length > 0) {
    lista.push({
      type: 'function',
      function: {
        name: 'executar_comando',
        description: 'Executa um comando permitido pelo kit na pasta do projeto e retorna código de saída e saída.',
        parameters: {
          type: 'object',
          properties: {
            comando: { type: 'string', description: 'Comando exato a executar.' },
          },
          required: ['comando'],
        },
      },
    });
  }

  return lista;
}

function cortar(texto, max = MAX_SAIDA_TOOL) {
  const s = String(texto ?? '');
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n… (cortado em ${max} caracteres; leia faixa específica)`;
}

function limparPensamento(texto) {
  return String(texto || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();
}

// Alguns modelos (ex.: qwen2.5-coder no Ollama) devolvem a chamada de ferramenta como JSON no content em vez de tool_calls.
export function extrairToolCallsDoTexto(texto, nomesPermitidos) {
  const s = limparPensamento(texto);
  if (!s) return [];
  const blocos = [];
  for (const m of s.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi)) blocos.push(m[1].trim());
  if (!blocos.length) {
    const fenced = [...s.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)].map((m) => m[1].trim());
    if (fenced.length) blocos.push(...fenced);
    else if (/^\s*[\[{]/.test(s) && /[\]}]\s*$/.test(s)) blocos.push(s);
  }
  const saida = [];
  for (const b of blocos) {
    let parsed;
    try { parsed = JSON.parse(b); } catch { continue; }
    const lista = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of lista) {
      if (!item || typeof item !== 'object') continue;
      const fn = item.function && typeof item.function === 'object' ? item.function : item;
      const nome = String(fn.name || '').trim();
      if (!nome || (nomesPermitidos && !nomesPermitidos.has(nome))) continue;
      const args = fn.arguments ?? fn.parameters ?? {};
      saida.push({ function: { name: nome, arguments: args } });
    }
  }
  return saida;
}

function listarRecursivo(base, maxProf = 3, maxItens = 120) {
  const itens = [];
  const andar = (dir, prof) => {
    if (prof > maxProf || itens.length >= maxItens) return;
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (itens.length >= maxItens) return;
      if (IGNORAR.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (ehSegredo(abs)) continue;
      const rel = barras(path.relative(base, abs));
      itens.push(e.isDirectory() ? `${rel}/` : rel);
      if (e.isDirectory()) andar(abs, prof + 1);
    }
  };
  andar(base, 1);
  return itens;
}

function buscarEmCaminho(raiz, alvoAbs, padrao, max = 50) {
  let re;
  try { re = new RegExp(padrao, 'i'); } catch {
    const esc = String(padrao).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(esc, 'i');
  }
  const achados = [];
  const escanearArquivo = (abs) => {
    if (achados.length >= max || ehSegredo(abs)) return;
    let buf;
    try { buf = fs.readFileSync(abs); } catch { return; }
    if (buf.length > 512 * 1024 || buf.includes(0)) return;
    const rel = barras(relativo(raiz, abs) ?? abs);
    const linhas = lerTexto(abs).split(/\r?\n/);
    for (let i = 0; i < linhas.length; i++) {
      if (re.test(linhas[i])) {
        achados.push(`${rel}:${i + 1}: ${linhas[i].slice(0, 200)}`);
        if (achados.length >= max) return;
      }
    }
  };
  const andar = (dir) => {
    if (achados.length >= max) return;
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (achados.length >= max) return;
      if (IGNORAR.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) andar(abs);
      else if (e.isFile()) escanearArquivo(abs);
    }
  };
  const st = fs.statSync(alvoAbs);
  if (st.isFile()) escanearArquivo(alvoAbs);
  else if (st.isDirectory()) andar(alvoAbs);
  return achados;
}

// Mostra o ponto do arquivo mais parecido com o trecho pedido: o modelo local costuma errar só recuo ou uma linha.
function maisParecido(atual, antigo) {
  const linhas = atual.split('\n');
  const alvo = antigo.split('\n').map((l) => l.trim());
  let melhor = { pontos: 0, i: 0 };
  for (let i = 0; i < linhas.length; i++) {
    const pontos = alvo.reduce((s, l, j) => s + (l.length > 3 && linhas[i + j]?.trim() === l ? 1 : 0), 0);
    if (pontos > melhor.pontos) melhor = { pontos, i };
  }
  if (!melhor.pontos) return '';
  const fim = Math.min(linhas.length, melhor.i + Math.min(alvo.length, 40));
  return `\nTrecho mais parecido, linhas ${melhor.i + 1}-${fim} (copie daqui, com o recuo):\n${linhas.slice(melhor.i, fim).join('\n')}`;
}

function salvarMantendoCodificacao(abs, textoNovo) {
  if (fs.existsSync(abs) && ehAnsi(abs)) {
    const bytes = Buffer.from(Array.from(textoNovo, (c) => {
      if (!BYTE_ANSI.has(c)) throw new Error(`caractere "${c}" não existe em Windows-1252`);
      return BYTE_ANSI.get(c);
    }));
    fs.writeFileSync(abs, bytes);
    return;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, textoNovo, 'utf8');
}

// Mesma ferramenta, mesmo alvo e mesmo motivo = mesma recusa, ainda que o conteúdo a gravar mude.
function chaveDaChamada(nome, rawArgs, motivo) {
  let a = rawArgs;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
  return JSON.stringify([nome, a?.caminho ?? a?.comando ?? '', motivo]);
}

function executarFerramenta(ctx, nome, rawArgs) {
  let args = rawArgs;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return `ERRO: argumentos JSON inválidos para ${nome}`; }
  }
  args = args && typeof args === 'object' ? args : {};
  const { cfg, agente, agenteId, dir, cli, jaRegistrados } = ctx;
  const sub = Boolean(cfg.ativo);

  const checar = (extra) => antes({ cfg, ia: 'ollama', agenteId, agente, sub, dir, cli, jaRegistrados, ...extra });

  if (nome === 'ler_arquivo') {
    const caminho = String(args.caminho || '').trim();
    if (!caminho) return 'ERRO: informe "caminho"';
    const ini = Number.isInteger(Number(args.inicio)) && Number(args.inicio) > 0 ? Number(args.inicio) : undefined;
    const fim = Number.isInteger(Number(args.fim)) && Number(args.fim) > 0 ? Number(args.fim) : undefined;
    const faixa = ini || fim ? { ini: ini || 1, qtd: fim ? Math.max(1, fim - (ini || 1) + 1) : undefined } : undefined;
    const abs = path.resolve(dir, caminho);
    const bloqueio = checar({ acao: 'ler', caminho: abs, faixa });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return `ERRO: arquivo não encontrado: ${caminho}`;
    return cortar(lerFaixa(abs, ini || 1, fim || Infinity));
  }

  if (nome === 'buscar_texto') {
    const padrao = String(args.padrao || '').trim();
    const caminho = String(args.caminho || '.').trim();
    if (!padrao) return 'ERRO: informe "padrao"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = checar({ acao: 'buscar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs)) return `ERRO: caminho não encontrado: ${caminho}`;
    const r = buscarEmCaminho(dir, abs, padrao);
    return r.length ? cortar(r.join('\n')) : 'Nenhuma ocorrência encontrada.';
  }

  if (nome === 'listar_arquivos') {
    const caminho = String(args.caminho || '.').trim();
    const abs = path.resolve(dir, caminho);
    const bloqueio = checar({ acao: 'listar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return `ERRO: pasta não encontrada: ${caminho}`;
    const r = listarRecursivo(abs);
    return r.length ? r.join('\n') : '(pasta vazia)';
  }

  if (nome === 'editar_arquivo') {
    const caminho = String(args.caminho || '').trim();
    const antigo = String(args.antigo ?? '');
    const novo = String(args.novo ?? '');
    if (!caminho || !antigo) return 'ERRO: informe "caminho" e "antigo"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = checar({ acao: 'editar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return `ERRO: arquivo não encontrado: ${caminho}`;
    const atual = lerTexto(abs);
    const norm = (s) => s.replace(/\r\n/g, '\n');
    const cr = atual.includes('\r\n');
    const atualNorm = norm(atual);
    const antigoNorm = norm(antigo);
    const primeiro = atualNorm.indexOf(antigoNorm);
    if (primeiro < 0) return cortar(`ERRO: trecho "antigo" não encontrado em ${caminho}. ${maisParecido(atualNorm, antigoNorm) || 'Busque um termo dele com buscar_texto, leia só a faixa achada (inicio e fim) e copie o trecho exato.'}`);
    if (atualNorm.indexOf(antigoNorm, primeiro + 1) >= 0) return `ERRO: trecho "antigo" aparece mais de uma vez em ${caminho}. Inclua mais linhas de contexto.`;
    const atualizado = atualNorm.slice(0, primeiro) + norm(novo) + atualNorm.slice(primeiro + antigoNorm.length);
    const final = cr ? atualizado.replace(/\n/g, '\r\n') : atualizado;
    salvarMantendoCodificacao(abs, final);
    const aviso = depoisDeEditar(abs, agenteId);
    return `OK: ${caminho} atualizado.${aviso ? ` [kit] ${aviso}` : ''}`;
  }

  if (nome === 'escrever_arquivo') {
    const caminho = String(args.caminho || '').trim();
    const conteudo = String(args.conteudo ?? '');
    if (!caminho) return 'ERRO: informe "caminho"';
    const abs = path.resolve(dir, caminho);
    const bloqueio = checar({ acao: 'criar', caminho: abs });
    if (bloqueio) return `[kit] ${bloqueio}`;
    salvarMantendoCodificacao(abs, conteudo);
    const aviso = depoisDeEditar(abs, agenteId);
    return `OK: ${caminho} gravado.${aviso ? ` [kit] ${aviso}` : ''}`;
  }

  if (nome === 'executar_comando') {
    const comando = String(args.comando || '').trim();
    if (!comando) return 'ERRO: informe "comando"';
    const bloqueio = checar({ acao: 'shell', comando });
    if (bloqueio) return `[kit] ${bloqueio}`;
    const r = spawnSync(comando, { cwd: dir, shell: true, encoding: 'utf8', timeout: 120000, maxBuffer: 10e6, windowsHide: true });
    const saida = `${r.stdout || ''}${r.stderr ? `\n${r.stderr}` : ''}${r.error ? `\n${r.error.message}` : ''}`.trim();
    const trecho = saida.length > MAX_SAIDA_SHELL ? `… (primeiras linhas omitidas)\n${saida.slice(-MAX_SAIDA_SHELL)}` : saida;
    return `exit=${r.status ?? 1}\n${trecho || '(sem saída)'}`;
  }

  return `ERRO: ferramenta desconhecida: ${nome}`;
}

export async function listarModelosOllama(url = 'http://127.0.0.1:11434', { fetchFn = fetch, timeoutMs = 5000 } = {}) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const res = await fetchFn(`${base}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Ollama respondeu HTTP ${res.status}`);
  const dados = await res.json();
  return (dados.models || []).map((m) => ({
    nome: m.name,
    tamanhoGb: m.size ? +(m.size / 1e9).toFixed(2) : null,
    parametros: m.details?.parameter_size || '',
    quantizacao: m.details?.quantization_level || '',
  }));
}

export async function statusOllama(url = 'http://127.0.0.1:11434', { fetchFn = fetch, timeoutMs = 5000 } = {}) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  try {
    const modelos = await listarModelosOllama(base, { fetchFn, timeoutMs });
    let carregados = [];
    try {
      const ps = await fetchFn(`${base}/api/ps`, { signal: AbortSignal.timeout(timeoutMs) });
      if (ps.ok) {
        const d = await ps.json();
        carregados = (d.models || []).map((m) => ({
          nome: m.name,
          vramGb: m.size_vram ? +(m.size_vram / 1e9).toFixed(2) : 0,
          totalGb: m.size ? +(m.size / 1e9).toFixed(2) : 0,
        }));
      }
    } catch { /* opcional */ }
    return { online: true, url: base, modelos, carregados };
  } catch (e) {
    return { online: false, url: base, erro: e.message, modelos: [], carregados: [] };
  }
}

export const usaLocal = (cfg) => Boolean(cfg?.local?.ativo && cfg.local.papeis?.length);

const nestaMaquina = (url) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };

// Fica no ar depois que o kit termina, como o aplicativo do Ollama faria. Devolve função que diz o erro ao abrir, se houve.
function abrirOllama(url) {
  let erro = '';
  const p = spawn('ollama', ['serve'], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, OLLAMA_HOST: new URL(url).host } });
  p.on('error', (e) => { erro = e.code === 'ENOENT' ? 'comando "ollama" não encontrado no PATH' : e.message; });
  p.unref();
  return () => erro;
}

// Ollama parado com local.ativo mandaria tudo para a nuvem sem aviso: liga e espera responder. Não ligou → quem chamou não deve seguir.
export async function ligarOllama(cfg, { status = statusOllama, abrir = abrirOllama, esperaMs = 45000, intervaloMs = 1000 } = {}) {
  if (!usaLocal(cfg)) return { ok: true, texto: 'Agente local desativado: nada a ligar.' };
  const url = String(cfg.local.url || 'http://127.0.0.1:11434');
  const no = await status(url, { timeoutMs: 3000 });
  if (no.online) return { ok: true, texto: `Ollama no ar (${url}).` };
  const falhou = (motivo) => ({ ok: false, texto: `Ollama não responde em ${url} e local.ativo está ligado: ${motivo}. Inicie o Ollama e rode de novo, ou desligue local.ativo para usar só a nuvem.` });
  if (!nestaMaquina(url)) return falhou('o endereço é de outra máquina, o kit não liga');
  let erroAoAbrir;
  try { erroAoAbrir = abrir(url); } catch (e) { return falhou(e.message); }
  const fim = Date.now() + esperaMs;
  do {
    await new Promise((r) => { setTimeout(r, intervaloMs); });
    if ((await status(url, { timeoutMs: 3000 })).online) return { ok: true, ligou: true, texto: `Ollama estava parado: ligado pelo kit (${url}).` };
    const erro = erroAoAbrir?.();
    if (erro) return falhou(erro);
  } while (Date.now() < fim);
  return falhou(`"ollama serve" não respondeu em ${Math.round(esperaMs / 1000)} s`);
}

// O fetch do Node desiste após 300 s sem cabeçalho ou sem dados, e modelo em offload demora mais que isso: aqui só vale o signal (timeoutMs).
export function postarSemTeto(url, { method = 'POST', headers = {}, body = '', signal } = {}) {
  return new Promise((ok, falha) => {
    const req = (url.startsWith('https:') ? https : http).request(url, { method, headers: { ...headers, 'content-length': Buffer.byteLength(body) }, signal }, async (res) => {
      try {
        const partes = [];
        for await (const p of res) partes.push(p);
        const texto = Buffer.concat(partes).toString('utf8');
        ok({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => texto, json: async () => JSON.parse(texto) });
      } catch (e) { falha(e); }
    });
    req.on('error', falha);
    req.end(body);
  });
}

async function chamarOllama({ url, modelo, messages, tools, contexto, pensar, timeoutMs, fetchFn }) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const corpo = {
    model: modelo,
    messages,
    stream: false,
    options: { num_ctx: contexto, temperature: 0.1 },
  };
  if (tools?.length) corpo.tools = tools;
  if (typeof pensar === 'boolean') corpo.think = pensar;

  const res = await fetchFn(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    const err = new Error(`Ollama HTTP ${res.status}: ${txt.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function podeTrocarParaFallback(erro) {
  if (!erro) return false;
  if (erro.name === 'TimeoutError' || erro.name === 'AbortError') return true;
  if (erro.status === 404 || erro.status === 500 || erro.status === 503) return true;
  return /not found|out of memory|cuda|vulkan|vram|timeout|aborted/i.test(String(erro.message || ''));
}

export function montarPedidoLocal({ task = '', pasta = '', ler = '', instrucao = '' }) {
  const cab = [];
  if (task) cab.push(`TASK: ${task}`);
  if (pasta) cab.push(`PASTA: ${pasta}`);
  if (ler) cab.push(`LER: ${ler}`);
  return [...cab, String(instrucao || '').trim()].filter(Boolean).join('\n');
}

// Executa um subagente localmente via Ollama com todas as regras e estado do kit.
export async function executarLocal({
  cfg,
  agente,
  pedido,
  cli = 'kit',
  sessao = null,
  modelo = '',
  pensar = undefined,
  maxPassos = undefined,
  fetchFn = postarSemTeto,
  log = () => {},
}) {
  const localCfg = cfg.local || {};
  const nomeAgente = resolverAgenteLocal(agente);
  if (!nomeAgente) throw new Error('informe o agente (ex.: leitor, programador, testador, verificador, construtor, escriba)');

  const papel = papelDoAgenteLocal(nomeAgente);
  const url = localCfg.url || 'http://127.0.0.1:11434';
  const contexto = Number(localCfg.contexto) || 16384;
  const limitePassos = Number(maxPassos || localCfg.maxPassos) || 18;
  const timeoutMs = Number(localCfg.timeoutMs) || 180000;
  const pensarFlag = typeof pensar === 'boolean' ? pensar : Boolean(localCfg.pensar);

  let modeloAtivo = modelo
    || localCfg.modelosPorPapel?.[papel]
    || localCfg.modelosPorPapel?.[nomeAgente]
    || localCfg.modelo
    || 'qwen3:8b';
  const fallback = localCfg.fallback && localCfg.fallback !== modeloAtivo ? localCfg.fallback : '';

  const agenteId = `ollama-${randomBytes(4).toString('hex')}`;
  let promptUsuario = String(pedido || '').trim();
  let dirTrabalho = cfg.raiz;

  if (cfg.ativo) {
    const prep = preparar({ cfg, agente: nomeAgente, prompt: promptUsuario, ia: 'ollama', cli, sessao });
    if (prep.negar) throw new Error(`[kit] ${prep.negar}`);
    promptUsuario = prep.prompt;
    const v = vincular(cfg, agenteId, nomeAgente, promptUsuario);
    if (v?.worktree) dirTrabalho = v.worktree;
  }

  const perfil = perfilDe(nomeAgente);
  const tools = ferramentasDoPerfil(perfil);
  const nomesTools = new Set(tools.map((t) => t.function.name));
  const messages = [
    { role: 'system', content: promptSistema(cfg, nomeAgente, cli) },
    { role: 'user', content: promptUsuario },
  ];

  const inicio = Date.now();
  let passos = 0;
  let evalTokens = 0;
  let evalNs = 0;
  let respostaFinal = '';
  let usouFallback = false;
  const jaRegistrados = new Set();
  const recusas = new Map();

  const enviar = async (comTools) => {
    try {
      return await chamarOllama({
        url,
        modelo: modeloAtivo,
        messages,
        tools: comTools ? tools : undefined,
        contexto,
        pensar: pensarFlag,
        timeoutMs,
        fetchFn,
      });
    } catch (e) {
      if (!usouFallback && fallback && podeTrocarParaFallback(e)) {
        log(`[local] ${modeloAtivo} falhou (${e.message}); trocando para fallback ${fallback}...`);
        modeloAtivo = fallback;
        usouFallback = true;
        return chamarOllama({
          url,
          modelo: modeloAtivo,
          messages,
          tools: comTools ? tools : undefined,
          contexto,
          pensar: pensarFlag,
          timeoutMs,
          fetchFn,
        });
      }
      throw e;
    }
  };

  try {
    while (!respostaFinal && passos < limitePassos) {
      passos++;
      const res = await enviar(true);
      evalTokens += Number(res.eval_count || 0);
      evalNs += Number(res.eval_duration || 0);
      const msg = res.message || {};
      const textoLimpo = limparPensamento(msg.content);
      const nativas = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const chamadas = nativas.length ? nativas : extrairToolCallsDoTexto(textoLimpo, nomesTools);

      if (!chamadas.length) {
        respostaFinal = textoLimpo || 'FALTA: resposta vazia do modelo local';
        break;
      }

      messages.push({ role: 'assistant', content: msg.content || '', ...(nativas.length ? { tool_calls: nativas } : {}) });
      // Conta por passo: chamadas iguais no mesmo passo saíram antes de o modelo ver a recusa.
      const recusadas = new Map();
      for (const tc of chamadas) {
        const fn = tc.function || {};
        const nomeTool = String(fn.name || '');
        const saidaTool = executarFerramenta({ cfg, agente: nomeAgente, agenteId, dir: dirTrabalho, cli, jaRegistrados }, nomeTool, fn.arguments);
        if (saidaTool.startsWith('[kit] ')) recusadas.set(chaveDaChamada(nomeTool, fn.arguments, saidaTool), saidaTool.slice(6));
        else if (/^OK: /.test(saidaTool)) recusas.clear(); // gravou: está avançando
        messages.push(nativas.length
          ? { role: 'tool', tool_name: nomeTool, content: String(saidaTool) }
          : { role: 'user', content: `Resultado de ${nomeTool}:\n${saidaTool}\nContinue ou entregue o RETORNO final.` });
      }
      for (const [chave, motivo] of recusadas) {
        recusas.set(chave, (recusas.get(chave) || 0) + 1);
        if (recusas.get(chave) >= MAX_RECUSAS) {
          respostaFinal = `FALTA: o modelo local repetiu ${MAX_RECUSAS}x a mesma chamada recusada — ${motivo}\nTrabalho incompleto: confira o que já foi gravado antes de delegar de novo.`;
          break;
        }
      }
    }

    if (!respostaFinal) {
      messages.push({
        role: 'user',
        content: 'Limite de passos atingido. Encerre agora devolvendo o RETORNO objetivo com o que foi feito e o que ficou em FALTA (ou ESCALAR).',
      });
      const res = await enviar(false);
      evalTokens += Number(res.eval_count || 0);
      evalNs += Number(res.eval_duration || 0);
      respostaFinal = limparPensamento(res.message?.content) || 'FALTA: limite de passos atingido sem resposta final.';
    }
  } catch (e) {
    if (cfg.ativo) encerrar(cfg, agenteId, `FALTA: erro no modelo local (${modeloAtivo}) — ${e.message}`);
    throw e;
  }

  const encerrado = cfg.ativo ? encerrar(cfg, agenteId, respostaFinal) : null;
  const duracaoMs = Date.now() - inicio;
  const tokPorSeg = evalNs > 0 ? +(evalTokens / (evalNs / 1e9)).toFixed(1) : null;
  return {
    agente: nomeAgente,
    modelo: modeloAtivo,
    usouFallback,
    passos,
    duracaoMs,
    tokPorSeg,
    resposta: respostaFinal,
    encerrado,
  };
}

// Atualiza o modelo principal (ou fallback) no padrão global (~/.kit-agentes/padrao.json) ou no projeto (.kit/config.json).
export function definirModeloLocal({ raiz, projeto: noProjeto = false, modelo, fallback = '' }) {
  const destino = noProjeto ? path.join(raiz, '.kit', 'config.json') : path.join(INSTALADO(), 'padrao.json');
  const lido = lerJson(destino);
  if (lido.erro) throw new Error(lido.erro);
  const dados = lido.valor || {};
  dados.local = {
    ativo: true,
    url: 'http://127.0.0.1:11434',
    modelo: 'qwen3:8b',
    fallback: 'qwen2.5-coder:7b',
    papeis: ['ler', 'verificar', 'construir', 'anotar', 'testar', 'programar'],
    contexto: 16384,
    maxPassos: 18,
    timeoutMs: 180000,
    pensar: false,
    ...(dados.local || {}),
  };
  if (modelo) dados.local.modelo = modelo;
  if (fallback) dados.local.fallback = fallback;
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${JSON.stringify(dados, null, 2)}\n`);
  return { destino, local: dados.local };
}
