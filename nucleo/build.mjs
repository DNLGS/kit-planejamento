// Compila o projeto e guarda o resultado no estado. Sem comandos.build, acha o comando em Node, .NET e Delphi.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registrarAtividade } from './atividade.mjs';
import { ehTeste, mesmo, noCheckout } from './caminhos.mjs';
import { atualizar, textoDaTrava, travar } from './estado.mjs';
import { mascarar } from './seguranca.mjs';
import { guardarProva } from './vigia.mjs';

// Fora do projeto: o build do kit não troca o executável de produção nem suja o git.
const pastaSaida = (raiz) => path.join(os.tmpdir(), 'kit-build', `${path.basename(raiz)}-${createHash('sha1').update(raiz.toLowerCase()).digest('hex').slice(0, 8)}`);

export const logDoBuild = (raiz) => path.join(pastaSaida(raiz), 'build.log');
export const travaDoBuild = (raiz) => path.join(pastaSaida(raiz), 'build.lock');

// ProjectVersion mínimo do .dproj → pasta do Studio. Do XE6 ao Delphi 12.
const STUDIO = [[20.1, '23.0'], [19.3, '22.0'], [19, '21.0'], [18.5, '20.0'], [18.3, '19.0'], [18.1, '18.0'], [18, '17.0'], [17, '16.0'], [16, '15.0'], [15.4, '14.0']];

const PROPRIEDADE_MSBUILD = /^[\w.-]+$/;

function delphi(raiz, dproj, opcoes = {}) {
  const versao = Number(fs.readFileSync(path.join(raiz, dproj), 'utf8').match(/<ProjectVersion>([\d.]+)</)?.[1]);
  const pasta = STUDIO.find(([min]) => versao >= min)?.[1];
  const rsvars = pasta && path.join(process.env['ProgramFiles(x86)'] || '', 'Embarcadero', 'Studio', pasta, 'bin', 'rsvars.bat');
  if (!rsvars || !fs.existsSync(rsvars)) return null;
  const s = pastaSaida(raiz);
  const props = [];
  const config = String(opcoes.config || '').trim();
  const platform = String(opcoes.platform || '').trim();
  if (config) {
    if (!PROPRIEDADE_MSBUILD.test(config)) throw new Error(`config de build inválida: "${config}"`);
    props.push(`/p:Config=${config}`);
  }
  if (platform) {
    if (!PROPRIEDADE_MSBUILD.test(platform)) throw new Error(`platform de build inválida: "${platform}"`);
    props.push(`/p:Platform=${platform}`);
  }
  const extra = props.length ? ` ${props.join(' ')}` : '';
  return {
    comando: `call "${rsvars}" && MSBuild.exe "${dproj}" /t:Build${extra} /p:DCC_ExeOutput="${s}" /p:DCC_BplOutput="${s}" /p:DCC_DcpOutput="${s}" /p:DCC_DcuOutput="${s}\\dcu" /nologo /v:minimal`,
    // O MSBuild regrava o .res do projeto e os gerados de .rc: sem devolver os bytes, todo build viraria mudança no git.
    preservar: fs.readdirSync(raiz).filter((f) => /\.res$/i.test(f)).map((f) => path.join(raiz, f)),
  };
}

// Só a raiz do projeto, e só quando não há dúvida. Outro caso: comandos.build no .kit/config.json.
export function comandoBuild({ raiz, comandos, build } = {}, opcoes = {}) {
  if (comandos?.build?.trim()) return { comando: comandos.build.trim() };
  const nomes = fs.readdirSync(raiz);
  const unico = (re) => { const a = nomes.filter((f) => re.test(f)); return a.length === 1 ? a[0] : null; };
  const dproj = unico(/\.dproj$/i);
  if (dproj) return delphi(raiz, dproj, { config: opcoes.config || build?.config, platform: opcoes.platform || build?.platform });
  const net = unico(/\.slnx?$/i) || unico(/\.csproj$/i);
  if (net) return { comando: `dotnet build "${net}"` };
  if (nomes.includes('package.json')) {
    let scripts;
    try { ({ scripts } = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'))); } catch { return null; }
    const gestor = nomes.includes('pnpm-lock.yaml') ? 'pnpm' : nomes.includes('yarn.lock') ? 'yarn' : 'npm';
    if (scripts?.build) return { comando: `${gestor} run build` };
  }
  if (nomes.includes('go.mod')) return { comando: 'go build ./...' };
  if (nomes.includes('Cargo.toml')) return { comando: 'cargo build' };
  if (nomes.includes('pom.xml')) return { comando: 'mvn -q -DskipTests compile' };
  if (nomes.includes('build.gradle') || nomes.includes('build.gradle.kts')) {
    const wrapper = process.platform === 'win32'
      ? (nomes.includes('gradlew.bat') ? 'gradlew.bat' : 'gradle')
      : (nomes.includes('gradlew') ? './gradlew' : 'gradle');
    return { comando: `${wrapper} compileJava` };
  }
  return null;
}

// Edição de código (teste não entra no build) neste checkout, feita a partir de um instante.
export const editouDesde = (raiz, mapas, desde) => mapas.flatMap(Object.entries).some(([f, q]) => q >= desde && !ehTeste(f) && noCheckout(raiz, f));

// O que falta para o build valer como prova do código atual. Vazio = verde.
export function faltaBuild(cfg, e) {
  if (!comandoBuild(cfg)) return '';
  if (e.build?.status !== 'PASSOU') return `build não está verde (${e.build?.status || 'não rodou'}): rode kit compilar`;
  if (!mesmo(e.build.raiz, cfg.raiz)) return `build verde foi em ${e.build.raiz}: rode kit compilar aqui, já com tudo integrado`;
  return editouDesde(cfg.raiz, Object.values(e.semBuild), e.build.inicio) ? 'houve edição depois do último build: rode kit compilar' : '';
}

// Quando o build gera o artefato fora da pasta temporária (ex.: dotnet/MSBuild ou FPC/Lazarus), extrai o caminho da saída.
function artefatosDaSaida(texto, raiz) {
  const achados = [];
  for (const linha of String(texto || '').split(/\r?\n/)) {
    const msbuild = linha.match(/^\s*[^->\r\n]+?\s+->\s+(.+?\.(?:exe|dll|bpl|so|dylib|jar|war|apk|aab|msi|nupkg))\s*$/i);
    if (msbuild) { achados.push(msbuild[1].trim()); continue; }
    const fpc = linha.match(/^\s*Linking\s+(.+?)\s*$/i);
    if (fpc) {
      const alvo = fpc[1].trim().replace(/^["']|["']$/g, '');
      achados.push(path.isAbsolute(alvo) ? alvo : path.resolve(raiz, alvo));
    }
  }
  return [...new Set(achados)].slice(0, 10);
}

function relatorio({ status, comando, saida, texto, log, pasta, raiz }) {
  const linhas = texto.split(/\r?\n/);
  const erros = [...new Set(linhas.filter((l) => /\b(error|fatal|erro)\b/i.test(l)).map((l) => l.trim()))].slice(0, 40);
  const p = [`# Build: ${status}`, `Comando: \`${comando}\` (saída ${saida})\nLog inteiro: ${log}`];
  if (status === 'FALHOU') p.push(`## Erros\n${erros.join('\n') || 'nenhuma linha de erro reconhecida'}`, `## Fim da saída\n${texto.trim().slice(-2000)}`);
  const exes = status === 'PASSOU' ? fs.readdirSync(pasta).filter((f) => /\.(exe|dll|bpl)$/i.test(f)).map((f) => path.join(pasta, f)) : [];
  const gerados = exes.length ? exes : (status === 'PASSOU' ? artefatosDaSaida(texto, raiz) : []);
  if (gerados.length) p.push(`Gerado: ${gerados.join(', ')}`);
  return `${mascarar(p.join('\n\n'))}\n`;
}

// Vale também em pasta sem kit: aí só compila e responde, sem gravar estado.
export function compilar(cfg, { sessao, config, platform } = {}) {
  const { raiz } = cfg;
  const b = comandoBuild(cfg, { config, platform });
  if (!b) return { status: 'SEM COMANDO', texto: 'Não achei como compilar: preencha comandos.build em .kit/config.json.\n' };
  const pasta = pastaSaida(raiz);
  fs.mkdirSync(path.join(pasta, 'dcu'), { recursive: true });
  const trava = path.join(pasta, 'build.lock');
  const velha = 12 * 60e3;
  const soltar = travar(trava, { espera: 9 * 60e3, velha });
  if (!soltar) return { status: 'OCUPADO', texto: `Outra sessão está compilando${textoDaTrava(trava, velha)}\n` };
  try {
    // Sobra do build anterior não pode passar por resultado deste.
    for (const f of fs.readdirSync(pasta)) if (/\.(exe|dll|bpl)$/i.test(f)) fs.rmSync(path.join(pasta, f), { force: true });
    const res = (b.preservar || []).map((f) => [f, fs.readFileSync(f)]);
    const inicio = Date.now();
    registrarAtividade(cfg, { tipo: 'build', detalhe: `compilando ${b.comando}`, extra: { status: 'RODANDO' } });
    let r;
    try {
      r = spawnSync(b.comando, { cwd: raiz, shell: true, encoding: 'utf8', windowsHide: true, maxBuffer: 50e6, timeout: 9 * 60e3 });
    } finally {
      for (const [f, bytes] of res) if (!fs.existsSync(f) || !fs.readFileSync(f).equals(bytes)) fs.writeFileSync(f, bytes);
    }
    const status = r.status === 0 ? 'PASSOU' : 'FALHOU';
    const texto = `${r.stdout || ''}\n${r.stderr || ''}\n${r.error ? r.error.message : ''}`;
    const log = logDoBuild(raiz);
    fs.writeFileSync(log, mascarar(texto));
    // Guarda quando começou: edição feita durante o build não conta como compilada.
    if (cfg.ativo) atualizar(cfg.principal, (e) => { e.build = { status, inicio, raiz, comando: b.comando, sessao: sessao || null }; guardarProva(e, 'build', { status, inicio, raiz, comando: b.comando }); });
    registrarAtividade(cfg, { tipo: 'build', detalhe: `${status} (${Math.round((Date.now() - inicio) / 1000)}s)`, extra: { status, ms: Date.now() - inicio } });
    return { status, texto: relatorio({ status, comando: b.comando, saida: r.status ?? -1, texto, log, pasta, raiz }) };
  } finally {
    soltar();
  }
}
