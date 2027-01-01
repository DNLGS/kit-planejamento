// Textos únicos (textos/) → arquivos de agente e comando de cada IA.
import fs from 'node:fs';
import path from 'node:path';
import { INSTALADO, lerModelo } from '../nucleo/config.mjs';
import { PERFIS, perfilDe } from '../nucleo/escopo.mjs';
import { barras } from '../nucleo/caminhos.mjs';
import { ANTIGRAVITY_PRESET } from './modelos.mjs';

const TEXTOS = path.join(import.meta.dirname, '..', 'textos');
const PKG = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
export const MARCA = 'gerado pelo kit';
export const PREFIXO_COMANDO = 'kit-';
export const nomeComando = (nome) => `${PREFIXO_COMANDO}${nome}`;
export const AGENTES_SEM_LLM = new Set(['construtor', 'verificador']);
export const PAPEL_AGENTE = {
  orquestrar: 'orquestrador', planejar: 'planejador', ler: 'leitor', testar: 'testador', programar: 'programador',
  'programar.forte': 'programador-forte', revisar: 'revisor', anotar: 'escriba',
};
export const papelDe = (agente) => Object.keys(PAPEL_AGENTE).find((p) => PAPEL_AGENTE[p] === agente)
  || Object.keys(PAPEL_AGENTE).find((p) => PAPEL_AGENTE[p] === perfilDe(agente).base);

export function comandoCli() {
  const p = barras(path.join(INSTALADO(), 'cli.mjs'));
  return `node ${/\s/.test(p) ? `"${p}"` : p}`;
}

export function lerMd(arquivo) {
  const t = fs.readFileSync(arquivo, 'utf8').replace(/\r\n/g, '\n');
  const m = t.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta = {};
  for (const l of (m?.[1] || '').split('\n')) {
    const i = l.indexOf(':');
    if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  return { meta, corpo: (m ? t.slice(m[0].length) : t).trim() };
}

const nomes = (pasta) => fs.readdirSync(path.join(TEXTOS, pasta)).filter((f) => f.endsWith('.md') && !f.startsWith('_')).map((f) => f.slice(0, -3));
const COMANDOS_RE = new RegExp(`(?<![\\w/-])/(${nomes('comandos').sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');
const prefixarComandos = (s) => (PREFIXO_COMANDO ? s.replace(COMANDOS_RE, `/${PREFIXO_COMANDO}$1`) : s);
const texto = (s) => prefixarComandos(s.replaceAll('{{KIT}}', comandoCli()));
// Como delegar ao Ollama: vai no início da sessão de quem o usa, não no texto de todo comando.
export const regrasLocais = () => texto(lerMd(path.join(TEXTOS, 'agentes', '_local', '_delegar.md')).corpo);
const yaml = (o) => `---\n${Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => (Array.isArray(v) ? `${k}:\n${v.map((x) => `  - ${x}`).join('\n')}` : `${k}: ${typeof v === 'string' && /[:#[\]{}"|]/.test(v) ? JSON.stringify(v) : v}`)).join('\n')}\n---\n`;

// Texto do agente; a especialidade do projeto entra no fim do programador.
function corpoAgente(nome, extra = '') {
  const base = nome === 'orquestrador' ? nome : perfilDe(nome).base;
  const { meta, corpo } = lerMd(path.join(TEXTOS, 'agentes', `${base}.md`));
  // Quem já define o próprio retorno no texto não recebe o comum.
  const comum = /RETORNO/.test(corpo) || base === 'orquestrador' ? '' : `\n${lerMd(path.join(TEXTOS, 'agentes', '_retorno.md')).corpo}`;
  return { meta, corpo: texto(`${corpo}${extra ? `\n\n## ESPECIALIDADE\n${extra}` : ''}\n${comum}`.trim()) };
}

const temShell = (p) => p.build || p.shell.length > 0;
const FERRAMENTAS = (p) => ['Read', 'Grep', 'Glob', ...(p.escreve ? ['Edit', 'Write'] : []), ...(temShell(p) ? ['Bash', 'PowerShell'] : [])].join(', ');
// run_command também para quem só lê código: read_file recusa Windows-1252, e a trava só deixa passar "kit ler".
const FERRAMENTAS_AGY = (p) => ['read_file', 'send_message', ...(p.escreve ? ['edit_file', 'write_file'] : []), ...(temShell(p) || p.le !== 'docs' ? ['run_command'] : [])];

function permissoes(p) {
  const r = (action, effect, resource = '*') => `{ action: ${action}, resource: "${resource}", effect: ${effect} }`;
  return [r('"*"', 'deny'), r('read', 'allow'), r('grep', 'allow'), r('glob', 'allow'),
    r('external_directory', 'allow', p.le === 'projeto' ? '*' : '*wt-*'),
    ...(p.escreve ? [r('edit', 'allow')] : []), ...(temShell(p) ? [r('shell', 'allow')] : [])];
}

// O orquestrador do OpenCode não edita código sem perguntar.
const PERM_ORQUESTRADOR = [['edit', '*', 'ask'], ['edit', '*.md', 'allow'], ['edit', '.kit/*', 'allow'], ['edit', '*.gitignore', 'allow'], ['external_directory', '*wt-*', 'allow']]
  .map(([a, res, e]) => `{ action: ${a}, resource: "${res}", effect: ${e} }`);

export function agente(ia, nome, { ias = {}, descricao, extra } = {}) {
  const { meta, corpo } = corpoAgente(nome, extra);
  const valor = ias[ia]?.[papelDe(nome)];
  const m = lerModelo(valor);
  const description = descricao || (nome === 'programador-forte' ? 'Programador para task reprovada 2 vezes ou muito difícil.' : meta.description);
  const marca = `<!-- ${MARCA} -->\n`;
  if (ia === 'claude') {
    return `${yaml({ name: nome, description, tools: FERRAMENTAS(perfilDe(nome)), model: m?.modelo || 'inherit', effort: m?.esforco })}${marca}${corpo}\n`;
  }
  if (ia === 'antigravity') {
    // O frontmatter do Antigravity só aceita presets; modelo explícito (ex.: "Gemini Helium (Low)") vai via hook PreToolUse.
    const modeloFrontmatter = ANTIGRAVITY_PRESET.test(m?.modelo || '') ? m.modelo : 'inherit';
    return `${yaml({ name: nome, description, tools: FERRAMENTAS_AGY(perfilDe(nome)), model: modeloFrontmatter, subagent: true, mainAgent: false })}${marca}${corpo}\n`;
  }
  const primario = nome === 'orquestrador';
  return `${yaml({ description, mode: primario ? 'primary' : 'subagent', model: valor, permissions: primario ? PERM_ORQUESTRADOR : permissoes(perfilDe(nome)) })}${marca}${corpo}\n`;
}

// Os eventos frequentes passam pelo hook.cmd/hook.sh, que usa o servidor local se estiver ligado: o comando é o mesmo nos dois modos.
function hooksAntigravity() {
  const dir = barras(path.join(INSTALADO(), 'adaptadores', 'antigravity'));
  const command = `node "${dir}/hook.mjs"`;
  const rapido = (evento, timeout) => ({
    type: 'command',
    command: `${process.platform === 'win32' ? `call "${dir}/hook.cmd"` : `sh "${dir}/hook.sh"`} ${evento} ${timeout - 5}`,
    timeout,
  });
  return `${JSON.stringify({
    'kit-agentes': {
      SessionStart: [{ type: 'command', command, timeout: 30 }],
      PreInvocation: [rapido('PreInvocation', 15)],
      PreToolUse: [{ matcher: '*', hooks: [rapido('PreToolUse', 30)] }],
      PostToolUse: [{ matcher: 'run_command|edit_file|write_file|replace_file_content|multi_replace_file_content|write_to_file|send_message', hooks: [rapido('PostToolUse', 90)] }],
      Stop: [{ type: 'command', command, timeout: 600 }],
    },
  }, null, 2)}\n`;
}

function pluginAntigravity() {
  return `${JSON.stringify({
    name: 'kit-agentes',
    displayName: 'Kit de Agentes',
    description: 'Orquestração de agentes de código com escopo fechado, hooks de segurança e comandos /kit-*.',
    version: PKG.version || '2.1.0',
  }, null, 2)}\n`;
}

function comando(ia, nome) {
  const cmdNome = nomeComando(nome);
  const { meta, corpo } = lerMd(path.join(TEXTOS, 'comandos', `${nome}.md`));
  const semOrq = meta.sem_orquestrador === 'true';
  if (ia === 'opencode') return `${yaml({ description: meta.description, agent: 'orquestrador' })}<!-- ${MARCA} -->\n${texto(corpo)}\n`;
  if (ia === 'antigravity') {
    const corpoAgy = texto(corpo).replace(/^!`([^`]+)`$/gm, 'Rode primeiro via `run_command`: `$1`');
    if (semOrq) return `${yaml({ name: cmdNome, description: meta.description })}<!-- ${MARCA} -->\n# /${cmdNome}\n${corpoAgy}\n`;
    const delegacaoAgy = `No Antigravity: delegue agentes LLM com \`invoke_subagent\` (\`TypeName\`: \`leitor\`, \`planejador\`, \`testador\`, \`programador\`, \`revisor\` ou \`escriba\`), colocando \`TASK:\`, \`PASTA:\` e \`LER:\` nas primeiras linhas de \`Prompt\`. Build (\`compilar\`), verificação (\`verificar\`), busca objetiva (\`procurar\`) e triagem de aprendizados (\`aprendizados processar\`) rodam direto via \`run_command\` com \`${comandoCli()}\`.`;
    return `${yaml({ name: cmdNome, description: meta.description })}<!-- ${MARCA} -->\n${corpoAgente('orquestrador').corpo}\n\n${delegacaoAgy}\n\n# /${cmdNome}\n${corpoAgy}\n`;
  }
  // No Claude a sessão principal é o orquestrador: o texto dele vai junto do comando (exceto comandos disparadores).
  return `${yaml({
    name: cmdNome, description: meta.description, 'argument-hint': meta.argumentos, 'disable-model-invocation': meta.so_usuario,
    'allowed-tools': semOrq
      ? `Bash(${comandoCli()} *), PowerShell(${comandoCli()} *)`
      : `Bash(${comandoCli()} *), PowerShell(${comandoCli()} *), Bash(git status *), Bash(git log *), Bash(git worktree list)`,
  })}<!-- ${MARCA} -->\n${semOrq ? '' : `${corpoAgente('orquestrador').corpo}\n\n`}# /${cmdNome}\n${texto(corpo)}\n`;
}

// Arquivos globais de uma IA: { caminho relativo à pasta de config: conteúdo }.
export function globais(ia, ias = {}) {
  const r = {};
  const agentes = [...Object.keys(PERFIS).filter((a) => !AGENTES_SEM_LLM.has(a)), ...(ia === 'opencode' ? ['orquestrador'] : []), ...(ias[ia]?.['programar.forte'] ? ['programador-forte'] : [])];
  for (const a of agentes) r[`agents/${a}.md`] = agente(ia, a, { ias });
  for (const c of nomes('comandos')) {
    const cmdNome = nomeComando(c);
    r[ia === 'opencode' ? `commands/${cmdNome}.md` : `skills/${cmdNome}/SKILL.md`] = comando(ia, c);
  }
  if (ia === 'opencode') r['plugins/kit/index.ts'] = fs.readFileSync(path.join(import.meta.dirname, 'opencode', 'index.ts'), 'utf8').replaceAll('{{NUCLEO}}', barras(INSTALADO()));
  if (ia === 'antigravity') {
    r['plugin.json'] = pluginAntigravity();
    r['hooks.json'] = hooksAntigravity();
  }
  return r;
}

// Especialidades do projeto: <docsDir>/agentes/programador-<area>.md
export function especialidades(cfg) {
  const d = path.join(cfg.raiz, cfg.docsDir, 'agentes');
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => /^programador-[\w-]+\.md$/.test(f)).map((f) => ({ nome: f.slice(0, -3), ...lerMd(path.join(d, f)) }));
}

export const PASTA_PROJETO = { claude: '.claude', opencode: '.opencode', antigravity: '.agents' };

// Arquivos do projeto: só o que difere do global.
export function doProjeto(cfg, ia, iasProjeto) {
  const r = {};
  const dir = PASTA_PROJETO[ia];
  const ias = { [ia]: { ...cfg.ias[ia] } };
  for (const [papel, nome] of Object.entries(PAPEL_AGENTE)) {
    if (!iasProjeto[ia]?.[papel] || ((ia === 'claude' || ia === 'antigravity') && papel === 'orquestrar')) continue;
    // No OpenCode o modelo do agente global é trocado pelo opencode.json; só o "forte" precisa de arquivo.
    if (ia !== 'opencode' || papel === 'programar.forte') r[`${dir}/agents/${nome}.md`] = agente(ia, nome, { ias });
  }
  for (const e of especialidades(cfg)) r[`${dir}/agents/${e.nome}.md`] = agente(ia, e.nome, { ias, descricao: e.meta.description, extra: e.corpo });
  return r;
}
