// Vault do Obsidian: onde ele está, como o kit organiza as notas e como lê e grava. O vault é uma pasta de .md:
// não precisa do Obsidian aberto nem de plugin.
//   <vault>/Kit/Geral/                 vale para todos os projetos
//   <vault>/Kit/Projetos/<projeto>/    Aprendizados/ · Documentos/ · PENDENTES.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CASA, INSTALADO, lerJson } from './config.mjs';
import { mascarar } from './seguranca.mjs';

// Lista de vaults que o próprio aplicativo mantém. KIT_CASA isola os testes da máquina real.
function listaDoApp() {
  if (process.env.KIT_CASA) return path.join(CASA(), 'obsidian', 'obsidian.json');
  const base = process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'obsidian', 'obsidian.json');
}

const ehPasta = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
export const pastaConhecimentoLocal = () => path.join(INSTALADO(), 'conhecimento');

// { raiz, local? } ou { erro, ausente }. Com mais de um vault não adivinha: conhecimento espalhado é conhecimento perdido.
export function vault(cfg) {
  const escolhido = String(cfg.obsidian?.vault || '').trim();
  const como = 'defina com: kit conhecimento vault "<pasta do vault>" (ou sem Obsidian: kit conhecimento local)';
  if (escolhido) return ehPasta(escolhido) ? { raiz: path.resolve(escolhido) } : { erro: `vault do Obsidian não encontrado em ${escolhido}; ${como}` };
  const lista = Object.values(lerJson(listaDoApp()).valor?.vaults || {}).map((v) => v?.path).filter((p) => p && ehPasta(p));
  if (lista.length === 1) return { raiz: path.resolve(lista[0]) };
  if (!lista.length && cfg.obsidian?.fallbackLocal) {
    const localDir = pastaConhecimentoLocal();
    fs.mkdirSync(localDir, { recursive: true });
    return { raiz: path.resolve(localDir), local: true };
  }
  return { ausente: !lista.length, erro: lista.length ? `há ${lista.length} vaults do Obsidian (${lista.join(' · ')}); ${como}` : `nenhum vault do Obsidian encontrado; ${como}` };
}

export function ativarConhecimentoLocal() {
  const localDir = pastaConhecimentoLocal();
  fs.mkdirSync(localDir, { recursive: true });
  const f = path.join(INSTALADO(), 'padrao.json');
  const lido = lerJson(f);
  if (lido.erro) throw new Error(lido.erro);
  const valor = lido.valor || {};
  valor.obsidian = { ...valor.obsidian, fallbackLocal: true };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify(valor, null, 2)}\n`);
  return path.resolve(localDir);
}

export function definirVault(caminho) {
  const raiz = path.resolve(caminho);
  if (!ehPasta(raiz)) throw new Error(`a pasta não existe: ${raiz}`);
  const f = path.join(INSTALADO(), 'padrao.json');
  const lido = lerJson(f);
  if (lido.erro) throw new Error(lido.erro);
  const valor = lido.valor || {};
  valor.obsidian = { ...valor.obsidian, vault: raiz };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify(valor, null, 2)}\n`);
  return raiz;
}

// Nome válido no Windows e em link do Obsidian. Sem barra nem "..": não sai da pasta do kit.
export function nomeSeguro(s) {
  const n = String(s || '').replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/^[.\s]+|[.\s]+$/g, '');
  if (!n) throw new Error(`nome inválido para nota: "${s}"`);
  return n;
}

export const nomeProjeto = (cfg) => nomeSeguro(cfg.obsidian?.projeto || path.basename(cfg.principal || cfg.raiz));

// Pastas do kit no vault. Lança erro se não houver vault.
export function pastas(cfg, projeto = '') {
  const v = vault(cfg);
  if (v.erro) throw new Error(v.erro);
  const base = path.join(v.raiz, ...String(cfg.obsidian?.pasta || 'Kit').split(/[\\/]/).filter(Boolean).map(nomeSeguro));
  const doProjeto = path.join(base, 'Projetos', projeto ? nomeSeguro(projeto) : nomeProjeto(cfg));
  return { vault: v.raiz, base, geral: path.join(base, 'Geral'), projeto: doProjeto, pendentes: path.join(doProjeto, 'PENDENTES.md') };
}

export function listarNotas(dir) {
  if (!ehPasta(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((x) => {
    const abs = path.join(dir, x.name);
    if (x.name.startsWith('.')) return [];
    if (x.isDirectory()) return listarNotas(abs);
    return x.isFile() && /\.md$/i.test(x.name) && x.name !== 'PENDENTES.md' ? [abs] : [];
  });
}

const FRENTE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
export const semFrente = (md) => md.replace(FRENTE, '').replace(/\r\n/g, '\n').trim();
const linha = (k, v) => `${k}: ${Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : /^\d{4}-\d\d-\d\d$/.test(v) ? v : JSON.stringify(v)}`;
export const hoje = () => new Date().toISOString().slice(0, 10);

// Nota existente só muda com atualizar: a pessoa pode ter editado no Obsidian. As propriedades dela são mantidas.
export function gravarNota(dir, titulo, corpo, { propriedades = {}, atualizar = false } = {}) {
  const f = path.join(dir, `${nomeSeguro(titulo)}.md`);
  const existe = fs.existsSync(f);
  if (existe && !atualizar) throw new Error(`a nota já existe: ${f}. Leia, junte o que é novo e repita com --atualizar`);
  const novas = Object.entries({ ...propriedades, [existe ? 'atualizado' : 'criado']: hoje() }).filter(([, v]) => v && v.length);
  const velhas = existe ? fs.readFileSync(f, 'utf8').match(FRENTE)?.[1].split(/\r?\n/) || [] : [];
  // Na atualização só entram a data, a fonte e o que ainda não existia.
  const troca = (k) => ['atualizado', 'fonte'].includes(k);
  const tem = (k) => velhas.some((l) => l.startsWith(`${k}:`));
  const frente = [...velhas.filter((l) => !novas.some(([k]) => troca(k) && l.startsWith(`${k}:`))), ...novas.filter(([k]) => troca(k) || !tem(k)).map(([k, v]) => linha(k, v))];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, `---\n${mascarar(frente.join('\n'))}\n---\n${mascarar(corpo.trim())}\n`);
  return f;
}
