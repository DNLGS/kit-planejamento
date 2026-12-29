// Servidor local (127.0.0.1) para acompanhar em tempo real o que todos os modelos estão fazendo e executar ações administrativas seguras.
// Lê ~/.kit-agentes/atividade.jsonl, custo.jsonl, melhorias.jsonl e o .kit/estado.json dos projetos sem interferir nos agentes.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { lerPendentes, resolverPendentes } from './aprendizados.mjs';
import { arquivoAtividade, desmarcarPainel, lerAtividades, listarProjetos, marcarPainel } from './atividade.mjs';
import { lerConfig } from './config.mjs';
import { custos } from './custo.mjs';
import { emAndamento, lerEstado } from './estado.mjs';
import { statusOllama } from './local.mjs';
import { disjuntor, listarMelhorias, resolverMelhorias } from './melhorias.mjs';
import { estaPausado, lerPendencias, pausarRodar, removerPendencia } from './rodar.mjs';
import { listarTasks, prontas } from './tarefas.mjs';

function resumirProjeto(raiz) {
  const cfg = lerConfig(raiz);
  if (!cfg.ativo) return null;
  const estado = lerEstado(cfg.principal);
  const tasks = listarTasks(cfg);
  const abertas = tasks.filter((t) => !t.feita);
  const prox = prontas(cfg).slice(0, 6).map((t) => ({ id: t.id, titulo: t.titulo, risco: t.campos.RISCO || '' }));
  const agentesAtivos = Object.entries(estado.agentes || {})
    .filter(([, a]) => emAndamento(a))
    .map(([agenteId, a]) => ({
      agenteId,
      agente: a.agente,
      ia: a.ia,
      task: a.task || '',
      inicio: a.inicio,
      linhas: a.linhas || 0,
      worktree: a.worktree ? path.basename(a.worktree) : '',
      pid: a.dono?.pid || null,
    }));
  const parada = disjuntor(cfg, { estado });
  const pendencias = lerPendencias(cfg.principal);
  let aprendizadosPendentes = [];
  try {
    aprendizadosPendentes = lerPendentes(cfg).map((s, i) => ({ indice: i + 1, titulo: s.split('\n')[0].replace(/^##\s*/, '').trim() }));
  } catch { /* sem vault */ }
  return {
    nome: path.basename(cfg.principal),
    raiz: cfg.principal,
    localAtivo: Boolean(cfg.local?.ativo),
    localUrl: cfg.local?.url || 'http://127.0.0.1:11434',
    localModelo: cfg.local?.modelo || '',
    pausado: estaPausado(cfg.principal),
    tasks: { total: tasks.length, concluidas: tasks.length - abertas.length, abertas: abertas.length, proximas: prox },
    agentesAtivos,
    testes: estado.testes,
    build: estado.build,
    rodadas: estado.rodadas || {},
    reprocessos: estado.reprocessos || {},
    vereditos: estado.vereditos || {},
    disjuntor: parada?.motivos || [],
    pendencias: pendencias.length,
    pendenciasLista: pendencias,
    aprendizadosPendentes,
  };
}

let cacheOllama = { em: 0, url: '', valor: null };

async function consultarOllama(url, fn) {
  const agora = Date.now();
  if (cacheOllama.valor && cacheOllama.url === url && agora - cacheOllama.em < 3000) return cacheOllama.valor;
  let valor;
  try {
    valor = await fn(url, { timeoutMs: 1500 });
  } catch (e) {
    valor = { online: false, url, erro: e.message, modelos: [], carregados: [] };
  }
  cacheOllama = { em: agora, url, valor };
  return valor;
}

export async function coletarEstado({ raiz = process.cwd(), projeto = '', ollamaStatus = statusOllama } = {}) {
  const cfgAtual = lerConfig(raiz);
  const lista = listarProjetos(cfgAtual.ativo ? cfgAtual.principal : '');
  const projetos = [];
  const vistos = new Set();
  for (const item of lista) {
    const r = resumirProjeto(item.raiz);
    if (r && !vistos.has(r.raiz.toLowerCase())) {
      vistos.add(r.raiz.toLowerCase());
      projetos.push(r);
    }
  }
  const filtrados = projeto ? projetos.filter((p) => p.nome === projeto) : projetos;
  const urlOllama = (filtrados.find((p) => p.localUrl)?.localUrl) || cfgAtual.local?.url || 'http://127.0.0.1:11434';
  const ollama = await consultarOllama(urlOllama, ollamaStatus);
  const mel = listarMelhorias({ projeto: projeto || '' });
  const c = custos({ projeto: projeto || null });
  return {
    agora: Date.now(),
    projetoFiltro: projeto || '',
    projetos,
    agentesAtivos: filtrados.flatMap((p) => p.agentesAtivos.map((a) => ({ ...a, projeto: p.nome }))),
    ollama,
    melhorias: { abertas: mel.length, voltaram: mel.filter((m) => m.voltou).length, lista: mel.slice(0, 15).map((m) => ({ chave: m.chave, tipo: m.tipo, vezes: m.vezes, texto: m.texto, voltou: Boolean(m.voltou), normal: Boolean(m.normal) })) },
    custos: { total: c.total, agentes: c.agentes.slice(0, 12), locais: c.locais.slice(0, 12) },
  };
}

// Acompanha ~/.kit-agentes/atividade.jsonl por deslocamento em bytes (resiste a criação e rotação do arquivo).
function criarSeguidor(aoEvento) {
  let offset = 0;
  let sobra = '';
  const f = arquivoAtividade();
  try { offset = fs.existsSync(f) ? fs.statSync(f).size : 0; } catch { offset = 0; }

  const lerNovos = () => {
    try {
      if (!fs.existsSync(f)) { offset = 0; sobra = ''; return; }
      const st = fs.statSync(f);
      if (st.size < offset) { offset = 0; sobra = ''; }
      if (st.size === offset) return;
      const tam = st.size - offset;
      const fd = fs.openSync(f, 'r');
      let texto = '';
      try {
        const buf = Buffer.alloc(tam);
        fs.readSync(fd, buf, 0, tam, offset);
        offset = st.size;
        texto = sobra + buf.toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
      const linhas = texto.split('\n');
      sobra = linhas.pop();
      for (const l of linhas) {
        if (!l.trim()) continue;
        try { aoEvento(JSON.parse(l)); } catch { /* linha inválida */ }
      }
    } catch { /* arquivo em rotação ou ausente */ }
  };

  let watcher = null;
  const pasta = path.dirname(f);
  try {
    fs.mkdirSync(pasta, { recursive: true });
    watcher = fs.watch(pasta, (_, nome) => {
      if (!nome || nome === path.basename(f)) lerNovos();
    });
    watcher.on('error', () => {});
  } catch { /* fallback no timer */ }
  const timer = setInterval(lerNovos, 350);
  timer.unref?.();

  return () => {
    clearInterval(timer);
    try { watcher?.close(); } catch { /* já fechado */ }
  };
}

async function lerCorpoJson(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > maxBytes) throw Object.assign(new Error('corpo grande demais'), { status: 413 });
    chunks.push(c);
  }
  const txt = Buffer.concat(chunks).toString('utf8').trim();
  if (!txt) return {};
  try { return JSON.parse(txt); } catch { throw Object.assign(new Error('JSON inválido'), { status: 400 }); }
}

export function iniciarServidorPainel({ porta = 4789, host = '127.0.0.1', raiz = process.cwd(), ollamaStatus = statusOllama, registrarAtivo = true } = {}) {
  const clientes = new Set();
  const token = randomBytes(24).toString('hex');
  let portaEfetiva = porta;

  const projetoPermitido = (alvoRaiz) => {
    const norm = path.resolve(String(alvoRaiz || '')).toLowerCase();
    const cfgAtual = lerConfig(raiz);
    const conhecidos = listarProjetos(cfgAtual.ativo ? cfgAtual.principal : '');
    const achado = conhecidos.find((p) => path.resolve(p.raiz).toLowerCase() === norm);
    if (!achado) throw Object.assign(new Error('projeto não reconhecido pelo painel'), { status: 403 });
    const cfg = lerConfig(achado.raiz);
    if (!cfg.ativo) throw Object.assign(new Error('projeto sem kit ativo'), { status: 400 });
    return cfg;
  };

  const validarPost = (req) => {
    if (req.headers['x-kit-token'] !== token) throw Object.assign(new Error('token de sessão inválido'), { status: 403 });
    const origem = req.headers.origin;
    if (origem) {
      const permitidas = new Set([`http://127.0.0.1:${portaEfetiva}`, `http://localhost:${portaEfetiva}`, `http://${host}:${portaEfetiva}`]);
      if (!permitidas.has(origem)) throw Object.assign(new Error('origem não permitida'), { status: 403 });
    }
  };

  const enviar = (res, evento, dados) => {
    try { res.write(`event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`); } catch { clientes.delete(res); }
  };

  const pararSeguidor = criarSeguidor((item) => {
    for (const c of clientes) {
      if (c.projeto && item.projeto && item.projeto !== c.projeto) continue;
      enviar(c.res, 'atividade', item);
    }
  });

  const timerEstado = setInterval(async () => {
    if (!clientes.size) return;
    const porProjeto = new Map();
    for (const c of clientes) {
      const k = c.projeto || '';
      if (!porProjeto.has(k)) porProjeto.set(k, await coletarEstado({ raiz, projeto: k, ollamaStatus }));
      enviar(c.res, 'estado', porProjeto.get(k));
    }
  }, 2000);
  timerEstado.unref?.();

  const timerPing = setInterval(() => {
    for (const c of clientes) {
      try { c.res.write(': ping\n\n'); } catch { clientes.delete(c); }
    }
  }, 15_000);
  timerPing.unref?.();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${host}`);
      const projeto = url.searchParams.get('projeto') || '';

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(HTML_PAINEL.replace('__KIT_TOKEN__', token));
      }

      if (req.method === 'GET' && url.pathname === '/api/estado') {
        const limite = Math.min(1000, Math.max(10, Number(url.searchParams.get('limite')) || 250));
        const estado = await coletarEstado({ raiz, projeto, ollamaStatus });
        const atividades = lerAtividades({ limite, projeto });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ ...estado, atividades }));
      }

      if (req.method === 'GET' && url.pathname === '/api/eventos') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        });
        res.write(': conectado\n\n');
        const cliente = { res, projeto };
        clientes.add(cliente);
        req.on('close', () => clientes.delete(cliente));
        return;
      }

      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        validarPost(req);
        const body = await lerCorpoJson(req);
        let resultado = null;
        if (url.pathname === '/api/pendencias/resolver') {
          const cfg = projetoPermitido(body.raiz);
          const alvo = String(body.id || '').trim();
          if (alvo !== 'todas' && !/^T-\d+[a-z]?$/i.test(alvo)) throw Object.assign(new Error('id inválido'), { status: 400 });
          resultado = { removidas: removerPendencia(cfg.principal, alvo) };
        } else if (url.pathname === '/api/aprendizados/resolver') {
          const cfg = projetoPermitido(body.raiz);
          const indices = body.indices === 'todos' ? 'todos' : (Array.isArray(body.indices) ? body.indices.map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
          if (indices !== 'todos' && !indices.length) throw Object.assign(new Error('informe indices'), { status: 400 });
          resultado = { resolvidos: resolverPendentes(cfg, indices, { descartar: Boolean(body.descartar) }) };
        } else if (url.pathname === '/api/melhorias/resolver') {
          const chaves = body.chaves === 'todas' ? 'todas' : (Array.isArray(body.chaves) ? body.chaves.map(String).filter(Boolean) : []);
          if (chaves !== 'todas' && !chaves.length) throw Object.assign(new Error('informe chaves'), { status: 400 });
          resultado = { resolvidos: resolverMelhorias(chaves, { normal: Boolean(body.normal) }) };
        } else if (url.pathname === '/api/rodar/pausar') {
          const cfg = projetoPermitido(body.raiz);
          resultado = { pausado: pausarRodar(cfg.principal, body.pausar !== false) };
        } else {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ erro: 'não encontrado' }));
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, ...resultado }));
      }

      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ erro: 'não encontrado' }));
    } catch (e) {
      if (!res.headersSent) res.writeHead(e.status || 500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ erro: e.message }));
    }
  });

  const fechar = () => new Promise((ok) => {
    clearInterval(timerEstado);
    clearInterval(timerPing);
    pararSeguidor();
    for (const c of clientes) { try { c.res.end(); } catch { /* fechado */ } }
    clientes.clear();
    if (registrarAtivo) desmarcarPainel();
    server.close(() => ok());
  });

  return new Promise((ok, falha) => {
    server.once('error', falha);
    server.listen(porta, host, () => {
      server.off('error', falha);
      const addr = server.address();
      const portaReal = typeof addr === 'object' && addr ? addr.port : porta;
      portaEfetiva = portaReal;
      if (registrarAtivo) marcarPainel(portaReal);
      ok({ server, host, porta: portaReal, url: `http://${host}:${portaReal}`, token, fechar });
    });
  });
}

const HTML_PAINEL = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kit de Agentes — Painel ao vivo</title>
<style>
  :root {
    --bg: #0d1117; --bg2: #161b22; --bg3: #1f2630; --borda: #2d3542;
    --txt: #e6edf3; --txt2: #8b949e; --ok: #3fb950; --aviso: #d29922;
    --erro: #f85149; --azul: #58a6ff; --roxo: #bc8cff; --ciano: #39c5cf;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--txt); }
  code, pre, .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
  header { position: sticky; top: 0; z-index: 10; background: rgba(13,17,23,.94); backdrop-filter: blur(8px); border-bottom: 1px solid var(--borda); padding: 10px 16px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  .marca { display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 15px; }
  .ponto { width: 10px; height: 10px; border-radius: 50%; background: var(--aviso); box-shadow: 0 0 8px currentColor; }
  .ponto.ok { background: var(--ok); color: var(--ok); }
  .ponto.erro { background: var(--erro); color: var(--erro); }
  .controles { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  select, input, button { background: var(--bg2); color: var(--txt); border: 1px solid var(--borda); border-radius: 6px; padding: 6px 10px; font: inherit; font-size: 13px; }
  button { cursor: pointer; }
  button:hover { border-color: var(--azul); }
  button.ativo { background: #1f324d; border-color: var(--azul); color: #fff; }
  main { max-width: 1440px; margin: 0 auto; padding: 14px 16px 32px; display: grid; gap: 14px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
  .card { background: var(--bg2); border: 1px solid var(--borda); border-radius: 10px; padding: 12px 14px; }
  .kpi-titulo { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--txt2); }
  .kpi-valor { font-size: 22px; font-weight: 700; margin-top: 2px; }
  .kpi-sub { font-size: 12px; color: var(--txt2); margin-top: 2px; }
  .grade { display: grid; grid-template-columns: 1.5fr 1fr; gap: 14px; align-items: start; }
  @media (max-width: 980px) { .grade { grid-template-columns: 1fr; } }
  .secao-topo { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
  h2 { margin: 0; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: var(--bg3); border: 1px solid var(--borda); cursor: pointer; color: var(--txt2); }
  .chip.ativo { background: #1f324d; border-color: var(--azul); color: var(--txt); }
  .agentes { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
  .agente { background: var(--bg3); border: 1px solid var(--borda); border-radius: 8px; padding: 10px 12px; display: grid; gap: 6px; }
  .agente-topo { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: #263040; color: var(--txt); }
  .ia-ollama { background: #1e3a3f; color: var(--ciano); }
  .ia-claude { background: #3b2a1e; color: #f0a868; }
  .ia-antigravity { background: #2d2347; color: var(--roxo); }
  .ia-opencode { background: #1e3147; color: var(--azul); }
  .t-bloqueio, .t-erro, .t-vigia, .st-FALHOU { background: #3d1c1e; color: #ff8078; }
  .st-PASSOU, .t-edicao { background: #173624; color: var(--ok); }
  .t-passo, .t-etapa { background: #1d3540; color: var(--ciano); }
  .t-delegar, .t-inicio, .t-fim { background: #262c36; color: #c9d1d9; }
  .t-teste, .t-build { background: #362c14; color: #e3b341; }
  .barra { height: 6px; background: var(--bg); border-radius: 999px; overflow: hidden; }
  .barra > div { height: 100%; background: linear-gradient(90deg, var(--ciano), var(--azul)); transition: width .25s; }
  .feed { max-height: 560px; overflow-y: auto; display: grid; gap: 4px; font-size: 12.5px; }
  .ev { display: grid; grid-template-columns: 64px 72px 86px 1fr; gap: 8px; align-items: baseline; padding: 5px 8px; border-radius: 6px; background: rgba(255,255,255,.02); border-left: 2px solid transparent; }
  .ev.bloqueio, .ev.erro, .ev.vigia { border-left-color: var(--erro); background: rgba(248,81,73,.07); }
  .ev.edicao { border-left-color: var(--ok); }
  .ev.etapa, .ev.passo { border-left-color: var(--ciano); }
  .ev.teste, .ev.build { border-left-color: var(--aviso); }
  .hora { color: var(--txt2); font-size: 11px; }
  .det { word-break: break-word; }
  .meta { color: var(--txt2); font-size: 11px; }
  .stream-box { background: #090d12; border: 1px solid var(--borda); border-radius: 8px; padding: 10px 12px; max-height: 360px; overflow-y: auto; white-space: pre-wrap; word-break: break-word; font-size: 12.5px; line-height: 1.5; }
  .pensamento { color: var(--txt2); font-style: italic; }
  .vazio { color: var(--txt2); font-size: 13px; padding: 12px 4px; }
  .proj-item { padding: 8px 10px; border-radius: 8px; background: var(--bg3); border: 1px solid var(--borda); margin-bottom: 8px; display: grid; gap: 4px; }
  .alerta { color: #ff8078; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid var(--borda); }
  th { color: var(--txt2); font-weight: 500; }
</style>
</head>
<body>
<header>
  <div class="marca">
    <span id="ponto" class="ponto"></span>
    <span>Kit de Agentes · Ao Vivo</span>
    <span id="statusConexao" class="meta">conectando...</span>
  </div>
  <div class="controles">
    <select id="selProjeto"><option value="">Todos os projetos</option></select>
    <select id="selIa">
      <option value="">Todas as IAs</option>
      <option value="ollama">Ollama (local)</option>
      <option value="claude">Claude Code</option>
      <option value="antigravity">Antigravity</option>
      <option value="opencode">OpenCode</option>
    </select>
    <input id="busca" type="search" placeholder="Filtrar arquivo, task, agente...">
    <button id="btnPausar">Pausar scroll</button>
    <button id="btnLimpar">Limpar tela</button>
  </div>
</header>

<main>
  <section class="kpis" id="kpis"></section>

  <section class="card">
    <div class="secao-topo">
      <h2>Agentes em andamento agora</h2>
      <span id="resumoAtivos" class="meta"></span>
    </div>
    <div class="agentes" id="agentes"></div>
  </section>

  <section class="grade">
    <div class="card">
      <div class="secao-topo">
        <h2>Timeline de atividade (todos os modelos)</h2>
        <div class="chips" id="filtrosTipo">
          <span class="chip ativo" data-tipo="">Tudo</span>
          <span class="chip" data-tipo="acoes">Ações</span>
          <span class="chip" data-tipo="bloqueios">Bloqueios/Erros</span>
          <span class="chip" data-tipo="local">Local/Etapas</span>
          <span class="chip" data-tipo="validacao">Testes/Build</span>
        </div>
      </div>
      <div class="feed" id="feed"></div>
    </div>

    <div style="display:grid;gap:14px">
      <div class="card">
        <div class="secao-topo">
          <h2>Streaming do modelo local (Ollama)</h2>
          <div class="controles">
            <select id="selStream"></select>
            <button id="btnPensar" class="ativo" title="Mostrar/ocultar raciocínio">Pensamento</button>
          </div>
        </div>
        <div id="streamInfo" class="meta" style="margin-bottom:6px"></div>
        <div id="streamBox" class="stream-box mono"><span class="vazio">Aguardando saída do modelo local... (streaming liga sozinho enquanto este painel estiver aberto)</span></div>
      </div>

      <div class="card">
        <div class="secao-topo"><h2>Projetos monitorados</h2></div>
        <div id="projetos"></div>
      </div>

      <div class="card">
        <div class="secao-topo"><h2>Resumo de execuções</h2></div>
        <div id="custos"></div>
      </div>
    </div>
  </section>
</main>

<script>
const $ = (id) => document.getElementById(id);
const st = {
  estado: null,
  eventos: [],
  streams: new Map(), // agenteId -> { info, partes: [{ canal, trecho }] }
  ultimoLocal: new Map(), // agenteId -> { modelo, passo, limitePassos, promptTokens, contexto, tokPorSeg, modo, ultimaAcao }
  pausado: false,
  mostrarPensar: true,
  tipoFiltro: '',
  streamSelecionado: '',
  sse: null,
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hora = (ts) => new Date(ts || Date.now()).toLocaleTimeString('pt-BR', { hour12: false });
const duracao = (ms) => {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's';
};

function absorverEvento(ev) {
  if (!ev || !ev.tipo) return;
  if (ev.tipo === 'stream' && ev.agenteId) {
    let s = st.streams.get(ev.agenteId);
    if (!s) {
      s = { agenteId: ev.agenteId, agente: ev.agente || 'local', task: ev.task || '', projeto: ev.projeto || '', modelo: ev.extra?.modelo || '', partes: [], total: 0 };
      st.streams.set(ev.agenteId, s);
      if (st.streams.size > 12) st.streams.delete(st.streams.keys().next().value);
      st.streamSelecionado = ev.agenteId;
    }
    if (ev.extra?.modelo) s.modelo = ev.extra.modelo;
    const canal = ev.extra?.canal || 'texto';
    const trecho = ev.extra?.trecho || '';
    if (trecho) {
      const ult = s.partes[s.partes.length - 1];
      if (ult && ult.canal === canal) ult.trecho += trecho;
      else s.partes.push({ canal, trecho });
      s.total += trecho.length;
      while (s.total > 40000 && s.partes.length > 1) s.total -= s.partes.shift().trecho.length;
    }
    return;
  }
  if (ev.agenteId) {
    const info = st.ultimoLocal.get(ev.agenteId) || {};
    if (ev.extra?.modelo) info.modelo = ev.extra.modelo;
    if (ev.extra?.passo) info.passo = ev.extra.passo;
    if (ev.extra?.limitePassos) info.limitePassos = ev.extra.limitePassos;
    if (ev.extra?.promptTokens) info.promptTokens = ev.extra.promptTokens;
    if (ev.extra?.contexto) info.contexto = ev.extra.contexto;
    if (ev.extra?.tokPorSeg) info.tokPorSeg = ev.extra.tokPorSeg;
    if (ev.extra?.modo) info.modo = ev.extra.modo;
    if (ev.detalhe) info.ultimaAcao = ev.detalhe;
    st.ultimoLocal.set(ev.agenteId, info);
  }
  st.eventos.push(ev);
  if (st.eventos.length > 600) st.eventos.splice(0, st.eventos.length - 600);
}

function passaFiltro(ev) {
  const ia = $('selIa').value;
  if (ia && ev.ia !== ia) return false;
  const f = st.tipoFiltro;
  if (f === 'acoes' && !['acao', 'edicao', 'delegar', 'inicio', 'fim'].includes(ev.tipo)) return false;
  if (f === 'bloqueios' && !['bloqueio', 'erro', 'vigia'].includes(ev.tipo)) return false;
  if (f === 'local' && !(ev.ia === 'ollama' || ['passo', 'etapa'].includes(ev.tipo))) return false;
  if (f === 'validacao' && !['teste', 'build'].includes(ev.tipo)) return false;
  const q = $('busca').value.trim().toLowerCase();
  if (q) {
    const texto = [ev.projeto, ev.ia, ev.agente, ev.task, ev.tipo, ev.detalhe, ev.extra?.alvo, ev.extra?.modelo].join(' ').toLowerCase();
    if (!texto.includes(q)) return false;
  }
  return true;
}

function renderKpis() {
  const e = st.estado;
  if (!e) return;
  const projSel = $('selProjeto').value;
  const projs = projSel ? e.projetos.filter((p) => p.nome === projSel) : e.projetos;
  const totalTasks = projs.reduce((s, p) => s + p.tasks.total, 0);
  const feitas = projs.reduce((s, p) => s + p.tasks.concluidas, 0);
  const ol = e.ollama || {};
  const vram = (ol.carregados || []).reduce((s, m) => s + (m.vramGb || 0), 0);
  const carregadosTxt = (ol.carregados || []).map((m) => m.nome + (m.vramGb ? ' (' + m.vramGb + ' GB)' : '')).join(', ') || (ol.online ? 'nenhum carregado' : ol.erro || 'offline');
  const alertas = projs.reduce((s, p) => s + p.disjuntor.length, 0);

  $('kpis').innerHTML = [
    { t: 'Agentes ativos', v: e.agentesAtivos.length, s: e.agentesAtivos.length ? e.agentesAtivos.map((a) => a.agente + ' (' + a.ia + ')').slice(0, 2).join(' · ') : 'nenhum no momento' },
    { t: 'Tasks', v: feitas + '/' + totalTasks, s: projs.length + ' projeto(s) monitorado(s)' },
    { t: 'Ollama local', v: ol.online ? 'Online' : 'Offline', s: carregadosTxt + (vram ? ' · ' + vram.toFixed(1) + ' GB VRAM' : '') },
    { t: 'Atritos / Disjuntor', v: alertas ? 'ATIVO (' + alertas + ')' : (e.melhorias?.abertas || 0) + ' abertos', s: e.melhorias?.voltaram ? e.melhorias.voltaram + ' voltaram' : 'operação normal' },
  ].map((k) => '<div class="card"><div class="kpi-titulo">' + esc(k.t) + '</div><div class="kpi-valor">' + esc(k.v) + '</div><div class="kpi-sub">' + esc(k.s) + '</div></div>').join('');
}

function renderAgentes() {
  const lista = st.estado?.agentesAtivos || [];
  $('resumoAtivos').textContent = lista.length ? lista.length + ' em execução' : 'ocioso';
  if (!lista.length) {
    $('agentes').innerHTML = '<div class="vazio">Nenhum subagente em andamento agora. Assim que qualquer modelo (Claude, Antigravity, OpenCode ou Ollama) iniciar uma task, ele aparece aqui.</div>';
    return;
  }
  $('agentes').innerHTML = lista.map((a) => {
    const info = st.ultimoLocal.get(a.agenteId) || {};
    const pct = info.contexto && info.promptTokens ? Math.min(100, Math.round((info.promptTokens / info.contexto) * 100)) : 0;
    const barra = pct ? '<div class="barra"><div style="width:' + pct + '%"></div></div><div class="meta">Contexto: ' + info.promptTokens + '/' + info.contexto + ' (' + pct + '%)' + (info.tokPorSeg ? ' · ' + info.tokPorSeg + ' tok/s' : '') + (info.passo ? ' · passo ' + info.passo + '/' + (info.limitePassos || '?') : '') + '</div>' : '';
    return '<div class="agente">'
      + '<div class="agente-topo"><strong>' + esc(a.agente) + (a.task ? ' · ' + esc(a.task) : '') + '</strong><span class="badge ia-' + esc(a.ia) + '">' + esc(a.ia) + '</span></div>'
      + '<div class="meta">' + esc(a.projeto) + (a.worktree ? ' · worktree ' + esc(a.worktree) : '') + ' · ' + duracao(Date.now() - a.inicio) + (info.modelo ? ' · ' + esc(info.modelo) : '') + (info.modo ? ' · modo ' + esc(info.modo) : '') + '</div>'
      + barra
      + (info.ultimaAcao ? '<div class="mono" style="font-size:11.5px;color:#c9d1d9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(info.ultimaAcao) + '</div>' : '')
      + '</div>';
  }).join('');
}

function renderFeed() {
  const lista = st.eventos.filter(passaFiltro).slice(-250);
  if (!lista.length) {
    $('feed').innerHTML = '<div class="vazio">Sem eventos para o filtro atual.</div>';
    return;
  }
  const el = $('feed');
  const pertoFim = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  el.innerHTML = lista.map((ev) => {
    const iaBadge = ev.ia ? '<span class="badge ia-' + esc(ev.ia) + '">' + esc(ev.ia) + '</span>' : '<span class="badge">kit</span>';
    const tipoBadge = '<span class="badge t-' + esc(ev.tipo) + '">' + esc(ev.tipo) + '</span>';
    const cab = [ev.projeto, ev.agente, ev.task].filter(Boolean).join(' · ');
    const extra = ev.extra?.ms ? ' · ' + duracao(ev.extra.ms) : '';
    return '<div class="ev ' + esc(ev.tipo) + '">'
      + '<span class="hora mono">' + hora(ev.ts) + '</span>'
      + '<span>' + iaBadge + '</span>'
      + '<span>' + tipoBadge + '</span>'
      + '<div class="det"><div class="meta">' + esc(cab) + esc(extra) + '</div><div class="mono">' + esc(ev.detalhe || ev.extra?.alvo || '') + '</div></div>'
      + '</div>';
  }).join('');
  if (!st.pausado && pertoFim) el.scrollTop = el.scrollHeight;
}

function renderStream() {
  const sel = $('selStream');
  const ids = [...st.streams.keys()].reverse();
  const atual = st.streamSelecionado && st.streams.has(st.streamSelecionado) ? st.streamSelecionado : (ids[0] || '');
  st.streamSelecionado = atual;
  sel.innerHTML = ids.length
    ? ids.map((id) => {
      const s = st.streams.get(id);
      return '<option value="' + esc(id) + '"' + (id === atual ? ' selected' : '') + '>' + esc(s.agente + (s.task ? ' ' + s.task : '') + (s.modelo ? ' · ' + s.modelo : '')) + '</option>';
    }).join('')
    : '<option value="">(nenhum stream ainda)</option>';
  const s = atual ? st.streams.get(atual) : null;
  if (!s) {
    $('streamInfo').textContent = '';
    return;
  }
  $('streamInfo').textContent = [s.projeto, s.agente, s.task, s.modelo].filter(Boolean).join(' · ');
  const box = $('streamBox');
  const pertoFim = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  box.innerHTML = s.partes.map((p) => {
    if (p.canal === 'pensamento' && !st.mostrarPensar) return '';
    return p.canal === 'pensamento' ? '<span class="pensamento">' + esc(p.trecho) + '</span>' : '<span>' + esc(p.trecho) + '</span>';
  }).join('') || '<span class="vazio">(só pensamento oculto)</span>';
  if (!st.pausado && pertoFim) box.scrollTop = box.scrollHeight;
}

const KIT_TOKEN = '__KIT_TOKEN__';
async function acaoPainel(caminho, payload) {
  const r = await fetch(caminho, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-kit-token': KIT_TOKEN },
    body: JSON.stringify(payload),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { alert(d.erro || 'Erro ao executar ação'); return; }
  await carregar();
}

function renderProjetos() {
  const lista = st.estado?.projetos || [];
  const sel = $('selProjeto');
  const valorAtual = sel.value;
  sel.innerHTML = '<option value="">Todos os projetos</option>' + lista.map((p) => '<option value="' + esc(p.nome) + '">' + esc(p.nome) + '</option>').join('');
  sel.value = valorAtual;

  if (!lista.length) {
    $('projetos').innerHTML = '<div class="vazio">Nenhum projeto com kit registrado ainda.</div>';
    return;
  }
  $('projetos').innerHTML = lista.map((p) => {
    const t = p.testes ? '<span class="badge st-' + esc(p.testes.status) + '">suíte: ' + esc(p.testes.status) + '</span>' : '';
    const b = p.build ? '<span class="badge st-' + esc(p.build.status) + '">build: ' + esc(p.build.status) + '</span>' : '';
    const d = p.disjuntor.length ? '<div class="alerta">Disjuntor: ' + esc(p.disjuntor.join('; ')) + '</div>' : '';
    const prox = p.tasks.proximas.length ? '<div class="meta">Próximas: ' + esc(p.tasks.proximas.map((x) => x.id).join(', ')) + '</div>' : '';
    const btnPausa = '<button class="chip" data-acao="pausar" data-raiz="' + esc(p.raiz) + '" data-pausar="' + (p.pausado ? '0' : '1') + '">' + (p.pausado ? 'Retomar fila' : 'Pausar fila') + '</button>';
    const pends = (p.pendenciasLista || []).map((x) => '<div class="meta" style="display:flex;justify-content:space-between;gap:6px;align-items:center"><span>Pendência ' + esc(x.id) + ': ' + esc(x.motivo) + '</span><button class="chip" data-acao="pendencia" data-raiz="' + esc(p.raiz) + '" data-id="' + esc(x.id) + '">Resolver</button></div>').join('');
    const aprs = (p.aprendizadosPendentes || []).map((x) => '<div class="meta" style="display:flex;justify-content:space-between;gap:6px;align-items:center"><span>Aprendizado #' + x.indice + ': ' + esc(x.titulo) + '</span><span><button class="chip" data-acao="apr" data-raiz="' + esc(p.raiz) + '" data-idx="' + x.indice + '" data-desc="0">Aprovar</button> <button class="chip" data-acao="apr" data-raiz="' + esc(p.raiz) + '" data-idx="' + x.indice + '" data-desc="1">Descartar</button></span></div>').join('');
    return '<div class="proj-item">'
      + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><strong>' + esc(p.nome) + '</strong><span>' + btnPausa + ' <span class="meta">' + p.tasks.concluidas + '/' + p.tasks.total + ' tasks</span></span></div>'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap">' + t + b + (p.localAtivo ? '<span class="badge ia-ollama">local: ' + esc(p.localModelo) + '</span>' : '') + (p.pausado ? '<span class="badge t-teste">pausado</span>' : '') + (p.pendencias ? '<span class="badge t-teste">' + p.pendencias + ' pendência(s)</span>' : '') + '</div>'
      + prox + pends + aprs + d + '</div>';
  }).join('');
}

function renderCustos() {
  const ag = st.estado?.custos?.agentes || [];
  const mel = st.estado?.melhorias?.lista || [];
  const tabCustos = !ag.length ? '<div class="vazio">Sem execuções encerradas ainda.</div>'
    : '<table><thead><tr><th>Agente</th><th>IA</th><th>Vezes</th><th>Tempo</th><th>Tokens</th><th>USD</th><th>Repr.</th></tr></thead><tbody>'
    + ag.map((a) => '<tr><td>' + esc(a.agente) + '</td><td><span class="badge ia-' + esc(a.ia) + '">' + esc(a.ia) + '</span></td><td>' + a.vezes + '</td><td>' + duracao(a.ms) + '</td><td>' + ((a.tokensEntrada || 0) + (a.tokensSaida || 0) ? (((a.tokensEntrada || 0) + (a.tokensSaida || 0)) / 1000).toFixed(1) + 'k' : '-') + '</td><td>' + (a.custoUsd > 0 ? '$' + a.custoUsd.toFixed(4) : '-') + '</td><td>' + a.reprovacoes + '</td></tr>').join('')
    + '</tbody></table>';
  const blocoMel = mel.length ? '<div style="margin-top:10px;border-top:1px solid var(--borda);padding-top:8px"><div class="meta" style="margin-bottom:6px">Melhorias / bloqueios abertos (' + mel.length + ')</div>'
    + mel.slice(0, 6).map((m) => '<div class="meta" style="display:flex;justify-content:space-between;gap:6px;margin-bottom:4px"><span>[' + esc(m.chave) + '] ' + esc(m.tipo) + ' · ' + esc(m.texto.slice(0, 70)) + '</span><span><button class="chip" data-acao="mel" data-chave="' + esc(m.chave) + '" data-normal="1">Normal</button> <button class="chip" data-acao="mel" data-chave="' + esc(m.chave) + '" data-normal="0">Resolver</button></span></div>').join('')
    + '</div>' : '';
  $('custos').innerHTML = tabCustos + blocoMel;
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-acao]');
  if (!b) return;
  const acao = b.dataset.acao;
  if (acao === 'pausar') acaoPainel('/api/rodar/pausar', { raiz: b.dataset.raiz, pausar: b.dataset.pausar === '1' });
  else if (acao === 'pendencia') acaoPainel('/api/pendencias/resolver', { raiz: b.dataset.raiz, id: b.dataset.id });
  else if (acao === 'apr') acaoPainel('/api/aprendizados/resolver', { raiz: b.dataset.raiz, indices: [Number(b.dataset.idx)], descartar: b.dataset.desc === '1' });
  else if (acao === 'mel') acaoPainel('/api/melhorias/resolver', { chaves: [b.dataset.chave], normal: b.dataset.normal === '1' });
});

function renderTudo() { renderKpis(); renderAgentes(); renderFeed(); renderStream(); renderProjetos(); renderCustos(); }

async function carregar() {
  const proj = $('selProjeto').value;
  const r = await fetch('/api/estado?projeto=' + encodeURIComponent(proj));
  const dados = await r.json();
  st.estado = dados;
  st.eventos = [];
  st.streams.clear();
  for (const ev of (dados.atividades || [])) absorverEvento(ev);
  renderTudo();
  conectarSse();
}

function conectarSse() {
  if (st.sse) st.sse.close();
  const proj = $('selProjeto').value;
  const es = new EventSource('/api/eventos?projeto=' + encodeURIComponent(proj));
  st.sse = es;
  es.onopen = () => { $('ponto').className = 'ponto ok'; $('statusConexao').textContent = 'ao vivo'; };
  es.onerror = () => { $('ponto').className = 'ponto erro'; $('statusConexao').textContent = 'reconectando...'; };
  es.addEventListener('estado', (m) => {
    st.estado = JSON.parse(m.data);
    renderKpis(); renderAgentes(); renderProjetos(); renderCustos();
  });
  es.addEventListener('atividade', (m) => {
    const ev = JSON.parse(m.data);
    absorverEvento(ev);
    if (ev.tipo === 'stream') renderStream();
    else { renderFeed(); renderAgentes(); }
  });
}

$('selProjeto').onchange = carregar;
$('selIa').onchange = renderFeed;
$('busca').oninput = renderFeed;
$('selStream').onchange = (e) => { st.streamSelecionado = e.target.value; renderStream(); };
$('btnPausar').onclick = (e) => { st.pausado = !st.pausado; e.target.classList.toggle('ativo', st.pausado); e.target.textContent = st.pausado ? 'Retomar scroll' : 'Pausar scroll'; };
$('btnPensar').onclick = (e) => { st.mostrarPensar = !st.mostrarPensar; e.target.classList.toggle('ativo', st.mostrarPensar); renderStream(); };
$('btnLimpar').onclick = () => { st.eventos = []; st.streams.clear(); renderFeed(); renderStream(); };
$('filtrosTipo').onclick = (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  st.tipoFiltro = chip.dataset.tipo || '';
  for (const c of $('filtrosTipo').querySelectorAll('.chip')) c.classList.toggle('ativo', c === chip);
  renderFeed();
};
setInterval(() => { if (st.estado?.agentesAtivos?.length) renderAgentes(); }, 1000);
carregar();
</script>
</body>
</html>`;
