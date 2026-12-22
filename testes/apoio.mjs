import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerConfig, normalizar } from '../nucleo/config.mjs';

// Casa e vault temporários: teste nunca lê nem grava no Obsidian de verdade.
const CASA_TESTE = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-casa-'));
process.env.KIT_CASA = CASA_TESTE;
// O build deixa a saída no TEMP: aqui ela some junto com a casa.
process.env.TEMP = process.env.TMP = process.env.TMPDIR = CASA_TESTE;
process.on('exit', () => fs.rmSync(CASA_TESTE, { recursive: true, force: true }));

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
    const g = (...a) => execFileSync('git', ['-C', raiz, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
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
