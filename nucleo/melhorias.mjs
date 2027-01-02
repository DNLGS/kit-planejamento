// Caixa de melhorias do próprio kit: o que ele bloqueou, erro interno e sugestão dos agentes, de todos os projetos.
// Fica em ~/.kit-agentes/melhorias.jsonl, que instalar e remover não apagam.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { registrarAtividade } from './atividade.mjs';
import { INSTALADO, lerJson } from './config.mjs';
import { garantirPasta, lerEstado, travar } from './estado.mjs';
import { mascarar } from './seguranca.mjs';
import { acharTask } from './tarefas.mjs';

const CHEIO = 1024 * 1024;
const RESOLVIDO = 'resolvido';
// Bloqueio repetido só indica agente preso se for em pouco tempo; espalhado em dias é a trava trabalhando.
const RECENTE = 2 * 3600e3;
// Erros e atritos no disjuntor consideram só eventos recentes (24 h) e posteriores à última instalação do kit.
const JANELA_DISJUNTOR = 24 * 3600e3;
const ORDEM = ['erro', 'sugestao', 'sem veredito', 'vigia', 'bloqueio'];
// Não é defeito do kit: só entra em atritos se já foi dado como corrigido e voltou.
const SEM_ATRITO = ['bloqueio', 'sugestao', 'vigia'];
const arquivo = () => path.join(INSTALADO(), 'melhorias.jsonl');
const instaladoEm = () => {
  const q = lerJson(path.join(INSTALADO(), 'instalado.json')).valor?.quando;
  const ms = q ? Date.parse(q) : NaN;
  return Number.isFinite(ms) ? ms : 0;
};
// Senha como opção (-P x, --password x, -pas x). -p sozinho só é senha em alguns programas: "claude -p" e "mkdir -p" não.
const SENHA = /(\s-{1,2}(?:pas(?:s(?:word)?)?|pwd)[\s=]+)\S+/gi;
const SENHA_CURTA = /(\s-p[\s=]*)\S+/gi;
const USA_SENHA_CURTA = /\b(sqlcmd|bcp|osql|isql|gbak|gfix|mysql\w*|mariadb[\w-]*|sshpass|plink|pscp|psftp|docker\s+login|7za?|rar|unrar)\b/i;
const semSenha = (s) => { const t = mascarar(s).replace(SENHA, '$1[REDACTED]'); return USA_SENHA_CURTA.test(t) ? t.replace(SENHA_CURTA, '$1[REDACTED]') : t; };
const limpar = (s, max) => semSenha(String(s || '')).replace(/\s+/g, ' ').trim().slice(0, max);

// shortcut: acima de 1 MB rotaciona preservando todas as marcas "resolvido" e os eventos mais recentes.
export const cheia = () => { try { return fs.statSync(arquivo()).size > CHEIO; } catch { return false; } };

export function rotacionarMelhorias({ maxBytes = CHEIO, manterBytes = Math.floor(CHEIO / 2), forcar = false } = {}) {
  const f = arquivo();
  if (!fs.existsSync(f)) return { rotacionado: false, antes: 0, depois: 0, removidas: 0 };
  const antes = fs.statSync(f).size;
  if (!forcar && antes <= maxBytes) return { rotacionado: false, antes, depois: antes, removidas: 0 };
  const soltar = travar(`${f}.lock`, { espera: 1000 });
  if (!soltar) return { rotacionado: false, antes, depois: antes, removidas: 0 };
  try {
    const bruto = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const marcas = [];
    const eventos = [];
    for (const l of bruto) {
      try {
        const x = JSON.parse(l);
        if (x.tipo === RESOLVIDO) marcas.push(l);
        else eventos.push(l);
      } catch { /* descarta linha corrompida */ }
    }
    const mantidos = [];
    let bytes = 0;
    for (let i = eventos.length - 1; i >= 0; i--) {
      const tam = Buffer.byteLength(eventos[i], 'utf8') + 1;
      if (mantidos.length && bytes + tam > manterBytes) break;
      mantidos.push(eventos[i]);
      bytes += tam;
    }
    mantidos.reverse();
    const finais = [...marcas, ...mantidos];
    const conteudo = finais.length ? `${finais.join('\n')}\n` : '';
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, conteudo);
    try { fs.renameSync(tmp, f); } catch { fs.writeFileSync(f, conteudo); fs.rmSync(tmp, { force: true }); }
    const depois = Buffer.byteLength(conteudo, 'utf8');
    return { rotacionado: true, antes, depois, removidas: Math.max(0, bruto.length - finais.length) };
  } finally {
    soltar();
  }
}

// Versão e data de instalação dizem se a falha é de antes ou de depois de uma correção.
function versaoKit() {
  const ler = (f) => lerJson(path.join(import.meta.dirname, '..', f)).valor;
  const quando = ler('instalado.json')?.quando;
  return `${ler('package.json')?.version || '?'}${quando ? ` instalado em ${new Date(quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ' (repositório)'}`;
}

// Acrescenta uma linha a um registro da máquina (~/.kit-agentes/<nome>.jsonl).
export function anexar(f, item) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const soltar = travar(`${f}.lock`, { espera: 1000 });
  try { fs.appendFileSync(f, `${JSON.stringify(item)}\n`); } finally { soltar?.(); }
}

// Nunca lança: coletar não pode derrubar uma trava nem o trabalho. Devolve se gravou.
// Item já marcado como --normal (exceto erro interno) não volta a ser adicionado à caixa.
// `estrito` (só a CLI) relança a falha de gravação, para não confundir com duplicata.
export function registrar(cfg, { tipo, texto, alvo, ia = '', agente = '', estrito = false }) {
  if (process.env.KIT_SEM_REGISTRO) return false;
  try {
    const item = { quando: new Date().toISOString(), tipo, projeto: path.basename(cfg.principal || cfg.raiz), ia, agente, kit: versaoKit(), texto: limpar(texto, 600), alvo: limpar(alvo, 300) };
    const chave = chaveDe(item);
    if (tipo !== 'erro' && ehNormalMarcado(chave)) return false;
    if (tipo === 'sugestao') {
      const agora = Date.now();
      const abertaSimilar = lerLinhas().some((l) => (
        l.tipo === 'sugestao'
        && l.projeto === item.projeto
        && chaveDe(l) !== chave
        && (agora - Date.parse(l.quando)) < RECENTE
        // Número diferente é outra sugestão ("limite para 400" x "para 500"): na dúvida, grava.
        && numerosSugestao(l.texto) === numerosSugestao(item.texto)
        && jaccardSugestao(l.texto, item.texto) >= 0.65
      ));
      if (abertaSimilar) return false;
    }
    if (cheia()) rotacionarMelhorias();
    anexar(arquivo(), item);
    return true;
  } catch (e) {
    if (estrito) throw e;
    return false;
  }
}

// Erro interno do kit: detalhe completo no projeto (o doutor mostra) e uma linha na caixa.
export function registrarErro(cfg, ia, onde, erro) {
  registrar(cfg, { tipo: 'erro', ia, texto: `${onde}: ${erro?.message || erro}`, alvo: String(erro?.stack || '').split('\n').slice(1, 3).join(' ') });
  registrarAtividade(cfg, { tipo: 'erro', ia, detalhe: `${onde}: ${erro?.message || erro}` });
  try {
    if (cfg.ativo) fs.appendFileSync(path.join(garantirPasta(cfg.principal), 'erros.log'), `${new Date().toISOString()} ${ia} ${onde} ${erro?.stack || erro}\n`);
  } catch { /* sem onde registrar */ }
}

const normalizarSugestao = (s) => String(s || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
  .replace(/\s+/g, ' ')
  .trim();
const numerosSugestao = (s) => (normalizarSugestao(s).match(/\d+/g) || []).sort().join(' ');
const tokensSugestao = (s) => new Set(normalizarSugestao(s).split(' ').filter((t) => t.length >= 4));
function jaccardSugestao(a, b) {
  const ta = tokensSugestao(a);
  const tb = tokensSugestao(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}
// O mesmo problema em arquivo, task ou projeto diferente conta como um só. Sugestão normaliza acento e pontuação.
// Programa do comando recusado, sem o "cd" da frente: recusa de "sed" não é a mesma de "type".
const CD_NA_FRENTE = /^\s*cd\s+(?:\/d\s+)?(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/i;
const programaDe = (alvo) => String(alvo || '').replace(CD_NA_FRENTE, '').split(/\s+/)[0].replace(/^.*[\\/]/, '').toLowerCase();
const RECUSA_SHELL = /(só roda, um por vez e sem juntar com outro:)\s*[\s\S]*/i;
const molde = (x) => {
  if (x.tipo === 'sugestao') return normalizarSugestao(x.texto);
  const base = x.texto
    .replace(RECUSA_SHELL, '$1 <comandos>')
    .replace(/"[^"]*"/g, '"…"').replace(/\S*[\\/]\S*|[^\s:]*\.[A-Za-z]\w*/g, '…').replace(/\d+/g, 'N').replace(/N-N(?: ou N-N)+/g, 'N-N');
  return RECUSA_SHELL.test(x.texto) ? `${base} [${programaDe(x.alvo)}]` : base;
};
const chaveDe = (x) => createHash('sha1').update(`${x.tipo}|${molde(x)}`).digest('hex').slice(0, 6);

const lerLinhas = () => (fs.existsSync(arquivo()) ? fs.readFileSync(arquivo(), 'utf8').split('\n') : []).flatMap((linha) => {
  try { const x = JSON.parse(linha); return [{ ...x, linha, chave: x.tipo === RESOLVIDO ? x.chave : chaveDe(x) }]; } catch { return []; }
});

function ehNormalMarcado(chave) {
  let normal = false;
  for (const x of lerLinhas()) if (x.tipo === RESOLVIDO && x.chave === chave) normal = Boolean(x.normal);
  return normal;
}

// Um grupo por problema, com o caso mais recente de exemplo. voltou = data em que tinha sido dado como corrigido.
// Itens marcados como --normal (exceto erro interno) não voltam a aparecer nem contar no disjuntor.
// recentes = nas últimas 2 h (após instalar). vezesRecentes = nas últimas 24 h (após instalar).
export function listarMelhorias({ projeto = '' } = {}) {
  const grupos = new Map();
  const linhas = lerLinhas();
  const marcas = new Map(linhas.filter((x) => x.tipo === RESOLVIDO).map((x) => [x.chave, x]));
  const agora = Date.now();
  const desdeInst = instaladoEm();
  const corte = Math.max(agora - JANELA_DISJUNTOR, desdeInst);
  for (const { linha, projeto: proj, ...x } of linhas.filter((l) => l.tipo !== RESOLVIDO && (!projeto || l.projeto === projeto))) {
    const marca = marcas.get(x.chave);
    if (x.tipo !== 'erro' && marca?.normal) continue;
    const g = grupos.get(x.chave) || { vezes: 0, vezesRecentes: 0, recentes: 0, projetos: [] };
    const ts = Date.parse(x.quando);
    const naInst = Number.isFinite(ts) && ts >= desdeInst;
    const anteriorInstalacao = Boolean(desdeInst && Number.isFinite(ts) && ts < desdeInst);
    const recentes = g.recentes + (naInst && (agora - ts) < RECENTE ? 1 : 0);
    const vezesRecentes = g.vezesRecentes + (Number.isFinite(ts) && ts >= corte ? 1 : 0);
    grupos.set(x.chave, { ...x, voltou: marca && !marca.normal ? marca.quando : undefined, normal: Boolean(marca?.normal), anteriorInstalacao, recentes, vezesRecentes, vezes: g.vezes + 1, projetos: [...new Set([...g.projetos, proj])] });
  }
  return [...grupos.values()].sort((a, b) => Boolean(b.voltou) - Boolean(a.voltou) || ORDEM.indexOf(a.tipo) - ORDEM.indexOf(b.tipo) || b.vezes - a.vezes);
}

// Disjuntor: interrompe a execução quando o kit acumula erros, bloqueios repetidos, atritos ou reprocessos.
// Bloqueio é a trava funcionando: só conta se já foi dado como defeito e voltou, ou se o mesmo se repete em pouco tempo (agente preso).
// Sugestão não dispara o disjuntor; erros e atritos contam só nas últimas 24 h e após a última instalação do kit.
// Devolve null (saudável) ou { motivos, texto, temProblemasKit, estourosReprocessos }.
export function disjuntor(cfg, { taskId = null, estado = null } = {}) {
  const lim = cfg?.disjuntor;
  if (!cfg?.ativo || !lim || lim.ativo === false) return null;
  const proj = path.basename(cfg.principal || cfg.raiz);
  const grupos = listarMelhorias({ projeto: proj });
  const motivos = [];

  const erros = grupos.filter((g) => g.tipo === 'erro').reduce((s, g) => s + g.vezesRecentes, 0);
  if (lim.erros > 0 && erros >= lim.erros) motivos.push(`${erros} erro(s) interno(s) do kit`);

  const bloqRep = grupos.find((g) => g.tipo === 'bloqueio' && !g.normal && lim.bloqueiosRepetidos > 0 && g.recentes >= lim.bloqueiosRepetidos);
  if (bloqRep) motivos.push(`bloqueio repetido ${bloqRep.recentes}x em ${RECENTE / 3600e3} h [${bloqRep.chave}]`);

  const atritos = grupos.filter((g) => (!SEM_ATRITO.includes(g.tipo) || g.voltou) && g.vezesRecentes > 0);
  const totalAtritos = atritos.reduce((s, g) => s + g.vezesRecentes, 0);
  if (lim.atritos > 0 && totalAtritos >= lim.atritos) motivos.push(`${totalAtritos} atritos abertos do kit (${atritos.length} tipos)`);

  const temProblemasKit = motivos.length > 0;
  const estourosReprocessos = [];
  if (lim.reprocessos > 0) {
    const repMapa = (estado || lerEstado(cfg.principal)).reprocessos || {};
    if (taskId) {
      const n = repMapa[taskId] || 0;
      if (n >= lim.reprocessos) {
        estourosReprocessos.push({ id: taskId, n });
        motivos.push(`${taskId} com ${n} reprocessos`);
      }
    } else {
      const pend = lerJson(path.join(cfg.principal, '.kit', 'pendencias.json')).valor;
      const emPendencia = new Set(Array.isArray(pend) ? pend.map((p) => p.id) : []);
      const estouros = Object.entries(repMapa).filter(([id, n]) => n >= lim.reprocessos && !emPendencia.has(id) && acharTask(cfg, id)?.feita !== true);
      if (estouros.length) {
        for (const [id, n] of estouros) estourosReprocessos.push({ id, n });
        motivos.push(estouros.map(([id, n]) => `${id} com ${n} reprocessos`).join(', '));
      }
    }
  }
  if (!motivos.length) return null;
  const texto = `DISJUNTOR DO KIT ATIVO (${motivos.join('; ')}). Tente 1x "autocorrigir" no CLI do kit (ou abra o repositório do kit e rode /kit-melhorias para corrigir e resolver os itens${taskId ? `, ou zere reprocessos com "rodadas ${taskId} --zerar"` : ''}). Se continuar ativo ou esperar aprovação: pare e avise o usuário.`;
  return { motivos, texto, temProblemasKit, estourosReprocessos };
}

// Tira da caixa o que já foi tratado e lembra a data, para avisar se voltar. normal = trava que funcionou: não volta a ser adicionada nem conta no disjuntor.
export function resolverMelhorias(chaves, { normal = false } = {}) {
  const soltar = travar(`${arquivo()}.lock`, { espera: 1000 });
  if (!soltar) throw new Error('caixa de melhorias ocupada por outra sessão; tente de novo');
  try {
    const todas = lerLinhas();
    const abertas = new Set(todas.filter((x) => x.tipo !== RESOLVIDO).map((x) => x.chave));
    const sai = chaves === 'todas' ? abertas : new Set(chaves);
    const falta = [...sai].filter((k) => !abertas.has(k));
    if (falta.length) throw new Error(`não está na lista: ${falta.join(', ')}`);
    const marcas = [...sai].map((chave) => JSON.stringify({ quando: new Date().toISOString(), tipo: RESOLVIDO, chave, ...(normal && { normal: true }) }));
    if (sai.size) fs.writeFileSync(arquivo(), [...todas.filter((x) => !sai.has(x.chave)).map((x) => x.linha), ...marcas].map((l) => `${l}\n`).join(''));
    return sai.size;
  } finally {
    soltar();
  }
}
