// Suíte de prova para benchmark de modelos locais no Ollama usando o próprio executor e travas do kit.
// Cada caso cria um projeto temporário isolado e confere o resultado de forma determinística (testes reais ou citações reais).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { lerConfig, normalizar, PADRAO } from './config.mjs';
import { executarLocal, montarPedidoLocal } from './local.mjs';

function acharTypeScript() {
  const pastas = [
    process.env.KIT_TS,
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', 'typescript'),
    '/usr/lib/node_modules/typescript',
    '/usr/local/lib/node_modules/typescript',
  ];
  for (const base of [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code'),
    '/usr/share/code',
  ]) {
    if (!base || !fs.existsSync(base)) continue;
    try {
      for (const v of ['.', ...fs.readdirSync(base)]) {
        pastas.push(path.join(base, v, 'resources', 'app', 'extensions', 'node_modules', 'typescript'));
      }
    } catch { /* pasta sem permissão */ }
  }
  return pastas.find((p) => {
    try { return p && typeof createRequire(path.join(p, 'x.js'))(p).createProgram === 'function'; } catch { return false; }
  }) || '';
}

const arquivosTs = (pasta) => (pasta ? {
  'node_modules/typescript/package.json': '{"name":"typescript","main":"index.js"}',
  'node_modules/typescript/index.js': `module.exports = require(${JSON.stringify(pasta)});\n`,
  'package.json': '{"type":"module"}',
  'tsconfig.json': JSON.stringify({
    compilerOptions: { target: 'es2022', module: 'nodenext', moduleResolution: 'nodenext', strict: true, noEmit: true, types: [] },
    include: ['src', 'tests'],
  }),
} : { 'package.json': '{"type":"module"}' });

function rodarTesteNode(raiz, arquivoTeste) {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--test', arquivoTeste], { cwd: raiz, env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  const saida = `${r.stdout || ''}${r.stderr ? `\n${r.stderr}` : ''}`.trim();
  return { passou: r.status === 0, saida };
}

export const CASOS_BENCHMARK = [
  {
    id: 'validacao-cfop',
    titulo: 'Criar módulo com regras de domínio e exceções (CFOP x UF)',
    agente: 'programador',
    taskId: 'T-001',
    instrucao: 'Implemente normalizarCfop e validarCfop em src/cfop.mjs conforme o CONTRATO e FAZER, garantindo todos os casos de tests/cfop.test.mjs.',
    arquivos: {
      'docs/planos/benchmark.md': `# Benchmark\n\n## Sprint 1\n\n### T-001: Validar CFOP e UF\n- [ ] Concluída\n- TIPO: regra · DEP: nenhuma · RISCO: fiscal\n- OBJ: normalizar CFOP e validar compatibilidade com UF de origem e destino\n- LIB: nenhuma\n- ARQ: src/cfop.mjs (novo) · tests/cfop.test.mjs (teste)\n- LER: tests/cfop.test.mjs\n- CONTRATO:\n  \`\`\`js\n  export function normalizarCfop(valor) // string de 4 dígitos; lança Error se inválido\n  export function validarCfop(cfop, ufOrig, ufDest) // string vazia se válido, ou mensagem de erro\n  \`\`\`\n- PADRÃO: ESM puro sem dependências\n- FAZER:\n  1) normalizarCfop(valor): aceita string/número, remove espaços, pontos e hífens; se não restarem exatamente 4 dígitos, lança Error('CFOP inválido').\n  2) validarCfop(cfop, ufOrig, ufDest): tenta normalizarCfop; se falhar devolve mensagem não vazia; exige ufOrig e ufDest com 2 letras (ignora maiúsculas/minúsculas e espaços). Mesma UF exige 1º dígito 1 ou 5; UFs diferentes exigem 1º dígito 2 ou 6. Devolve '' quando compatível ou mensagem de erro.\n- TESTES: 5.102 normaliza para 5102 · inválido lança erro · mesma UF aceita 5102 e rejeita 6102 · UF diferente aceita 6102 e rejeita 5102 · UF inválida rejeita\n- NUNCA: alterar tests/cfop.test.mjs\n- PRONTO: \`node --test tests/cfop.test.mjs\` verde\n`,
      'tests/cfop.test.mjs': `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { normalizarCfop, validarCfop } from '../src/cfop.mjs';\n\ntest('normalizarCfop limpa pontuação e espaços', () => {\n  assert.equal(normalizarCfop(' 5.102 '), '5102');\n  assert.equal(normalizarCfop('6-102'), '6102');\n  assert.equal(normalizarCfop(5353), '5353');\n});\n\ntest('normalizarCfop lança erro em formato inválido', () => {\n  assert.throws(() => normalizarCfop(''), /CFOP/i);\n  assert.throws(() => normalizarCfop('510'), /CFOP/i);\n  assert.throws(() => normalizarCfop('51A2'), /CFOP/i);\n});\n\ntest('validarCfop mesma UF aceita 1xxx e 5xxx e rejeita 2xxx e 6xxx', () => {\n  assert.equal(validarCfop('5.102', 'sp', 'SP'), '');\n  assert.equal(validarCfop('1102', 'MG', 'mg'), '');\n  assert.notEqual(validarCfop('6102', 'SP', 'SP'), '');\n  assert.notEqual(validarCfop('2102', 'SP', 'SP'), '');\n});\n\ntest('validarCfop UFs diferentes aceita 2xxx e 6xxx e rejeita 1xxx e 5xxx', () => {\n  assert.equal(validarCfop('6102', 'SP', 'RJ'), '');\n  assert.equal(validarCfop('2102', 'PR', 'SC'), '');\n  assert.notEqual(validarCfop('5102', 'SP', 'RJ'), '');\n  assert.notEqual(validarCfop('1102', 'SP', 'RJ'), '');\n});\n\ntest('validarCfop rejeita CFOP ou UF inválidos sem lançar exceção', () => {\n  assert.notEqual(validarCfop('abc', 'SP', 'SP'), '');\n  assert.notEqual(validarCfop('5102', 'S', 'SP'), '');\n  assert.notEqual(validarCfop('5102', 'SP', '12'), '');\n});\n`,
    },
    verificar(raiz) {
      const r = rodarTesteNode(raiz, 'tests/cfop.test.mjs');
      return r.passou ? { passou: true, motivo: '' } : { passou: false, motivo: resumoFalha(r.saida) };
    },
  },
  {
    id: 'edicao-cirurgica',
    titulo: 'Editar função específica em arquivo existente sem quebrar vizinha',
    agente: 'programador',
    taskId: 'T-002',
    instrucao: 'Corrija apenas aplicarDesconto em src/desconto.mjs (sem tocar em calcularFrete): rejeite subtotal negativo com Error, aplique teto máximo de 30% somando cupom + VIP e arredonde para 2 casas decimais.',
    arquivos: {
      'docs/planos/benchmark.md': `# Benchmark\n\n## Sprint 1\n\n### T-002: Corrigir teto e arredondamento de desconto\n- [ ] Concluída\n- TIPO: correcao · DEP: nenhuma · RISCO: medio\n- OBJ: corrigir aplicarDesconto sem alterar calcularFrete\n- LIB: nenhuma\n- ARQ: src/desconto.mjs · tests/desconto.test.mjs (teste)\n- LER: src/desconto.mjs · tests/desconto.test.mjs\n- CONTRATO:\n  \`\`\`js\n  export function calcularFrete(pesoKg, uf) // não alterar\n  export function aplicarDesconto(subtotal, cupom = '', clienteVip = false) // number\n  \`\`\`\n- PADRÃO: manter indentação de 4 espaços de src/desconto.mjs\n- FAZER:\n  1) Em aplicarDesconto: se subtotal < 0 ou !Number.isFinite(subtotal), lançar Error('Subtotal inválido').\n  2) Cupom 'DESC10' dá 10%, 'DESC25' dá 25% (ignorar maiúsculas/espaços); clienteVip soma +10%. Limitar desconto total a no máximo 30%.\n  3) Retornar valor final arredondado em 2 casas decimais: Math.round(final * 100) / 100.\n- TESTES: DESC25 + VIP limita em 30% · subtotal negativo lança erro · arredonda 33.335 corretamente · calcularFrete continua intacto\n- NUNCA: modificar calcularFrete\n- PRONTO: \`node --test tests/desconto.test.mjs\` verde\n`,
      'src/desconto.mjs': `export function calcularFrete(pesoKg, uf) {\n    if (pesoKg <= 0) {\n        return 0;\n    }\n    const base = String(uf || '').toUpperCase() === 'SP' ? 12 : 25;\n    return Math.round((base + pesoKg * 2.5) * 100) / 100;\n}\n\nexport function aplicarDesconto(subtotal, cupom = '', clienteVip = false) {\n    let pct = 0;\n    if (cupom === 'DESC10') {\n        pct += 0.1;\n    }\n    if (cupom === 'DESC25') {\n        pct += 0.25;\n    }\n    if (clienteVip) {\n        pct += 0.1;\n    }\n    return subtotal * (1 - pct);\n}\n`,
      'tests/desconto.test.mjs': `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { aplicarDesconto, calcularFrete } from '../src/desconto.mjs';\n\ntest('calcularFrete permanece intacto', () => {\n  assert.equal(calcularFrete(0, 'SP'), 0);\n  assert.equal(calcularFrete(2, 'SP'), 17);\n  assert.equal(calcularFrete(2, 'RJ'), 30);\n});\n\ntest('aplicarDesconto limita soma de cupom + VIP a 30%', () => {\n  assert.equal(aplicarDesconto(200, 'DESC25', true), 140);\n  assert.equal(aplicarDesconto(100, ' desc10 ', true), 80);\n  assert.equal(aplicarDesconto(100, '', false), 100);\n});\n\ntest('aplicarDesconto arredonda para 2 casas e rejeita subtotal inválido', () => {\n  assert.equal(aplicarDesconto(99.99, 'DESC10', false), 89.99);\n  assert.equal(aplicarDesconto(33.33, 'DESC25', false), 25);\n  assert.throws(() => aplicarDesconto(-1, 'DESC10', false), /subtotal/i);\n  assert.throws(() => aplicarDesconto(Number.NaN), /subtotal/i);\n});\n`,
    },
    verificar(raiz) {
      const r = rodarTesteNode(raiz, 'tests/desconto.test.mjs');
      return r.passou ? { passou: true, motivo: '' } : { passou: false, motivo: resumoFalha(r.saida) };
    },
  },
  {
    id: 'cache-lru',
    titulo: 'Implementar classe CacheLru com construtor, ordem LRU e TTL',
    agente: 'programador',
    taskId: 'T-003',
    instrucao: 'Implemente a classe CacheLru em src/cache.mjs conforme o CONTRATO e FAZER para passar todos os testes de tests/cache.test.mjs.',
    arquivos: {
      'docs/planos/benchmark.md': `# Benchmark\n\n## Sprint 1\n\n### T-003: Cache LRU com TTL\n- [ ] Concluída\n- TIPO: algoritmo · DEP: nenhuma · RISCO: medio\n- OBJ: implementar cache em memória com limite LRU e expiração por TTL\n- LIB: nenhuma\n- ARQ: src/cache.mjs (novo) · tests/cache.test.mjs (teste)\n- LER: tests/cache.test.mjs\n- CONTRATO:\n  \`\`\`js\n  export class CacheLru {\n    constructor(limite, ttlMs = 0)\n    definir(chave, valor, agora = Date.now())\n    obter(chave, agora = Date.now())\n    tamanho()\n  }\n  \`\`\`\n- PADRÃO: usar Map mantendo ordem de uso\n- FAZER:\n  1) constructor(limite, ttlMs = 0): exige limite inteiro >= 1 (senão lança Error) e ttlMs >= 0; guarda limite, ttlMs e Map interno.\n  2) definir(chave, valor, agora = Date.now()): se chave já existe, remove antes para atualizar posição como mais recente; grava { valor, expiraEm: ttlMs > 0 ? agora + ttlMs : 0 }; se exceder limite, remove a chave mais antiga do Map.\n  3) obter(chave, agora = Date.now()): se não existe retorna undefined; se expiraEm > 0 && agora >= expiraEm remove e retorna undefined; senão move a chave para mais recente e retorna valor.\n  4) tamanho(): devolve a quantidade atual de entradas no Map.\n- TESTES: evicção LRU após obter · atualização de chave existente não duplica · expiração por TTL · limite inválido lança erro\n- NUNCA: usar timers (setTimeout/setInterval)\n- PRONTO: \`node --test tests/cache.test.mjs\` verde\n`,
      'tests/cache.test.mjs': `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { CacheLru } from '../src/cache.mjs';\n\ntest('CacheLru valida limite no construtor', () => {\n  assert.throws(() => new CacheLru(0));\n  assert.throws(() => new CacheLru(-2));\n  assert.throws(() => new CacheLru(1.5));\n});\n\ntest('CacheLru remove o item menos recentemente usado após obter', () => {\n  const c = new CacheLru(2);\n  c.definir('a', 1, 100);\n  c.definir('b', 2, 100);\n  assert.equal(c.obter('a', 101), 1); // 'a' passa a ser o mais recente\n  c.definir('c', 3, 102); // deve remover 'b'\n  assert.equal(c.obter('b', 103), undefined);\n  assert.equal(c.obter('a', 103), 1);\n  assert.equal(c.obter('c', 103), 3);\n  assert.equal(c.tamanho(), 2);\n});\n\ntest('CacheLru atualiza chave existente sem perder outras', () => {\n  const c = new CacheLru(2);\n  c.definir('a', 1, 100);\n  c.definir('b', 2, 100);\n  c.definir('a', 10, 105);\n  c.definir('c', 3, 110); // deve remover 'b'\n  assert.equal(c.obter('a', 111), 10);\n  assert.equal(c.obter('b', 111), undefined);\n  assert.equal(c.obter('c', 111), 3);\n});\n\ntest('CacheLru expira itens por TTL', () => {\n  const c = new CacheLru(2, 50);\n  c.definir('x', 'ok', 1000);\n  assert.equal(c.obter('x', 1049), 'ok');\n  assert.equal(c.obter('x', 1050), undefined);\n  assert.equal(c.tamanho(), 0);\n});\n`,
    },
    verificar(raiz) {
      const r = rodarTesteNode(raiz, 'tests/cache.test.mjs');
      return r.passou ? { passou: true, motivo: '' } : { passou: false, motivo: resumoFalha(r.saida) };
    },
  },
  {
    id: 'parser-faixas',
    titulo: 'Parser de faixas numéricas com ordenação, deduplicação e validação',
    agente: 'programador',
    taskId: 'T-004',
    instrucao: 'Implemente parsearFaixas(texto) em src/faixas.mjs conforme o CONTRATO e FAZER para passar todos os testes de tests/faixas.test.mjs.',
    arquivos: {
      'docs/planos/benchmark.md': `# Benchmark\n\n## Sprint 1\n\n### T-004: Parser de faixas numéricas\n- [ ] Concluída\n- TIPO: algoritmo · DEP: nenhuma · RISCO: medio\n- OBJ: converter texto de faixas (ex.: "1-3, 5, 2-4") em lista ordenada de inteiros positivos sem duplicatas\n- LIB: nenhuma\n- ARQ: src/faixas.mjs (novo) · tests/faixas.test.mjs (teste)\n- LER: tests/faixas.test.mjs\n- CONTRATO:\n  \`\`\`js\n  export function parsearFaixas(texto) // number[]\n  \`\`\`\n- PADRÃO: ESM puro\n- FAZER:\n  1) String vazia ou só espaços retorna [].\n  2) Divide por vírgula e ignora trechos vazios (ex.: "1, , 3" → [1, 3]).\n  3) Cada trecho deve ser um inteiro positivo ("5") ou um intervalo "inicio-fim" de inteiros positivos com inicio <= fim (aceita espaços em volta do hífen).\n  4) Lança Error para número <= 0, texto não numérico, intervalo invertido ("5-2") ou formato com mais de um hífen ("1-2-3").\n  5) Retorna array de números ordenados em ordem crescente e sem repetição.\n- TESTES: faixas sobrepostas · espaços e vírgulas extras · vazio retorna [] · 0, negativo, texto e invertido lançam Error\n- NUNCA: retornar NaN ou strings\n- PRONTO: \`node --test tests/faixas.test.mjs\` verde\n`,
      'tests/faixas.test.mjs': `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { parsearFaixas } from '../src/faixas.mjs';\n\ntest('parsearFaixas expande, deduplica e ordena', () => {\n  assert.deepEqual(parsearFaixas('1-3, 5, 2-4, 10'), [1, 2, 3, 4, 5, 10]);\n  assert.deepEqual(parsearFaixas(' 8 - 10 , 2 , 2 '), [2, 8, 9, 10]);\n  assert.deepEqual(parsearFaixas('1, , 3,'), [1, 3]);\n  assert.deepEqual(parsearFaixas('   '), []);\n  assert.deepEqual(parsearFaixas(''), []);\n});\n\ntest('parsearFaixas rejeita entradas inválidas com Error', () => {\n  for (const ruim of ['0', '-1', '5-2', 'abc', '1-2-3', '1-abc', '2.5']) {\n    assert.throws(() => parsearFaixas(ruim), Error, \`esperava erro para "\${ruim}"\`);\n  }\n});\n`,
    },
    verificar(raiz) {
      const r = rodarTesteNode(raiz, 'tests/faixas.test.mjs');
      return r.passou ? { passou: true, motivo: '' } : { passou: false, motivo: resumoFalha(r.saida) };
    },
  },
  {
    id: 'leitor-localizacao',
    titulo: 'Localizar regra e chamador exatos no projeto sem inventar arquivo',
    agente: 'leitor',
    taskId: '',
    instrucao: 'Onde está implementada a regra que bloqueia venda sem saldo de estoque e qual função chama essa validação ao confirmar um pedido?',
    arquivos: {
      'docs/planos/benchmark.md': '# Benchmark\n',
      'src/rotas.mjs': `import { confirmarPedido } from './pedidos.mjs';\n\nexport function rotaConfirmar(req) {\n  return confirmarPedido(req.pedido, req.estoque);\n}\n`,
      'src/impostos.mjs': `export function calcularIcms(valor, aliquota) {\n  return Math.round(valor * aliquota * 100) / 100;\n}\n`,
      'src/estoque.mjs': `export function consultarSaldo(estoque, sku) {\n  return Number(estoque[sku] || 0);\n}\n\nexport function bloquearVendaSemSaldo(estoque, itens) {\n  for (const item of itens) {\n    if (consultarSaldo(estoque, item.sku) < item.qtd) {\n      throw new Error(\`Saldo insuficiente para \${item.sku}\`);\n    }\n  }\n}\n`,
      'src/pedidos.mjs': `import { bloquearVendaSemSaldo } from './estoque.mjs';\nimport { calcularIcms } from './impostos.mjs';\n\nexport function confirmarPedido(pedido, estoque) {\n  bloquearVendaSemSaldo(estoque, pedido.itens);\n  const imposto = calcularIcms(pedido.total, 0.18);\n  return { ...pedido, imposto, status: 'CONFIRMADO' };\n}\n`,
    },
    verificar(_raiz, resposta) {
      const txt = String(resposta || '');
      if (!/^\s*ACHADO\b/im.test(txt)) return { passou: false, motivo: 'não retornou ACHADO' };
      const faltam = ['src/estoque.mjs', 'bloquearVendaSemSaldo', 'src/pedidos.mjs', 'confirmarPedido'].filter((t) => !txt.includes(t));
      if (faltam.length) return { passou: false, motivo: `faltou citar: ${faltam.join(', ')}` };
      return { passou: true, motivo: '' };
    },
  },
];

export function resumoFalha(saida) {
  const limpa = String(saida || '').replace(/\x1b\[[\d;]*[A-Za-z]/g, '');
  const linhas = limpa.split(/\r?\n/);
  const teste = linhas.map((l) => l.match(/^\s*(?:not ok \d+ - |✖ )(.+?)(?:\s*\([\d.]+ms\))?$/)?.[1]?.trim()).find(Boolean) || '';
  const ehRuidoStack = (s) => /^(node:internal\/|at\s|file:\/\/\/|\^+$|\d+\s*\|)/.test(s);
  const erroExplicito = linhas.map((l) => l.trim()).find((l) => /^(?:AssertionError|SyntaxError|ReferenceError|TypeError|RangeError|Error\s*\[ERR_|Missing expected exception|Expected values to be)/i.test(l) && !ehRuidoStack(l)) || '';
  let erro = erroExplicito;
  if (!erro) {
    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i].trim();
      if (/^error:\s*\|-?$/.test(l)) {
        const prox = linhas.slice(i + 1).map((x) => x.trim()).find((x) => x && x !== '...' && !/^(code|name|operator|stack):/.test(x) && !ehRuidoStack(x));
        if (prox) { erro = prox; break; }
      }
      const inline = l.match(/^error:\s*['"]?(.+?)['"]?$/);
      if (inline && !/subtestsFailed|testCodeFailure/.test(inline[1]) && !ehRuidoStack(inline[1])) { erro = inline[1]; break; }
    }
  }
  const fallback = linhas.map((l) => l.trim()).find((l) => l && !ehRuidoStack(l) && !/^(TAP version|\d+\.\.\d+|# |ℹ |✔ |ok \d+|not ok \d+|---|\.\.\.|duration_ms:|type:|location:|failureType:|code:|name:)/.test(l));
  const msg = erro || fallback || 'teste falhou';
  const junto = teste && !msg.includes(teste) ? `${teste}: ${msg}` : msg;
  return junto.slice(0, 220);
}

function criarProjetoCaso(caso, { localCfg, tsPasta }) {
  const raiz = normalizar(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `kit-bench-${caso.id}-`))));
  const cofre = normalizar(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-bench-vault-'))));
  const arquivos = {
    ...arquivosTs(tsPasta),
    '.kit/config.json': JSON.stringify({
      docsDir: 'docs',
      comandos: { test: 'npm test' },
      obsidian: { vault: cofre, projeto: `bench-${caso.id}` },
      local: localCfg,
    }, null, 2),
    'docs/CONSTITUTION.md': '- AR-01: manter funções existentes intactas quando não estiverem no pedido\n',
    ...caso.arquivos,
  };
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const abs = path.join(raiz, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, conteudo, 'utf8');
  }
  return {
    raiz,
    cfg: lerConfig(raiz),
    limpar: () => {
      for (const d of [raiz, cofre]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

export async function rodarBenchmark({
  modelos = [],
  url = PADRAO.local.url,
  casos = null,
  rodadas = 1,
  contexto = PADRAO.local.contexto,
  pensar = undefined,
  fallback = '',
  fallbackAoFalhar = false,
  tentativas = 1,
  opcoes = {},
  maxPassos = PADRAO.local.maxPassos,
  timeoutMs = PADRAO.local.timeoutMs,
  fetchFn = undefined,
  log = () => {},
} = {}) {
  const listaModelos = modelos.length ? modelos : [PADRAO.local.modelo];
  const selecionados = casos?.length
    ? CASOS_BENCHMARK.filter((c) => casos.includes(c.id))
    : CASOS_BENCHMARK;
  if (!selecionados.length) throw new Error(`nenhum caso encontrado. Disponíveis: ${CASOS_BENCHMARK.map((c) => c.id).join(', ')}`);
  const nRodadas = Math.max(1, Number(rodadas) || 1);
  const tsPasta = acharTypeScript();

  // Isola ~/.kit-agentes durante o benchmark para não sujar custo.jsonl nem melhorias.jsonl do usuário.
  const casaAntes = process.env.KIT_CASA;
  const casaTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-bench-casa-'));
  process.env.KIT_CASA = casaTemp;

  const resultados = [];
  try {
    for (const modelo of listaModelos) {
      log(`\n=== Modelo: ${modelo} ===`);
      for (let rodada = 1; rodada <= nRodadas; rodada++) {
        for (const caso of selecionados) {
          const localCfg = {
            ...PADRAO.local,
            ativo: true,
            url,
            modelo,
            fallback,
            fallbackAoFalhar,
            tentativas,
            contexto,
            maxPassos,
            timeoutMs,
            ...(pensar !== undefined ? { pensar } : {}),
            opcoes,
          };
          const proj = criarProjetoCaso(caso, { localCfg, tsPasta });
          const inicio = Date.now();
          let passou = false;
          let motivo = '';
          let exec = null;
          try {
            const pedido = montarPedidoLocal({ task: caso.taskId, instrucao: caso.instrucao });
            exec = await executarLocal({
              cfg: proj.cfg,
              agente: caso.agente,
              pedido,
              modelo,
              ...(typeof pensar === 'boolean' ? { pensar } : {}),
              tentativas,
              fallbackAoFalhar,
              ...(fetchFn ? { fetchFn } : {}),
              log: () => {},
            });
            const ver = caso.verificar(proj.raiz, exec.resposta);
            passou = ver.passou;
            motivo = ver.motivo;
          } catch (e) {
            passou = false;
            motivo = `erro: ${e.message.slice(0, 140)}`;
          } finally {
            proj.limpar();
          }
          const duracaoMs = exec?.duracaoMs ?? (Date.now() - inicio);
          const item = {
            modelo,
            rodada,
            caso: caso.id,
            agente: caso.agente,
            passou,
            motivo,
            duracaoMs,
            passos: exec?.passos ?? 0,
            tentativas: exec?.tentativas ?? 1,
            usouFallback: Boolean(exec?.usouFallback),
            modeloFinal: exec?.modelo || modelo,
            tokPorSeg: exec?.tokPorSeg ?? null,
            picoContexto: exec?.picoContexto ?? 0,
          };
          resultados.push(item);
          const seg = (duracaoMs / 1000).toFixed(1);
          const extra = [
            item.tokPorSeg ? `${item.tokPorSeg} tok/s` : '',
            item.tentativas > 1 ? `${item.tentativas} tent.` : '',
            item.usouFallback ? `fb:${item.modeloFinal}` : '',
          ].filter(Boolean).join(' · ');
          log(`  [${passou ? 'OK' : 'FALHA'}] ${caso.id}${nRodadas > 1 ? ` (r${rodada})` : ''} · ${seg}s · ${item.passos} passo(s)${extra ? ` · ${extra}` : ''}${motivo ? ` → ${motivo}` : ''}`);
        }
      }
    }
  } finally {
    if (casaAntes === undefined) delete process.env.KIT_CASA;
    else process.env.KIT_CASA = casaAntes;
    fs.rmSync(casaTemp, { recursive: true, force: true, maxRetries: 3 });
  }

  const resumoModelos = listaModelos.map((modelo) => {
    const itens = resultados.filter((r) => r.modelo === modelo);
    const acertos = itens.filter((r) => r.passou).length;
    const total = itens.length;
    const tempoTotalMs = itens.reduce((s, r) => s + r.duracaoMs, 0);
    const vel = itens.map((r) => r.tokPorSeg).filter((v) => v !== null);
    const passosMedios = total ? +(itens.reduce((s, r) => s + r.passos, 0) / total).toFixed(1) : 0;
    const picoContexto = itens.reduce((m, r) => Math.max(m, r.picoContexto), 0);
    return {
      modelo,
      acertos,
      total,
      taxa: total ? +((acertos / total) * 100).toFixed(1) : 0,
      tempoMedioSeg: total ? +(tempoTotalMs / total / 1000).toFixed(1) : 0,
      tempoTotalSeg: +(tempoTotalMs / 1000).toFixed(1),
      tokPorSegMedio: vel.length ? +(vel.reduce((a, b) => a + b, 0) / vel.length).toFixed(1) : null,
      passosMedios,
      picoContexto,
      fallbacks: itens.filter((r) => r.usouFallback).length,
    };
  });

  return {
    quando: new Date().toISOString(),
    config: { url, rodadas: nRodadas, contexto, pensar, fallback, fallbackAoFalhar, tentativas, opcoes, comTypeScript: Boolean(tsPasta) },
    casos: selecionados.map((c) => ({ id: c.id, titulo: c.titulo, agente: c.agente })),
    resumoModelos,
    resultados,
  };
}

export function formatarBenchmark(rel) {
  const linhas = [
    'BENCHMARK LOCAL (verificação determinística por testes reais)',
    `Casos: ${rel.casos.length} · Rodadas: ${rel.config.rodadas} · Contexto: ${rel.config.contexto} · TypeScript: ${rel.config.comTypeScript ? 'sim' : 'não (modo conversa)'}`,
    '',
    'RESUMO POR MODELO',
  ];
  for (const m of rel.resumoModelos) {
    const partes = [
      `${m.modelo}: ${m.acertos}/${m.total} (${m.taxa}%)`,
      `média ${m.tempoMedioSeg}s (total ${m.tempoTotalSeg}s)`,
      m.tokPorSegMedio !== null ? `${m.tokPorSegMedio} tok/s` : '',
      `${m.passosMedios} passos/caso`,
      m.picoContexto ? `pico ${(m.picoContexto / 1000).toFixed(1)}k tok` : '',
      m.fallbacks ? `${m.fallbacks} fallback(s)` : '',
    ].filter(Boolean);
    linhas.push(`- ${partes.join(' · ')}`);
  }
  linhas.push('', 'POR CASO');
  for (const c of rel.casos) {
    const cols = rel.resumoModelos.map((m) => {
      const itens = rel.resultados.filter((r) => r.modelo === m.modelo && r.caso === c.id);
      const ok = itens.filter((r) => r.passou).length;
      const seg = (itens.reduce((s, r) => s + r.duracaoMs, 0) / Math.max(1, itens.length) / 1000).toFixed(1);
      if (itens.length === 1) return `${m.modelo}=${ok ? `OK (${seg}s)` : `FALHA (${itens[0].motivo})`}`;
      return `${m.modelo}=${ok}/${itens.length} (${seg}s)`;
    });
    linhas.push(`- ${c.id}: ${cols.join(' | ')}`);
  }
  return linhas.join('\n');
}
