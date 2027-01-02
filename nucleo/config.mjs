// Configuração por projeto (.kit/config.json) sobre o padrão da máquina (~/.kit-agentes/padrao.json).
// Projeto do kit antigo (.claude/sdd.json) continua valendo até ser migrado.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CASA = () => process.env.KIT_CASA || os.homedir();
export const INSTALADO = () => path.join(CASA(), '.kit-agentes');

export const PAPEIS_SEM_LLM = ['verificar', 'construir'];
export const PAPEIS = ['orquestrar', 'planejar', 'ler', 'testar', 'programar', 'programar.forte', 'revisar', 'revisar.leve', 'anotar'];

export const PADRAO = {
  docsDir: 'docs',
  comandos: { test: '', testReport: '', lint: '', build: '', format: '', coverage: '', run: '' },
  // Opções de build automático (ex.: Delphi MSBuild: { config: "Release", platform: "Win32" }).
  build: { config: '', platform: '' },
  // Comandos extras liberados para subagentes (lista ou mapa por agente, ex.: { "programador-emissor": ["..."] }).
  comandosExtras: [],
  // Caminhos ou curingas somente leitura extras para subagentes de task (ex.: ["dist/emissor/*.xml"]).
  leituraLivre: [],
  // Caminhos ou curingas pré-existentes ignorados no checar-diff (útil em cópias SVN com várias frentes abertas).
  ignorarNoDiff: [],
  coberturaMinima: 60,
  ias: { opencode: {}, claude: {}, antigravity: {} },
  // Agentes locais via Ollama (útil para economizar cota de nuvem em tarefas básicas e programação rotineira).
  local: {
    ativo: false,
    // provedor: 'ollama' (nativo /api/chat) | 'openai' (OpenAI-compatible /v1/chat/completions: llama.cpp, LM Studio, vLLM)
    provedor: 'ollama',
    url: 'http://127.0.0.1:11434',
    // Nome de variável de ambiente com a chave Bearer (opcional, só para provedor openai; nunca grave segredo aqui).
    apiKeyEnv: '',
    // Provedores extras nomeados por papel (ex.: { deepseek: { provedor: 'openai', url: 'https://api.deepseek.com', apiKeyEnv: 'DEEPSEEK_API_KEY', porPartes: false } }).
    provedores: {},
    // Medido em 5 tasks de programação, 2 voltas, placa de 8 GB: qwen3.5:9b 7 de 10 e ornith-1.5:9b 6 de 10, cada um acertando tasks que o outro errou.
    modelo: 'qwen3.5:9b',
    fallback: 'ornith-1.5:9b',
    papeis: ['ler', 'anotar', 'testar', 'programar'],
    modelosPorPapel: {},
    contexto: 16384,
    maxPassos: 18,
    // Por chamada. Pensando, uma resposta passa de 3 minutos a 35 tokens por segundo.
    timeoutMs: 600000,
    // true, false ou a lista de papéis que pensam antes de agir (ex.: ['programar']). Escrita por partes e respostas em JSON nunca pensam.
    pensar: ['programar'],
    // Tempo que o Ollama segura o modelo na memória depois da última resposta. Curto demais recarrega a cada delegação (minutos num modelo grande).
    manterCarregado: '30m',
    // Arquivo novo em JS ou TS: o kit pede uma função por vez e confere cada uma (precisa de TypeScript no projeto).
    porPartes: true,
    // Compila e reprova no teste do PRONTO: devolve a falha ao modelo, uma função por vez, e só fica com o que falha menos.
    corrigirPeloTeste: true,
    // Se ainda reprova no teste do PRONTO, restaura os arquivos e tenta limpo uma vez no modelo fallback, ficando com a versão que falha menos.
    fallbackAoFalhar: true,
    // Quantas tentativas limpas o modelo principal faz quando a task tem teste no PRONTO e reprova (1 = só a primeira; >1 = Best-of-N).
    tentativas: 1,
    // Leitor: o kit monta a lista de lugares do projeto e o modelo só escolhe e responde. false = o modelo busca sozinho.
    leitorPorMapa: true,
    // Errou por falta de informação: o kit consulta fontes fixas (MDN, Node, npm, Stack Overflow), guarda no Obsidian e reaproveita. Só a pergunta sai, sem nada do projeto.
    // Desligada: medida com o qwen3.5:9b em 3 tasks de API pouco comum, 3 voltas, 0 de 9 com ela e 0 de 9 sem, e 71% mais tempo.
    pesquisarNaInternet: false,
    // Opções extras de amostragem do Ollama (ex.: { temperature: 0.6, top_p: 0.95, top_k: 20 }). Sobrescrevem o padrão de código/pensamento.
    opcoes: {},
    // Injeta cartão compacto da linguagem/runtime (globais, stdlib real e pacotes do manifesto) no programador e testador locais.
    guiaLinguagem: true,
  },
  // minutosPorSessao: cada sessão do rodar e da autocorreção é encerrada ao passar disso (0 = sem limite).
  // alertaContexto: avisa o orquestrador para abrir conversa nova ou usar /compact entre tasks quando a sessão passa desse total de tokens (0 = desligado).
  // pacoteNuvem: teto maior na nuvem para pré-injetar código real de LER/ARQ e cortar round-trips de leitura.
  limites: { linhasPorLeitura: 800, linhasPorTask: 3000, linhasLeitor: 6000, pacote: 8000, pacoteNuvem: 32000, maxLinhasPreInjecao: 200, maxAcoesRevisor: 0, kbLeituraOrquestrador: 60, rodadas: 3, maxDelegacoesPorTask: 6, maxTestadorPorTask: 2, maxRevisorPorTask: 3, paralelo: 4, fila: 10, minutosPorSessao: 180, minutosTotaisRodar: 0, custoMaximoRodar: 0, alertaContexto: 100000, intervaloAlertaContexto: 50000 },
  // Pipeline adaptativo por risco: 'padrao' (TDD integrado + checar-diff em RISCO baixo) | 'rapido' | 'rigoroso' (fluxo completo em todas as tasks).
  execucao: {
    perfil: 'padrao',
    tddIntegradoBaixoRisco: true,
    tddIntegradoAltoRisco: false,
    revisaoBaixoRisco: 'lote',
    maxLinhasSemRevisao: 120,
    planejadorDireto: true,
  },
  // Interrompe a execução quando o kit acumula erros, bloqueios repetidos, atritos ou reprocessos.
  // Bloqueio só entra em atritos se já foi dado como corrigido e voltou; sugestão não dispara o disjuntor;
  // erros e atritos contam nas últimas 24 h (e após a última instalação); bloqueiosRepetidos vale nas últimas 2 h.
  disjuntor: { ativo: true, erros: 3, bloqueiosRepetidos: 10, atritos: 20, reprocessos: 12 },
  // Quando o disjuntor dispara, tenta corrigir o próprio kit numa branch do repositório fonte (se git limpo e npm test verde).
  // autoAplicar: 'tudo' (faz merge, instala, resolve melhorias e retoma a fila) | 'seguro' (só se não mexer em travas/testes) | 'nunca' (para na branch esperando aprovação).
  autocorrigir: { ativo: true, maxTentativas: 1, autoAplicar: 'tudo' },
  // Segredos: bloqueados para o orquestrador no Claude e Antigravity; no OpenCode ficam a critério do usuário. Subagente nunca lê segredo.
  segredos: { claude: true, opencode: false, antigravity: true },
  // vault vazio = o único que o Obsidian conhece nesta máquina. fallbackLocal: true usa ~/.kit-agentes/conhecimento sem exigir Obsidian.
  obsidian: { vault: '', pasta: 'Kit', projeto: '', fallbackLocal: false },
  // Busca semântica híbrida opcional (BM25 + embeddings locais via Ollama/OpenAI-compatible).
  conhecimento: { buscaSemantica: false, modeloEmbedding: 'nomic-embed-text', timeoutMs: 2500 },
  testarAoEncerrar: true,
  compilarAoEncerrar: true,
  // Formata arquivos editados em lote ao encerrar a rodada (Stop/SubagentStop), evitando disparar o formatador externo a cada edit_file.
  formatarEmLote: true,
  // Em projetos Delphi (.dproj/.dpr), normaliza automaticamente CRLF e Windows-1252 ao gravar .pas/.dpr/.dfm/.dpk/.inc.
  normalizarDelphi: true,
  // Com origin no GitHub/GitLab: PR/MR, merge e pull depois do commit.
  publicarAoConcluir: true,
  // true: sem CI no PR, o kit faz o merge sozinho. false: ele fica aberto para o usuário (só documentos entra direto).
  mergeSemCi: true,
  // estrategia: auto | merge | squash | rebase · provedor: auto | github | gitlab
  // modo: auto | pr (abre PR/MR e faz o merge) | direto (push na branch base, sem gh nem glab)
  publicacao: { estrategia: 'auto', provedor: 'auto', modo: 'auto' },
  // Notificações do /kit-rodar ao terminar, pausar por crítico ou disparar disjuntor.
  notificacoes: { ativo: false, desktop: true, som: false, webhook: '', eventos: ['fim', 'critico', 'disjuntor', 'autocorrecao', 'erro'] },
  // Agentes de fora do kit que o orquestrador pode chamar.
  agentesLiberados: ['web-fetch', 'claude-code-guide', 'image-generator'],
};

// Vitest 4 no Windows carrega tudo em dobro quando a letra da unidade vem minúscula.
export const normalizar = (p) => path.resolve(p).replace(/^[a-z]:/, (d) => d.toUpperCase());

export function lerJson(arquivo) {
  try {
    return { valor: JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^﻿/, '')) };
  } catch (e) {
    return e.code === 'ENOENT' ? { ausente: true } : { erro: `${arquivo}: ${e.message}` };
  }
}

const novo = (d) => path.join(d, '.kit', 'config.json');
const antigo = (d) => path.join(d, '.claude', 'sdd.json');
const temConfig = (d) => fs.existsSync(novo(d)) || fs.existsSync(antigo(d));

// Sobe da pasta atual até achar um projeto com kit. Para na casa do usuário.
export function acharRaiz(dir) {
  let d = normalizar(dir || process.cwd());
  const limite = normalizar(CASA());
  for (;;) {
    // Worktree criada antes de a config ser commitada: vale a do checkout principal.
    if (temConfig(d) || temConfig(raizPrincipal(d))) return d;
    const pai = path.dirname(d);
    if (pai === d || d === limite) return null;
    d = pai;
  }
}

// Numa worktree, .git é um arquivo que aponta para o checkout principal: estado e fila ficam só lá.
export function raizPrincipal(raiz) {
  try {
    const m = fs.readFileSync(path.join(raiz, '.git'), 'utf8').match(/^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m);
    if (m) return normalizar(path.resolve(raiz, m[1]));
  } catch { /* .git é pasta ou não existe: já é o principal */ }
  return raiz;
}

function mesclar(base, extra) {
  const r = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    r[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? mesclar(base[k], v) : v;
  }
  return r;
}

function converterAntigo(a) {
  const c = { comandos: {} };
  if (typeof a.docsDir === 'string' && a.docsDir.trim()) c.docsDir = a.docsDir.trim();
  for (const k of Object.keys(PADRAO.comandos)) if (typeof a[k] === 'string') c.comandos[k] = a[k];
  if (Number.isFinite(a.coverageMin)) c.coberturaMinima = a.coverageMin;
  return c;
}

// Config quebrada não desliga o kit: vale o padrão e o erro aparece no doutor e no início da sessão.
export function lerConfig(dir) {
  const raiz = acharRaiz(dir);
  const maquina = lerJson(path.join(INSTALADO(), 'padrao.json'));
  let cfg = mesclar(PADRAO, maquina.valor);
  if (!raiz) return { ...cfg, ativo: false, raiz: normalizar(dir || process.cwd()) };
  const principal = raizPrincipal(raiz);
  const origem = temConfig(raiz) ? raiz : principal;
  const n = lerJson(novo(origem));
  const legado = Boolean(n.ausente);
  const lido = legado ? lerJson(antigo(origem)) : n;
  if (lido.valor) cfg = mesclar(cfg, legado ? converterAntigo(lido.valor) : lido.valor);
  cfg.docsDir = String(cfg.docsDir || 'docs').replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
  return { ...cfg, ativo: true, raiz, principal, legado, erro: lido.erro || maquina.erro };
}

// Só o padrão da máquina, sem olhar projeto.
export const lerPadrao = () => mesclar(PADRAO, lerJson(path.join(INSTALADO(), 'padrao.json')).valor);

export function gravarConfig(raiz, valor) {
  fs.mkdirSync(path.join(raiz, '.kit'), { recursive: true });
  fs.writeFileSync(novo(raiz), `${JSON.stringify(valor, null, 2)}\n`);
}

// Quem atende o papel: o agente local quando o kit e o papel estão ligados; senão, o agente da nuvem.
export function quemAtende(cfg, agente) {
  const papel = { leitor: 'ler', escriba: 'anotar' }[agente];
  const local = cfg?.ativo && cfg.local?.ativo && cfg.local.papeis?.includes(papel);
  return local ? `kit local ${agente}` : `agente ${agente}`;
}

// "modelo#esforço" → { modelo, esforco }
export function lerModelo(texto) {
  if (!texto || typeof texto !== 'string') return null;
  const i = texto.lastIndexOf('#');
  return i < 0 ? { modelo: texto, esforco: '' } : { modelo: texto.slice(0, i), esforco: texto.slice(i + 1) };
}
