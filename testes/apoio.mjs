import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { lerConfig, normalizar } from '../nucleo/config.mjs';

// Casa e vault temporários: teste nunca lê nem grava no Obsidian de verdade.
const CASA_TESTE = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-casa-'));
process.env.KIT_CASA = CASA_TESTE;
// A suíte também roda dentro do hook de Stop, que tem o projeto da sessão aqui: o hook testado leria ele, não o projeto temporário.
delete process.env.CLAUDE_PROJECT_DIR;
// Nem sai para a internet: quem testa a pesquisa passa um fetch de mentira.
process.env.KIT_SEM_INTERNET = '1';
// O build deixa a saída no TEMP: aqui ela some junto com a casa.
process.env.TEMP = process.env.TMP = process.env.TMPDIR = CASA_TESTE;
process.on('exit', () => { try { fs.rmSync(CASA_TESTE, { recursive: true, force: true, maxRetries: 3 }); } catch { /* limpeza best-effort no exit */ } });

export const TASK = `### T-012: Validar CFOP na emissão
- [ ] Concluída
- TIPO: api · DEP: nenhuma · RISCO: fiscal
- OBJ: rejeitar CFOP incompatível com UF antes do envio
- LIB: nenhuma
- ARQ: src/cfop.mjs (novo) · tests/cfop.test.mjs (novo, teste)
- LER: src/grande.mjs:400-480 · src/cte.mjs
- CONTRATO:
  \`\`\`js
  export function validarCfop(cfop, ufOrig, ufDest) // string
  \`\`\`
- PADRÃO: copiar estilo de src/cte.mjs
- FAZER: 1) primeiro dígito x UF 2) devolver mensagem ou vazio
- TESTES: 5353 SP SP vazio · 5353 SP RJ erro · vazio erro
- NUNCA: mudar emitir (AR-01)
- PRONTO: \`npm test\` verde
`;

export function projeto({ config = {}, arquivos = {}, git = false } = {}) {
  const raiz = normalizar(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'))));
  const cofre = normalizar(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-vault-'))));
  const padrao = {
    '.kit/config.json': JSON.stringify({ docsDir: 'docs', comandos: { test: 'npm test', build: 'npm run build' }, obsidian: { vault: cofre, projeto: 'Loja' }, ...config }),
    'docs/planos/cfop.md': `# Plano CFOP\n\n## Sprint 1\n\n${TASK}`,
    'docs/CONSTITUTION.md': '- AR-01: emitir não muda sem aprovação\n- SE-02: outra regra\n',
    'src/cte.mjs': 'export function emitir(cte) {\n  return cte;\n}\n',
    'src/grande.mjs': Array.from({ length: 900 }, (_, i) => (i % 50 === 9 ? `export function f${i}() {}` : `// linha ${i + 1}`)).join('\n'),
    'src/outro.mjs': 'export const x = 1;\n',
    '.env': 'SEGREDO=1\n',
  };
  for (const [f, t] of Object.entries({ ...padrao, ...arquivos })) {
    if (t === null) continue;
    fs.mkdirSync(path.dirname(path.join(raiz, f)), { recursive: true });
    fs.writeFileSync(path.join(raiz, f), t);
  }
  if (git) {
    const g = (...a) => execFileSync('git', ['-C', raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', windowsHide: true });
    g('init', '-q', '-b', 'main');
    g('add', 'src', 'docs', '.kit/config.json');
    g('commit', '-qm', 'init');
  }
  const nota = (rel, texto) => {
    fs.mkdirSync(path.dirname(path.join(cofre, rel)), { recursive: true });
    fs.writeFileSync(path.join(cofre, rel), texto);
  };
  return { raiz, cofre, nota, cfg: lerConfig(raiz), fim: () => [raiz, cofre].forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 })) };
}

// Ollama de mentira: devolve as respostas em ordem e guarda o que foi pedido.
export function mockOllama(respostas) {
  let i = 0;
  const chamadas = [];
  const fetchFn = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    chamadas.push({ url, body });
    const resp = respostas[i++];
    if (!resp) throw new Error('sem resposta mockada');
    if (typeof resp === 'function') return resp(body, chamadas.length);
    return {
      ok: true,
      status: 200,
      async json() { return resp; },
      async text() { return JSON.stringify(resp); },
    };
  };
  return { fetchFn, chamadas };
}

// O kit não tem dependências: os testes de TypeScript usam o que a máquina já tem (global ou do VS Code). Sem nenhum, são pulados.
export function acharTypeScript() {
  const pastas = [process.env.KIT_TS, process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', 'typescript'), '/usr/lib/node_modules/typescript', '/usr/local/lib/node_modules/typescript'];
  for (const base of [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code'), '/usr/share/code']) {
    if (!base || !fs.existsSync(base)) continue;
    const versoes = ['.', ...fs.readdirSync(base)];
    pastas.push(...versoes.map((v) => path.join(base, v, 'resources', 'app', 'extensions', 'node_modules', 'typescript')));
  }
  return pastas.find((p) => {
    try { return p && typeof createRequire(path.join(p, 'x.js'))(p).createProgram === 'function'; } catch { return false; }
  }) || '';
}

// Faz require('typescript') funcionar no projeto temporário sem criar link para a pasta de verdade.
export const arquivosDoTs = (pasta) => ({
  'node_modules/typescript/package.json': '{"name":"typescript","main":"index.js"}',
  'node_modules/typescript/index.js': `module.exports = require(${JSON.stringify(pasta)});\n`,
  'package.json': '{"type":"module"}',
  'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'es2022', module: 'nodenext', moduleResolution: 'nodenext', strict: true, noEmit: true, noUnusedLocals: true, types: [], experimentalDecorators: true }, include: ['src', 'tests'] }),
});
