// Cartão curto da linguagem/runtime para modelos locais (programador e testador).
// Combina: 1) cartão base anti-alucinação (textos/linguagens/<id>.md), 2) fatos reais do manifesto do projeto
// e 3) notas opcionais do usuário em Kit/Geral/Linguagens/<id>.md (Obsidian ou conhecimento local).
import fs from 'node:fs';
import path from 'node:path';
import { pastas, semFrente, vault } from './obsidian.mjs';

const PASTA_GUIAS = path.join(import.meta.dirname, '..', 'textos', 'linguagens');
export const LINGUAGENS = ['javascript', 'typescript', 'python', 'csharp', 'go', 'rust', 'java', 'delphi'];

const POR_EXTENSAO = {
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'typescript',
  '.py': 'python',
  '.cs': 'csharp',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.pas': 'delphi', '.dpr': 'delphi', '.dpk': 'delphi',
};

const APELIDOS = {
  js: 'javascript', node: 'javascript', nodejs: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  py: 'python', python3: 'python',
  cs: 'csharp', 'c#': 'csharp', dotnet: 'csharp', net: 'csharp',
  golang: 'go',
  rs: 'rust',
  pas: 'delphi', pascal: 'delphi', fpc: 'delphi', lazarus: 'delphi',
};

export function normalizarLinguagem(nome) {
  const k = String(nome || '').trim().toLowerCase();
  if (LINGUAGENS.includes(k)) return k;
  return APELIDOS[k] || '';
}

const lerJsonSeguro = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
};

const lerTextoSeguro = (f) => {
  try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
};

export function detectarLinguagens({ raiz = '', arquivos = [] } = {}) {
  const achadas = [];
  const add = (l) => { if (l && !achadas.includes(l)) achadas.push(l); };

  for (const item of arquivos || []) {
    const cam = typeof item === 'string' ? item : item?.caminho;
    if (!cam) continue;
    const ext = path.extname(cam).toLowerCase();
    add(POR_EXTENSAO[ext]);
  }
  if (achadas.length) return achadas.slice(0, 2);

  if (!raiz || !fs.existsSync(raiz)) return [];
  let nomes = [];
  try { nomes = fs.readdirSync(raiz); } catch { return []; }
  const tem = (re) => nomes.some((f) => re.test(f));

  if (tem(/^tsconfig(\..+)?\.json$/i)) add('typescript');
  else if (nomes.includes('package.json')) {
    const pkg = lerJsonSeguro(path.join(raiz, 'package.json'));
    const temTs = Boolean(pkg?.dependencies?.typescript || pkg?.devDependencies?.typescript);
    add(temTs ? 'typescript' : 'javascript');
  }
  if (tem(/^(pyproject\.toml|requirements[\w-]*\.txt|setup\.py)$/i)) add('python');
  if (tem(/\.(csproj|sln|slnx)$/i)) add('csharp');
  if (nomes.includes('go.mod')) add('go');
  if (nomes.includes('Cargo.toml')) add('rust');
  if (tem(/^(pom\.xml|build\.gradle(\.kts)?)$/i)) add('java');
  if (tem(/\.(dproj|lpi|lpk)$/i)) add('delphi');
  return achadas.slice(0, 2);
}

const resumirDeps = (deps, max = 25) => {
  const unicas = [...new Set(deps.map((x) => String(x || '').trim()).filter(Boolean))];
  if (!unicas.length) return 'Pacotes externos: NENHUM instalado (use apenas globais, stdlib e arquivos do projeto).';
  const corte = unicas.slice(0, max).join(', ');
  return `Pacotes disponíveis (${unicas.length}): ${corte}${unicas.length > max ? `, … (+${unicas.length - max})` : ''}. Não importe fora desta lista.`;
};

function fatosNode(raiz, ehTs) {
  const linhas = [];
  const pkg = lerJsonSeguro(path.join(raiz, 'package.json'));
  if (pkg) {
    const mod = pkg.type === 'module' ? 'ESM ("type": "module")' : 'CommonJS (ou .mjs para ESM)';
    const nodeVer = pkg.engines?.node ? `Node ${pkg.engines.node}` : `Node ${process.versions.node.split('.')[0]}`;
    const deps = Object.keys(pkg.dependencies || {});
    const devDeps = Object.keys(pkg.devDependencies || {});
    const runner = [...deps, ...devDeps].find((d) => /^(vitest|jest|mocha)$/.test(d)) || (/node --test/.test(pkg.scripts?.test || '') ? 'node:test' : '');
    linhas.push(`Projeto: ${nodeVer} · ${mod}${runner ? ` · testes: ${runner}` : ''}.`);
    linhas.push(resumirDeps([...deps, ...devDeps]));
  }
  if (ehTs) {
    const ts = lerJsonSeguro(path.join(raiz, 'tsconfig.json'))?.compilerOptions || {};
    const flags = [];
    if (ts.strict) flags.push('strict');
    if (ts.moduleResolution) flags.push(`moduleResolution=${ts.moduleResolution}`);
    if (/nodenext|node16/i.test(String(ts.moduleResolution || ts.module || ''))) flags.push('imports relativos exigem extensão .js');
    if (ts.verbatimModuleSyntax) flags.push('verbatimModuleSyntax (tipos com "import type")');
    if (ts.noUnusedLocals) flags.push('noUnusedLocals');
    if (ts.jsx) flags.push(`jsx=${ts.jsx}`);
    if (flags.length) linhas.push(`tsconfig: ${flags.join(' · ')}.`);
  }
  return linhas;
}

function fatosPython(raiz) {
  const linhas = [];
  const deps = [];
  const pyproj = lerTextoSeguro(path.join(raiz, 'pyproject.toml'));
  const ver = pyproj.match(/requires-python\s*=\s*["']([^"']+)["']/)?.[1];
  if (ver) linhas.push(`Projeto: Python ${ver}.`);
  for (const m of pyproj.matchAll(/["']([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?\s*(?:[><=!~]=?[^"']*)?["']/g)) {
    if (pyproj.slice(Math.max(0, m.index - 200), m.index).match(/dependencies\s*=/i)) deps.push(m[1]);
  }
  for (const f of fs.existsSync(raiz) ? fs.readdirSync(raiz).filter((x) => /^requirements[\w-]*\.txt$/i.test(x)) : []) {
    for (const l of lerTextoSeguro(path.join(raiz, f)).split(/\r?\n/)) {
      const m = l.trim().match(/^([A-Za-z0-9_.-]+)/);
      if (m && !l.trim().startsWith('#') && !l.trim().startsWith('-')) deps.push(m[1]);
    }
  }
  linhas.push(resumirDeps(deps));
  return linhas;
}

function fatosCSharp(raiz) {
  const linhas = [];
  const csprojs = fs.existsSync(raiz) ? fs.readdirSync(raiz).filter((f) => /\.csproj$/i.test(f)) : [];
  if (!csprojs.length) return linhas;
  const xml = lerTextoSeguro(path.join(raiz, csprojs[0]));
  const tfm = xml.match(/<TargetFramework>([^<]+)<\/TargetFramework>/i)?.[1];
  const imp = xml.match(/<ImplicitUsings>([^<]+)<\/ImplicitUsings>/i)?.[1];
  const nul = xml.match(/<Nullable>([^<]+)<\/Nullable>/i)?.[1];
  const meta = [tfm && `TFM=${tfm}`, imp && `ImplicitUsings=${imp}`, nul && `Nullable=${nul}`].filter(Boolean);
  if (meta.length) linhas.push(`Projeto (.csproj): ${meta.join(' · ')}.`);
  const deps = [...xml.matchAll(/<PackageReference\s+[^>]*Include="([^"]+)"/gi)].map((m) => m[1]);
  linhas.push(resumirDeps(deps));
  return linhas;
}

function fatosGo(raiz) {
  const txt = lerTextoSeguro(path.join(raiz, 'go.mod'));
  if (!txt) return [];
  const linhas = [];
  const mod = txt.match(/^module\s+(\S+)/m)?.[1];
  const ver = txt.match(/^go\s+([\d.]+)/m)?.[1];
  if (mod || ver) linhas.push(`Projeto: ${ver ? `Go ${ver}` : 'Go'}${mod ? ` · module ${mod}` : ''}.`);
  const deps = [];
  for (const l of txt.split(/\r?\n/)) {
    const m = l.trim().match(/^(?:require\s+)?([a-zA-Z0-9.-]+\.[a-zA-Z0-9./_-]+)\s+v[\d.]/);
    if (m) deps.push(m[1]);
  }
  linhas.push(resumirDeps(deps));
  return linhas;
}

function fatosRust(raiz) {
  const txt = lerTextoSeguro(path.join(raiz, 'Cargo.toml'));
  if (!txt) return [];
  const linhas = [];
  const ed = txt.match(/^edition\s*=\s*"(\d+)"/m)?.[1];
  if (ed) linhas.push(`Projeto: Rust edition ${ed}.`);
  const deps = [];
  let emDep = false;
  for (const l of txt.split(/\r?\n/)) {
    const t = l.trim();
    if (/^\[/.test(t)) { emDep = /^\[(dev-|build-)?dependencies\]/i.test(t); continue; }
    if (emDep) {
      const m = t.match(/^([A-Za-z0-9_-]+)\s*=/);
      if (m) deps.push(m[1]);
    }
  }
  linhas.push(resumirDeps(deps));
  return linhas;
}

function fatosJava(raiz) {
  const linhas = [];
  const deps = [];
  const pom = lerTextoSeguro(path.join(raiz, 'pom.xml'));
  if (pom) {
    const ver = pom.match(/<(?:java\.version|maven\.compiler\.release|maven\.compiler\.source)>([^<]+)<\//i)?.[1];
    if (ver) linhas.push(`Projeto: Java ${ver} (Maven).`);
    for (const m of pom.matchAll(/<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>[\s\S]*?<artifactId>([^<]+)<\/artifactId>[\s\S]*?<\/dependency>/gi)) {
      deps.push(`${m[1]}:${m[2]}`);
    }
    linhas.push(resumirDeps(deps));
    return linhas;
  }
  const grd = lerTextoSeguro(path.join(raiz, 'build.gradle')) || lerTextoSeguro(path.join(raiz, 'build.gradle.kts'));
  if (grd) {
    for (const m of grd.matchAll(/(?:implementation|api|testImplementation|compileOnly)\s*\(?\s*["']([^"':]+:[^"':]+)(?::[^"']+)?["']/g)) deps.push(m[1]);
    linhas.push('Projeto: Java (Gradle).');
    linhas.push(resumirDeps(deps));
  }
  return linhas;
}

function fatosDelphi(raiz) {
  const linhas = [];
  if (!fs.existsSync(raiz)) return linhas;
  const arqs = fs.readdirSync(raiz);
  const dproj = arqs.find((f) => /\.dproj$/i.test(f));
  const lpi = arqs.find((f) => /\.lpi$/i.test(f));
  if (dproj) {
    const ver = lerTextoSeguro(path.join(raiz, dproj)).match(/<ProjectVersion>([\d.]+)</)?.[1];
    linhas.push(`Projeto: Delphi (${dproj}${ver ? `, ProjectVersion ${ver}` : ''}).`);
  } else if (lpi) {
    linhas.push(`Projeto: Free Pascal / Lazarus (${lpi}).`);
  }
  return linhas;
}

export function fatosDoProjeto(raiz, lang) {
  if (!raiz || !fs.existsSync(raiz)) return [];
  if (lang === 'javascript') return fatosNode(raiz, false);
  if (lang === 'typescript') return fatosNode(raiz, true);
  if (lang === 'python') return fatosPython(raiz);
  if (lang === 'csharp') return fatosCSharp(raiz);
  if (lang === 'go') return fatosGo(raiz);
  if (lang === 'rust') return fatosRust(raiz);
  if (lang === 'java') return fatosJava(raiz);
  if (lang === 'delphi') return fatosDelphi(raiz);
  return [];
}

function lerCartaoBase(lang) {
  const f = path.join(PASTA_GUIAS, `${lang}.md`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
}

export function notaDeLinguagem(cfg, lang, maxChars = 360) {
  if (!cfg || vault(cfg).erro) return '';
  try {
    const p = pastas(cfg);
    const candidatos = [
      path.join(p.projeto, 'Linguagens', `${lang}.md`),
      path.join(p.geral, 'Linguagens', `${lang}.md`),
    ];
    const partes = [];
    for (const f of candidatos) {
      if (!fs.existsSync(f)) continue;
      const corpo = semFrente(fs.readFileSync(f, 'utf8')).replace(/^#\s+.+\n+/, '').trim();
      if (corpo) partes.push(corpo);
    }
    const unido = partes.join('\n').trim();
    if (!unido) return '';
    return unido.length > maxChars ? `${unido.slice(0, maxChars - 1)}…` : unido;
  } catch {
    return '';
  }
}

export function montarGuiaLinguagem(cfg, { raiz = '', arquivos = [], linguagem = '', maxChars = 1150 } = {}) {
  if (cfg?.local?.guiaLinguagem === false && !linguagem) return '';
  const dir = raiz || cfg?.raiz || '';
  const langs = linguagem
    ? [normalizarLinguagem(linguagem)].filter(Boolean)
    : detectarLinguagens({ raiz: dir, arquivos });
  if (!langs.length) return '';

  const blocos = [];
  const tetoPorLang = Math.floor(maxChars / langs.length);
  for (const lang of langs) {
    const base = lerCartaoBase(lang);
    const fatos = fatosDoProjeto(dir, lang);
    const nota = notaDeLinguagem(cfg, lang, Math.min(360, Math.floor(tetoPorLang * 0.35)));
    const partes = [
      base,
      fatos.length ? fatos.join('\n') : '',
      nota ? `Notas do usuário (${lang}):\n${nota}` : '',
    ].filter(Boolean);
    let texto = partes.join('\n');
    if (texto.length > tetoPorLang) texto = `${texto.slice(0, tetoPorLang - 1)}…`;
    if (texto) blocos.push(texto);
  }
  return blocos.join('\n\n');
}
