import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { globais } from '../adaptadores/gerar.mjs';
import { enfileirar, filaEmUso, lerDoEscriba, lerFila, lerPendentes } from '../nucleo/aprendizados.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { encerrar, preparar, vincular } from '../nucleo/despacho.mjs';
import { lerEstado } from '../nucleo/estado.mjs';
import { ajustarLocal } from '../nucleo/local.mjs';
import { pastas } from '../nucleo/obsidian.mjs';
import { procurarDireto } from '../nucleo/procurar.mjs';
import { checarDiff } from '../nucleo/revisao-rapida.mjs';
import { executarBuildDireto, executarVerificacaoDireta } from '../nucleo/verificar.mjs';
import { projeto } from './apoio.mjs';

const CLI = path.resolve('cli.mjs');
const usar = (t, op) => { const p = projeto(op); t.after(p.fim); return p; };
const rodarCli = (cwd, ...a) => {
  const r = spawnSync(process.execPath, [CLI, ...a], { cwd, encoding: 'utf8', windowsHide: true });
  return { ...r, tudo: r.stdout + r.stderr };
};

test('construtor e verificador: bloqueados como subagente LLM e removidos dos agentes gerados', (t) => {
  const p = usar(t);
  for (const ia of ['claude', 'opencode', 'antigravity']) {
    const arqs = Object.keys(globais(ia));
    assert.equal(arqs.includes('agents/construtor.md'), false, ia);
    assert.equal(arqs.includes('agents/verificador.md'), false, ia);
    assert.equal(arqs.includes('agents/programador.md'), true, ia);
    assert.equal(arqs.includes('agents/leitor.md'), true, ia);
    assert.equal(arqs.includes('agents/escriba.md'), true, ia);

    const c = preparar({ cfg: p.cfg, agente: 'construtor', prompt: 'TASK: T-012\nCompile', ia, cli: 'kit' });
    assert.match(c.negar, /construtor não usa mais subagente LLM[\s\S]*kit compilar --task T-012/, ia);

    const v = preparar({ cfg: p.cfg, agente: 'verificador', prompt: 'TASK: T-012\nVerifique', ia, cli: 'kit' });
    assert.match(v.negar, /verificador não usa mais subagente LLM[\s\S]*kit verificar T-012/, ia);
  }
  assert.throws(() => ajustarLocal({}, p.cfg.local, 'construir', 'qwen3.5:9b'), /não usa mais LLM[\s\S]*kit compilar/);
  assert.throws(() => ajustarLocal({}, p.cfg.local, 'verificar', 'qwen3.5:9b'), /não usa mais LLM[\s\S]*kit verificar/);
});

test('compilar --task e verificar: rodam sem LLM e gravam prova e veredito no estado', (t) => {
  const p = usar(t, {
    config: {
      comandos: {
        test: 'npm test',
        lint: 'node -e "console.log(\'lint ok\')"',
        build: 'node -e "console.log(\'build ok\')"',
        coverage: 'node -e "console.log(\'All files | 82.5\')"',
      },
      coberturaMinima: 80,
    },
    arquivos: {
      'package.json': JSON.stringify({ name: 'p', scripts: { test: 'node -e "console.log(\'ok\')"' } }),
      'tests/cfop.test.mjs': 'import test from "node:test"; test("ok", () => {});\n',
    },
  });

  const bOk = rodarCli(p.raiz, 'compilar', '--task', 'T-012');
  assert.equal(bOk.status, 0, bOk.tudo);
  assert.match(bOk.stdout, /BUILD: PASSOU[\s\S]*VEREDITO: APROVADO/);
  assert.equal(lerEstado(p.raiz).vereditos['T-012']?.construtor?.veredito, 'APROVADO');
  assert.equal(lerEstado(p.raiz).build?.status, 'PASSOU');

  const vOk = rodarCli(p.raiz, 'verificar', 'T-012', '--cobertura');
  assert.equal(vOk.status, 0, vOk.tudo);
  assert.match(vOk.stdout, /SUITE: PASSOU/);
  assert.match(vOk.stdout, /LINT: ok/);
  assert.match(vOk.stdout, /COBERTURA: 82\.5% \(mínimo 80%\)/);
  assert.match(vOk.stdout, /VEREDITO: APROVADO/);
  assert.equal(lerEstado(p.raiz).vereditos['T-012']?.verificador?.veredito, 'APROVADO');
  assert.equal(lerEstado(p.raiz).rodadas['T-012'] || 0, 0);

  // Cobertura abaixo do mínimo reprova e conta rodada.
  const cfgAlto = { ...lerConfig(p.raiz), coberturaMinima: 95 };
  const vRuim = executarVerificacaoDireta(cfgAlto, { taskId: 'T-012', cobertura: true });
  assert.equal(vRuim.veredito, 'REPROVADO');
  assert.equal(lerEstado(p.raiz).vereditos['T-012']?.verificador?.veredito, 'REPROVADO');
  assert.equal(lerEstado(p.raiz).rodadas['T-012'], 1);

  // Build falhando por código reprova e conta rodada.
  const cfgBuildRuim = { ...lerConfig(p.raiz), comandos: { ...p.cfg.comandos, build: 'node -e "console.error(\'error TS1005\'); process.exit(1)"' } };
  const bRuim = executarBuildDireto(cfgBuildRuim, { taskId: 'T-012' });
  assert.equal(bRuim.veredito, 'REPROVADO');
  assert.equal(lerEstado(p.raiz).vereditos['T-012']?.construtor?.veredito, 'REPROVADO');
  assert.equal(lerEstado(p.raiz).rodadas['T-012'], 2);
});

test('leitor híbrido: trava busca objetiva sem procurar, libera após procurar, em consulta semântica e em arquivo grande', (t) => {
  const p = usar(t, {
    arquivos: {
      'src/frete.mjs': 'export function calcularFreteMg(valor) {\n  return valor + 18;\n}\n',
      'src/gigante.log': `${'linha de log grande\n'.repeat(2500)}`,
    },
  });

  // 1) Busca objetiva direta no subagente leitor LLM é bloqueada pelo gate.
  const bloq = preparar({ cfg: p.cfg, agente: 'leitor', prompt: 'Onde está calcularFreteMg?', ia: 'claude', cli: 'kit' });
  assert.match(bloq.negar, /leitor LLM bloqueado para busca objetiva[\s\S]*kit procurar/);

  // 2) `kit procurar` resolve sem LLM e grava recibo em estado.buscas.
  const cliRes = rodarCli(p.raiz, 'procurar', 'Onde está calcularFreteMg?');
  assert.equal(cliRes.status, 0, cliRes.tudo);
  assert.match(cliRes.stdout, /BUSCA EXATA: calcularFreteMg → 1 linha\(s\): src\/frete\.mjs:1/);
  assert.match(cliRes.stdout, /ONDE: src\/frete\.mjs:1-3/);
  assert.match(cliRes.stdout, /MODO: RESOLVIDO SEM LLM/);
  assert.equal(lerEstado(p.raiz).buscas.length, 1);

  // 3) Depois de `kit procurar`, se o orquestrador ainda precisar escalar ao leitor LLM, o gate libera e injeta a busca prévia.
  const escalado = preparar({ cfg: p.cfg, agente: 'leitor', prompt: 'Olhe melhor calcularFreteMg', ia: 'claude', cli: 'kit' });
  assert.equal(escalado.negar, undefined);
  assert.match(escalado.prompt, /# BUSCA PRÉVIA DO KIT/);
  assert.match(escalado.prompt, /src\/frete\.mjs/);

  // 4) Consulta semântica (resumo/fluxo) é liberada direto e já recebe prévia indexada.
  const sem = preparar({ cfg: p.cfg, agente: 'leitor', prompt: 'Resuma como funciona o fluxo de emissão do CT-e', ia: 'antigravity', cli: 'kit' });
  assert.equal(sem.negar, undefined);
  assert.match(sem.prompt, /# BUSCA PRÉVIA DO KIT/);

  // 5) Arquivo grande (>30 KB) em LER libera direto para o leitor LLM.
  const grande = preparar({ cfg: p.cfg, agente: 'leitor', prompt: 'LER: src/gigante.log\nExtraia os erros', ia: 'claude', cli: 'kit' });
  assert.equal(grande.negar, undefined);

  // 6) `procurarDireto` sinaliza ESCALAR PARA LEITOR LLM em consulta semântica.
  const dirSem = procurarDireto(p.cfg, { consulta: 'Explique a arquitetura do frete', registrarNoEstado: false });
  assert.equal(dirSem.precisaLlm, true);
  assert.match(dirSem.texto, /MODO: ESCALAR PARA LEITOR LLM/);
});

test('procurar: lê cada arquivo uma vez por busca e relê na busca seguinte', (t) => {
  const p = usar(t, {
    arquivos: {
      'src/frete.mjs': 'export function calcularFreteMg(valor) {\n  return valor + 18;\n}\n',
      'src/nota.mjs': "import { calcularFreteMg } from './frete.mjs';\nexport const total = (v) => calcularFreteMg(v);\n",
    },
  });
  const lidos = [];
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (...a) => {
    lidos.push(path.basename(String(a[0])));
    return original(...a);
  });
  const buscar = () => procurarDireto(p.cfg, { consulta: 'calcularFreteMg e totalGeral', registrarNoEstado: false }).texto;
  const vezes = (nome) => lidos.filter((l) => l === nome).length;

  assert.match(buscar(), /BUSCA EXATA: calcularFreteMg → 3 linha\(s\): src\/frete\.mjs:1, src\/nota\.mjs:1, src\/nota\.mjs:2/);
  assert.deepEqual([vezes('frete.mjs'), vezes('nota.mjs')], [1, 1]);

  // Nada fica guardado entre buscas: a seguinte vê o arquivo alterado.
  fs.appendFileSync(path.join(p.raiz, 'src/nota.mjs'), 'export const totalGeral = 1;\n');
  assert.match(buscar(), /BUSCA EXATA: totalGeral → 1 linha\(s\): src\/nota\.mjs:3/);
});

test('escriba híbrido: fila vazia ou resolvida sem LLM bloqueia escriba; itens ambíguos escalam já limpos', (t) => {
  const p = usar(t);

  // 1) Fila vazia bloqueia delegação ao escriba.
  const vazia = preparar({ cfg: p.cfg, agente: 'escriba', prompt: 'organize', ia: 'claude', cli: 'kit' });
  assert.match(vazia.negar, /fila de aprendizados está vazia/);

  // 2) Nota existente no Obsidian para testar descarte de duplicata já coberta.
  const dirApr = path.join(pastas(p.cfg).projeto, 'Aprendizados');
  fs.mkdirSync(dirApr, { recursive: true });
  fs.writeFileSync(path.join(dirApr, 'Rejeicao 539.md'), '## Rejeição 539 CT-e duplicado\nTIPO: bug\nSINTOMA: rejeição 539 ao reenviar\nCAUSA: chave duplicada\nSOLUCAO: consultar antes de reenviar\n');

  // Enfileira só itens resolvíveis sem LLM: ruído do kit, duplicado, já no Obsidian e estruturado.
  enfileirar(p.raiz, [
    { tipo: 'falha', texto: 'src/a.mjs: fora de ARQ da T-012 bloqueado pelo kit' },
    { tipo: 'bug', texto: 'rejeição 539 ao reenviar CT-e duplicado, consultar chave antes' },
    { tipo: 'bug', texto: 'Timeout no MSBuild com paralelo | causa: dois builds no mesmo temp | solucao: isolar pasta de saída por hash' },
    { tipo: 'bug', texto: 'Timeout no MSBuild com paralelo | causa: dois builds no mesmo temp | solucao: isolar pasta de saída por hash' },
  ], { task: 'T-012', agente: 'programador', data: '2026-12-29' });

  const cliTri = rodarCli(p.raiz, 'aprendizados', 'processar');
  assert.equal(cliTri.status, 0, cliTri.tudo);
  assert.match(cliTri.stdout, /MODO: RESOLVIDO SEM LLM/);
  assert.equal(lerFila(p.raiz).length, 0);
  const pends = lerPendentes(p.cfg);
  assert.equal(pends.length, 1);
  assert.match(pends[0], /## Timeout no MSBuild com paralelo/);
  assert.match(pends[0], /CAUSA: dois builds no mesmo temp/);
  assert.match(pends[0], /SOLUCAO: isolar pasta de saída por hash/);

  // 3) Fila mista (1 ruído + 1 texto livre/ambíguo) → gate roda triagem automática, limpa ruído e libera escriba só com o ambíguo!
  enfileirar(p.raiz, [
    { tipo: 'falha', texto: 'bloqueado pelo kit: programador não altera teste' },
    { tipo: 'padrao', texto: 'Ao validar CFOP interestadual sempre normalizar UF em maiúsculas antes de comparar' },
  ], { task: 'T-013', agente: 'revisor', data: '2026-12-29' });

  const esc = preparar({ cfg: p.cfg, agente: 'escriba', prompt: 'organize', ia: 'claude', cli: 'kit' });
  assert.equal(esc.negar, undefined);
  assert.match(esc.prompt, /CFOP interestadual/);
  assert.doesNotMatch(esc.prompt, /programador não altera teste/);
  assert.ok(vincular(p.cfg, 'e-hib', 'escriba', esc.prompt));
  encerrar(p.cfg, 'e-hib', 'PENDENTES: 0\nDESCARTADOS: 1 (específico)\nVEREDITO: OK');

  // 4) Delegar escriba direto quando fila só tem estruturado/ruído → gate resolve na hora e bloqueia LLM.
  enfileirar(p.raiz, [
    { tipo: 'falha', texto: 'Erro de encoding Delphi | causa: UTF-8 gravado sem CRLF | solucao: usar kit trocar para manter Windows-1252' },
  ], { task: 'T-014', agente: 'programador', data: '2026-12-29' });
  const auto = preparar({ cfg: p.cfg, agente: 'escriba', prompt: 'organize', ia: 'claude', cli: 'kit' });
  assert.match(auto.negar, /fila de aprendizados resolvida sem LLM/);
  assert.equal(lerPendentes(p.cfg).length, 3);
});

test('escriba no Antigravity: aceita linha em branco/###/negrito, persiste no Stop e cobra quando declara PENDENTES sem notas válidas', (t) => {
  const p = usar(t);

  // 1) lerDoEscriba aceita linha em branco entre campos, ### e negrito no valor, sem engolir texto solto depois de linha em branco.
  const notas = lerDoEscriba([
    'PENDENTES: 2',
    'DESCARTADOS: 1',
    'VEREDITO: OK',
    '',
    '### Erro de encoding em relatorio Delphi',
    'TIPO: bug',
    '',
    'SINTOMA: acento corrompido ao gravar UTF-8 em .pas',
    'CAUSA: **editor gravou sem Windows-1252**',
    'SOLUCAO: usar kit trocar para preservar CP1252',
    'ONDE: Relatorios/Relatorio.Saidas.pas',
    'ORIGEM: T-020 · 2026-12-30',
    'GERAL: sim',
    '',
    'Resumo final fora da secao.',
    '',
    '**## Chave duplicada no envio**',
    '- **TIPO:** falha',
    '- **CAUSA:** reenvio sem consultar chave',
    '- **SOLUCAO:** consultar protocolo antes',
    '- **GERAL:** nao',
  ].join('\n'));
  assert.equal(notas.length, 2);
  assert.match(notas[0], /^## Erro de encoding em relatorio Delphi/);
  assert.match(notas[0], /CAUSA: editor gravou sem Windows-1252/);
  assert.doesNotMatch(notas[0], /Resumo final fora da secao/);
  assert.match(notas[1], /^## Chave duplicada no envio/);
  assert.match(notas[1], /SOLUCAO: consultar protocolo antes/);

  // 2) Hook Antigravity no Stop captura resposta (mesmo via payload e.response) e grava pendentes + limpa fila.
  enfileirar(p.raiz, [
    { tipo: 'padrao', texto: 'Sempre conferir o tamanho do buffer antes de serializar relatorio grande no Delphi' },
  ], { task: 'T-021', agente: 'revisor', data: '2026-12-30' });
  const prep = preparar({ cfg: p.cfg, agente: 'escriba', prompt: 'organize', ia: 'antigravity', cli: 'kit' });
  assert.equal(prep.negar, undefined);
  assert.equal(filaEmUso(p.raiz), true);

  const trRuim = path.join(p.raiz, '.kit', 'tr-escriba.jsonl');
  fs.writeFileSync(trRuim, `${JSON.stringify({ type: 'USER_INPUT', content: prep.prompt })}\n${JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'PENDENTES: 1\nDESCARTADOS: 0\nVEREDITO: OK\nSem secao estruturada.' })}\n`);
  const stopCobra = tratarAgy({
    hookEventName: 'Stop',
    cwd: p.raiz,
    conversationId: 'sub-esc-1',
    transcriptPath: trRuim,
    terminationReason: 'NO_TOOL_CALL',
  });
  assert.equal(stopCobra.decision, 'continue');
  assert.match(stopCobra.reason, /PENDENTES: 1.*nenhuma seção/);
  assert.equal(filaEmUso(p.raiz), true);

  // Na resposta seguinte (via fallback e.response), grava pendentes e conclui a fila.
  const stopOk = tratarAgy({
    hookEventName: 'Stop',
    cwd: p.raiz,
    conversationId: 'sub-esc-1',
    transcriptPath: trRuim,
    terminationReason: 'NO_TOOL_CALL',
    response: 'PENDENTES: 1\nDESCARTADOS: 0\n**VEREDITO:** OK\n\n## Buffer grande no relatorio Delphi\nTIPO: padrao\n\nCAUSA: buffer pequeno trunca relatorio\nSOLUCAO: conferir tamanho antes de serializar\nGERAL: nao',
  });
  assert.deepEqual(stopOk, { decision: 'allow' });
  assert.equal(filaEmUso(p.raiz), false);
  assert.equal(lerFila(p.raiz).length, 0);
  assert.equal(lerPendentes(p.cfg).length, 1);
  assert.match(lerPendentes(p.cfg)[0], /## Buffer grande no relatorio Delphi/);

  // 3) PostToolUse(send_message) desembrulha mensagem JSON-encoded e limpa fila.
  enfileirar(p.raiz, [
    { tipo: 'bug', texto: 'Timeout intermitente ao abrir conexao sem pool configurado no servico de emissao' },
  ], { task: 'T-022', agente: 'programador', data: '2026-12-30' });
  const prep2 = preparar({ cfg: p.cfg, agente: 'escriba', prompt: 'organize', ia: 'antigravity', cli: 'kit' });
  assert.ok(vincular(p.cfg, 'sub-esc-2', 'escriba', prep2.prompt));
  tratarAgy({
    hookEventName: 'PostToolUse',
    cwd: p.raiz,
    conversationId: 'sub-esc-2',
    toolCall: {
      name: 'send_message',
      args: {
        Message: JSON.stringify('PENDENTES: 1\nDESCARTADOS: 0\nVEREDITO: OK\n\n## Pool de conexao no servico\nTIPO: bug\nCAUSA: conexao sem pool estoura timeout\nSOLUCAO: configurar pool com limite explicito\nGERAL: sim'),
      },
    },
  });
  assert.equal(filaEmUso(p.raiz), false);
  assert.equal(lerPendentes(p.cfg).length, 2);
});

test('checarDiff: comentário SQL removido ("-- x") e linha "++ x" contam como conteúdo', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      '.env': null,
      'docs/planos/sql.md': '# SQL\n\n### T-070: Mudar sql\n- [ ] Concluída\n- TIPO: api · DEP: nenhuma · RISCO: baixo\n- OBJ: mudar\n- LIB: nenhuma\n- ARQ: src/a.sql · src/novo.sql (novo)\n- LER: src/cte.mjs\n- FAZER: 1) mudar\n- TESTES: nenhum\n- NUNCA: nada\n- PRONTO: ok\n',
      'src/a.sql': '-- a/velho\nselect 1;\n',
    },
  });
  t.after(p.fim);
  fs.writeFileSync(path.join(p.raiz, 'src/a.sql'), '++ b/novo\nselect 1;\n');
  fs.writeFileSync(path.join(p.raiz, 'src/novo.sql'), '++ linha\nselect 2;');
  const r = checarDiff(p.cfg, { taskId: 'T-070', gravarEstado: false });
  assert.equal(r.linhasRemovidas, 1, r.texto);
  assert.equal(r.linhasAdicionadas, 3, r.texto);
});
