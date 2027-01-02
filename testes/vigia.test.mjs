import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { mockOllama, projeto, TASK } from './apoio.mjs';
import { faltaVerde } from '../nucleo/andamento.mjs';
import { compilar } from '../nucleo/build.mjs';
import { conferir, encerrar, preparar, registrarEdicao, vincular } from '../nucleo/despacho.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { antes } from '../nucleo/eventos.mjs';
import { executarLocal, montarPedidoLocal, percentualDeCobertura } from '../nucleo/local.mjs';
import { disjuntor, listarMelhorias, resolverMelhorias } from '../nucleo/melhorias.mjs';
import { colherCriticos } from '../nucleo/rodar.mjs';
import { acharTask, impeditivos, listarTasks, validar } from '../nucleo/tarefas.mjs';
import { rodarSuite } from '../nucleo/testes.mjs';

const CLI = 'node C:/kit/cli.mjs';
const NODE = `"${process.execPath}"`;

// Suíte e build de mentira: "ok.js" decide se passam.
function usar(t, { config, arquivos, ...resto } = {}) {
  const p = projeto({
    ...resto,
    config: { comandos: { test: `${NODE} ok.js`, build: `${NODE} ok.js` }, ...config },
    arquivos: { 'ok.js': '', ...arquivos },
  });
  t.after(p.fim);
  let n = 0;
  p.agente = (agente, pedido = 'TASK: T-012') => {
    const id = `${agente}-${n++}`;
    // construtor/verificador são bloqueados como subagente LLM na nuvem; para testar o vigia defensivo, vincula via ollama e marca ia='claude'.
    const semLlm = ['verificador', 'construtor'].includes(agente);
    const r = preparar({ cfg: p.cfg, agente, prompt: pedido, ia: semLlm ? 'ollama' : 'claude', cli: CLI });
    assert.ok(r.prompt, r.negar);
    vincular(p.cfg, id, agente, r.prompt);
    if (semLlm) atualizar(p.raiz, (e) => { if (e.agentes[id]) e.agentes[id].ia = 'claude'; });
    const age = (acao, extra) => conferir({ cfg: p.cfg, ia: 'claude', agenteId: id, agente, acao, dir: p.raiz, cli: CLI, ...extra });
    return {
      id, age,
      roda: (comando) => age('shell', { comando }),
      grava: (rel) => { const m = age('criar', { caminho: path.join(p.raiz, rel) }); if (!m) registrarEdicao(p.cfg, path.join(p.raiz, rel), id); return m; },
      fim: (texto) => encerrar(p.cfg, id, texto, { cobrar: true }),
    };
  };
  p.veredito = (quem) => lerEstado(p.raiz).vereditos['T-012']?.[quem]?.veredito;
  p.caixa = () => listarMelhorias({ projeto: path.basename(p.raiz) });
  p.vigia = () => p.caixa().filter((x) => x.tipo === 'vigia').map((x) => x.texto);
  return p;
}

// ---------- no fim: o relato contra o registro ----------

test('vigia: verificador que aprova sem rodar a suíte não grava veredito e é cobrado uma vez', (t) => {
  const p = usar(t);
  const v = p.agente('verificador');
  const r = v.fim('SUITE: 10 passaram\nVEREDITO: APROVADO');
  assert.equal(r.cobrar.tipo, 'prova');
  assert.match(r.cobrar.texto, /suíte não rodou neste trabalho[\s\S]*REPROVADO - AMBIENTE/);
  assert.equal(p.veredito('verificador'), undefined);
  const de_novo = v.fim('VEREDITO: APROVADO');
  assert.equal(de_novo.cobrar, null); // insistiu: não prende o agente, mas também não vale
  assert.equal(p.veredito('verificador'), undefined);
  assert.deepEqual(p.vigia(), ['aprovou sem prova: suíte não rodou neste trabalho']);

  rodarSuite(p.cfg);
  assert.equal(v.fim('VEREDITO: APROVADO').cobrar, null);
  assert.equal(p.veredito('verificador'), 'APROVADO');
});

test('vigia: suíte de antes do agente, vermelha ou de outra pasta não é prova; reprovar nunca pede prova', (t) => {
  const p = usar(t);
  rodarSuite(p.cfg);
  atualizar(p.raiz, (e) => { e.provas.suite[0].inicio -= 1000; });
  const antigo = p.agente('verificador');
  assert.match(antigo.fim('VEREDITO: APROVADO').cobrar.texto, /não rodou neste trabalho/);

  fs.writeFileSync(path.join(p.raiz, 'ok.js'), 'process.exit(1)');
  const vermelha = p.agente('verificador');
  rodarSuite(p.cfg);
  assert.match(vermelha.fim('VEREDITO: APROVADO').cobrar.texto, /terminou FALHOU/);
  assert.equal(vermelha.fim('VEREDITO: REPROVADO').cobrar, null);
  assert.equal(p.veredito('verificador'), 'REPROVADO');

  fs.writeFileSync(path.join(p.raiz, 'ok.js'), '');
  const outra = p.agente('verificador');
  rodarSuite(p.cfg);
  atualizar(p.raiz, (e) => { e.provas.suite[0].raiz = path.join(p.raiz, '.worktrees/T-099'); });
  assert.equal(outra.fim('VEREDITO: APROVADO').cobrar.tipo, 'prova');
});

test('vigia: a suíte de uma worktree não apaga a prova da outra', (t) => {
  const p = usar(t);
  const v = p.agente('verificador');
  rodarSuite(p.cfg);
  const outra = path.join(p.raiz, '.worktrees/T-099');
  fs.mkdirSync(outra, { recursive: true });
  fs.writeFileSync(path.join(outra, 'ok.js'), 'process.exit(1)');
  rodarSuite({ ...p.cfg, raiz: outra, principal: p.raiz });
  assert.equal(lerEstado(p.raiz).testes.status, 'FALHOU');
  assert.equal(v.fim('VEREDITO: APROVADO').cobrar, null);
  assert.equal(p.veredito('verificador'), 'APROVADO');
});

test('concluir e publicar olham a suíte desta pasta, não a última do projeto', (t) => {
  const p = usar(t);
  // O build tem regra própria (faltaBuild) e não rodou aqui.
  const daSuite = (cfg) => faltaVerde(cfg).filter((f) => !f.startsWith('build'));
  rodarSuite(p.cfg);
  const outra = { ...p.cfg, raiz: path.join(p.raiz, '.worktrees/T-099'), principal: p.raiz };
  fs.mkdirSync(outra.raiz, { recursive: true });
  assert.match(daSuite(outra).join(), /rode aqui/);

  fs.writeFileSync(path.join(outra.raiz, 'ok.js'), '');
  rodarSuite(outra);
  assert.deepEqual(daSuite(p.cfg), []);
  fs.writeFileSync(path.join(outra.raiz, 'ok.js'), 'process.exit(1)');
  rodarSuite(outra);
  assert.deepEqual(daSuite(p.cfg), []);
  assert.match(daSuite(outra).join(), /não está verde \(FALHOU\)/);

  // A vermelha daqui não some porque outra pasta passou depois.
  fs.writeFileSync(path.join(p.raiz, 'ok.js'), 'process.exit(1)');
  rodarSuite(p.cfg);
  fs.writeFileSync(path.join(outra.raiz, 'ok.js'), '');
  rodarSuite(outra);
  assert.match(daSuite(p.cfg).join(), /não está verde \(FALHOU\)/);

  fs.writeFileSync(path.join(p.raiz, 'ok.js'), '');
  rodarSuite(p.cfg);
  registrarEdicao(p.cfg, path.join(p.raiz, 'ok.js'), 's1');
  rodarSuite(outra);
  assert.match(daSuite(p.cfg).join(), /houve edição/);
});

test('vigia: construtor só aprova com build verde; sem comando de teste ou build não há o que provar', (t) => {
  const p = usar(t);
  const c = p.agente('construtor', 'compile');
  assert.match(c.fim('BUILD: PASSOU\nVEREDITO: APROVADO').cobrar.texto, /build não rodou/);
  compilar(p.cfg);
  assert.equal(c.fim('VEREDITO: APROVADO').cobrar, null);
  const sem = usar(t, { config: { comandos: {} } });
  assert.equal(sem.agente('construtor', 'compile').fim('VEREDITO: APROVADO').cobrar, null);
  assert.equal(sem.agente('verificador').fim('VEREDITO: APROVADO').cobrar, null);
  assert.equal(sem.veredito('verificador'), 'APROVADO');
});

test('vigia: aprovou sem prova numa mensagem e encerrou sem repetir o veredito: é cobrado pela prova', (t) => {
  const p = usar(t);
  const v = p.agente('verificador');
  assert.equal(encerrar(p.cfg, v.id, 'VEREDITO: APROVADO').cobrar, null); // send_message: não dá para responder ao agente
  assert.equal(v.fim('Relatório enviado.').cobrar.tipo, 'prova');
});

test('vigia: FEITO sem gravar é cobrado; ARQ: nenhum, FALTA e quem gravou não são', (t) => {
  const p = usar(t, { config: { limites: { maxTestadorPorTask: 0 } } }); // são casos independentes, não retrabalho
  for (const agente of ['programador', 'testador']) {
    const a = p.agente(agente);
    const r = a.fim('FEITO: validarCfop\nARQ: src/cfop.mjs');
    assert.equal(r.cobrar.tipo, 'gravou', agente);
    assert.equal(a.fim('FEITO: validarCfop').cobrar, null);
  }
  for (const texto of ['FEITO: já existia\nARQ: nenhum', 'FEITO: metade\nFALTA: src/x.mjs — não está em ARQ', 'FALTA: contrato']) {
    assert.equal(p.agente('testador').fim(texto).cobrar, null, texto);
  }
  const g = p.agente('programador');
  assert.equal(g.grava('src/cfop.mjs'), null);
  assert.equal(g.fim('FEITO: validarCfop\nARQ: src/cfop.mjs\nFALTA: nenhuma').cobrar, null);
  assert.equal(p.agente('leitor', 'Resuma como funciona x').fim('FEITO: x').cobrar, null);
});

test('vigia: resultado de teste relatado sem rodar comando é cobrado', (t) => {
  const p = usar(t);
  const a = p.agente('programador');
  a.grava('src/cfop.mjs');
  assert.equal(a.roda(`${CLI} ler src/cte.mjs 1-3`), null); // ler não é testar
  assert.equal(a.fim('FEITO: x\nTESTES: npm test → 12 passaram').cobrar.tipo, 'testou');
  const b = p.agente('programador');
  b.grava('src/cfop.mjs');
  assert.equal(b.fim('FEITO: x\nTESTES: não rodei: o banco não passou da subida').cobrar, null);
  const c = p.agente('programador');
  c.grava('src/cfop.mjs');
  assert.equal(c.roda('npm test'), null);
  assert.equal(c.fim('FEITO: x\nTESTES: npm test → 12 passaram').cobrar, null);
});

// ---------- durante: repetição ----------

test('vigia: mesmo comando sem edição no meio roda 3 vezes; editar ou ser retomado zera a conta', (t) => {
  const p = usar(t);
  const a = p.agente('programador');
  a.grava('src/cfop.mjs');
  for (let i = 0; i < 3; i++) assert.equal(a.roda(i % 2 ? 'npm test 2>&1 | tail -60' : 'npm test'), null, String(i));
  assert.match(a.roda('npm test'), /já rodou 3 vezes sem nenhuma edição/);
  a.grava('src/cfop.mjs');
  for (let i = 0; i < 3; i++) assert.equal(a.roda('npm test'), null);
  assert.match(a.roda('npm test'), /já rodou 3 vezes/);
  a.fim('FEITO: x');
  assert.equal(a.roda('npm test'), null);
});

test('vigia: suíte já verde e sem edição não roda de novo; editou, roda', (t) => {
  const p = usar(t);
  const v = p.agente('verificador');
  assert.equal(v.roda(`${CLI} testar`), null);
  rodarSuite(p.cfg);
  assert.match(v.roda(`${CLI} testar`), /a suíte já rodou às [\d:]+ e nada mudou depois: PASSOU[\s\S]*relatorio-testes\.md/);
  registrarEdicao(p.cfg, path.join(p.raiz, 'src/cte.mjs'), 'outra');
  assert.equal(v.roda(`${CLI} testar`), null);
  // A recusa e a cobrança usam a mesma prova: nunca recusa rodar e depois cobra que rode.
  assert.equal(v.fim('VEREDITO: APROVADO').cobrar, null);
});

test('vigia: a mesma chamada recusada 3 vezes manda parar, e o bloqueio continua um grupo só na caixa', (t) => {
  const p = usar(t);
  const a = p.agente('programador');
  const tenta = (rel) => antes({ cfg: p.cfg, ia: 'claude', agenteId: a.id, agente: 'programador', sub: true, acao: 'editar', caminho: path.join(p.raiz, rel), dir: p.raiz, cli: CLI });
  assert.doesNotMatch(tenta('src/outro.mjs'), /PARE/);
  assert.doesNotMatch(tenta('src/novo.mjs'), /PARE/); // outra chamada, outra conta
  assert.doesNotMatch(tenta('src/outro.mjs'), /PARE/);
  assert.match(tenta('src/outro.mjs'), /fora de ARQ[\s\S]*PARE: esta mesma chamada já foi recusada 3 vezes/);
  assert.equal(p.caixa().filter((x) => x.tipo === 'bloqueio').length, 1);
  assert.deepEqual(p.vigia(), ['insistiu na mesma chamada recusada']);
});

test('vigia: o que ele anota não para a fila, a não ser que volte depois de corrigido', (t) => {
  const p = usar(t);
  const erra = () => p.agente('programador').fim('FEITO: x');
  p.cfg.disjuntor.atritos = 2;
  p.cfg.disjuntor.reprocessos = 0;
  for (let i = 0; i < 3; i++) erra();
  assert.equal(disjuntor(p.cfg), null);
  resolverMelhorias([p.caixa().find((x) => x.tipo === 'vigia').chave]);
  for (let i = 0; i < 2; i++) erra();
  assert.match(disjuntor(p.cfg).texto, /2 atritos/);
});

// ---------- agente local ----------

const LOCAL = { ativo: true, leitorPorMapa: false, porPartes: false, modelo: 'qwen3:8b', fallback: '' };
const rodarLocal = (p, agente, respostas, instrucao = 'Faça', extra = {}) => {
  const m = mockOllama(respostas);
  return executarLocal({ cfg: p.cfg, agente, pedido: montarPedidoLocal({ task: 'T-012', instrucao }), fetchFn: m.fetchFn, ...extra }).then((r) => ({ ...r, chamadas: m.chamadas }));
};

test('verificador local: roda sozinho suíte, lint e cobertura, sem modelo, e o veredito vem do resultado', async (t) => {
  const cobertura = (pct) => `${NODE} -e "console.log('All files | ${pct} | 80')"`;
  const p = usar(t, { config: { coberturaMinima: 80, local: LOCAL, comandos: { test: `${NODE} ok.js`, lint: `${NODE} lint.js`, coverage: cobertura(91.5) } }, arquivos: { 'lint.js': '', 'docs/planos/cfop.md': TASK.replace('`npm test` verde', 'manual: abrir a tela') } });
  const ok = await rodarLocal(p, 'verificador', [], 'Verifique, com cobertura');
  assert.equal(ok.chamadas.length, 0);
  assert.match(ok.resposta, /SUITE: PASSOU[\s\S]*LINT: ok[\s\S]*COBERTURA: 91\.5% \(mínimo 80%\)[\s\S]*NAO VERIFICADO: .*manual[\s\S]*VEREDITO: APROVADO$/);
  assert.equal(p.veredito('verificador'), 'APROVADO');

  p.cfg.comandos.coverage = cobertura(42);
  assert.match((await rodarLocal(p, 'verificador', [], 'Verifique, com cobertura')).resposta, /COBERTURA: 42%[\s\S]*VEREDITO: REPROVADO$/);
  assert.doesNotMatch((await rodarLocal(p, 'verificador', [], 'Verifique')).resposta, /COBERTURA/);

  fs.writeFileSync(path.join(p.raiz, 'lint.js'), "console.log('regra x'); process.exit(1)");
  assert.match((await rodarLocal(p, 'verificador', [], 'Verifique')).resposta, /LINT: falhou[\s\S]*regra x[\s\S]*VEREDITO: REPROVADO$/);
  fs.writeFileSync(path.join(p.raiz, 'lint.js'), '');
  fs.writeFileSync(path.join(p.raiz, 'ok.js'), "console.error('connect ECONNREFUSED 127.0.0.1:5432'); process.exit(1)");
  assert.match((await rodarLocal(p, 'verificador', [], 'Verifique')).resposta, /FALHAS:[\s\S]*ECONNREFUSED[\s\S]*VEREDITO: REPROVADO - AMBIENTE$/);
});

test('verificador local: total de cobertura é lido nos formatos comuns', () => {
  assert.equal(percentualDeCobertura('All files          |   85.31 |    70 |'), 85.31);
  assert.equal(percentualDeCobertura('\x1b[32mAll files\x1b[0m | 85.3 |'), 85.3);
  assert.equal(percentualDeCobertura('TOTAL      120     12    90%'), 90);
  assert.equal(percentualDeCobertura('coverage: 71.4% of statements'), 71.4);
  assert.equal(percentualDeCobertura('Statements   : 66.6% ( 2/3 )'), 66.6);
  assert.equal(percentualDeCobertura('ok'), null);
});

const chamar = (nome, args) => ({ eval_count: 5, eval_duration: 1e8, message: { role: 'assistant', content: '', tool_calls: [{ function: { name: nome, arguments: args } }] } });
const falar = (content) => ({ eval_count: 5, eval_duration: 1e8, message: { role: 'assistant', content } });
const resultados = (c) => c.body.messages.filter((m) => m.role === 'tool').map((m) => m.content);

test('agente local: ferramenta sem parâmetro devolve o formato certo, e faixa grande encolhe em vez de ser recusada', async (t) => {
  const p = usar(t, { config: { local: LOCAL, limites: { linhasPorLeitura: 300 } }, arquivos: { 'docs/planos/cfop.md': TASK.replace('src/grande.mjs:400-480', 'src/grande.mjs:1-900') } });
  const r = await rodarLocal(p, 'testador', [
    chamar('escrever_arquivo', {}),
    chamar('ler_arquivo', { caminho: 'src/grande.mjs', inicio: 1, fim: 321 }),
    falar('FALTA: contrato — não entendi'), falar('FALTA: contrato — não entendi'),
  ]);
  const ferramentas = resultados(r.chamadas.at(-1)).join('\n====\n');
  assert.match(ferramentas, /ERRO: escrever_arquivo veio sem "caminho"[\s\S]*conteudo/);
  assert.match(ferramentas, /mostrei 1-300 de 900 linhas[\s\S]*inicio=301/);
  assert.doesNotMatch(ferramentas, /Leia por faixa de até/);
  assert.ok(p.vigia().includes('agente local terminou sem gravar nada'));
  assert.ok(listarMelhorias().some((g) => g.tipo === 'vigia' && g.alvo.includes('FALTA: contrato — não entendi')));
});

test('agente local: comando roda sem o "| tail", para a falha não virar sucesso, e repetido sem gravar é recusado', async (t) => {
  const p = usar(t, { config: { local: LOCAL, comandos: { test: `${NODE} falha.js` } }, arquivos: { 'falha.js': "console.log('caso 1 falhou'); process.exit(1)" } });
  const testar = (fim = '') => chamar('executar_comando', { comando: `${NODE} falha.js${fim}` });
  const r = await rodarLocal(p, 'testador', [testar(' 2>&1 | tail -60'), testar(), testar(' 2>&1 | tail -20'), falar('FALTA: x — y'), falar('FALTA: x — y')]);
  const [primeiro, , terceiro] = resultados(r.chamadas.at(-1));
  assert.match(primeiro, /^exit=1\n[\s\S]*caso 1 falhou/);
  assert.match(terceiro, /já rodou 2x sem nada gravado/);
});

test('agente local (API OpenAI): chamada cortada no teto não executa pela metade; pede em partes e a caixa registra', async (t) => {
  const p = usar(t, { config: { local: { ...LOCAL, provedor: 'openai', url: 'http://127.0.0.1:9' } } });
  const openai = (args, finish) => ({ choices: [{ finish_reason: finish, message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'escrever_arquivo', arguments: args } }] } }], usage: { prompt_tokens: 100, completion_tokens: 4096 } });
  const texto = { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'FEITO: caso vazio\nARQ: tests/cfop.test.mjs' } }], usage: { prompt_tokens: 100, completion_tokens: 10 } };
  const inteiro = JSON.stringify({ caminho: 'tests/cfop.test.mjs', conteudo: "import test from 'node:test';\ntest('vazio', () => {});\n" });
  const r = await rodarLocal(p, 'testador', [openai(inteiro.slice(0, 60), 'length'), openai(inteiro, 'tool_calls'), texto, texto]);
  assert.match(r.chamadas[1].body.messages.at(-1).content, /veio cortada e não foi executada[\s\S]*crie com a primeira parte/);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), 'utf8'), JSON.parse(inteiro).conteudo);
  assert.deepEqual(p.vigia(), ['resposta do modelo local cortada no teto de tokens']);
});

test('agente local: edição pronta que importa arquivo de ARQ ainda não criado é aplicada, só com aviso', async (t) => {
  const { acharTypeScript, arquivosDoTs } = await import('./apoio.mjs');
  const ts = acharTypeScript();
  if (!ts) return t.skip('sem TypeScript nesta máquina');
  const p = usar(t, {
    config: { local: LOCAL },
    arquivos: {
      ...arquivosDoTs(ts),
      'src/uso.ts': 'export const a = 1;\n',
      'docs/planos/cfop.md': TASK.replace('src/cfop.mjs (novo)', 'src/cfop.ts (novo) · src/uso.ts'),
    },
  });
  const pedido = "TROCAR: src/uso.ts\n<<<<<<<\nexport const a = 1;\n=======\nimport { validarCfop } from './cfop.js';\nexport const a = validarCfop;\n>>>>>>>";
  const r = await rodarLocal(p, 'programador', [], pedido);
  assert.equal(r.chamadas.length, 0);
  assert.match(fs.readFileSync(path.join(p.raiz, 'src/uso.ts'), 'utf8'), /validarCfop/);
  assert.match(r.resposta, /aviso: src\/uso\.ts importa src\/cfop\.ts, de ARQ, que ainda não existe/);
  assert.doesNotMatch(r.resposta, /não compila/);
});

// ---------- plano, trava e fila ----------

test('rodar: pendência colhida da sessão usa o ID como está no plano (T-042b)', () => {
  assert.deepEqual(colherCriticos('CRITICO: T-042b - falta decidir o layout').map((x) => x.id), ['T-042b']);
});

test('validar: tamanho de arquivo criado por task anterior avisa, e o de arquivo que já existia impede', (t) => {
  const grande = Array.from({ length: 900 }, (_, i) => `// ${i}`).join('\n');
  const seguinte = TASK.replaceAll('T-012', 'T-013').replace('src/cfop.mjs (novo) · tests/cfop.test.mjs (novo, teste)', 'src/b.mjs (novo) · tests/b.test.mjs (novo, teste)');
  const montar = (ler) => `${TASK.replace('- [ ]', '- [x]')}\n${seguinte.replace('- LER: src/grande.mjs:400-480 · src/cte.mjs', `- LER: ${ler}`)}`;
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': montar('tests/cfop.test.mjs'), 'tests/cfop.test.mjs': grande } });
  const nasceu = validar(p.cfg, acharTask(p.cfg, 'T-013'));
  assert.deepEqual(impeditivos(nasceu), []);
  assert.match(nasceu.join('\n'), /aviso: LER tests\/cfop\.test\.mjs: 900 linhas/);
  fs.writeFileSync(path.join(p.raiz, 'docs/planos/cfop.md'), montar('src/grande.mjs'));
  assert.match(impeditivos(validar(p.cfg, acharTask(p.cfg, 'T-013'))).join('\n'), /LER src\/grande\.mjs: 900 linhas; informe a faixa/);
});

test('validar: com a lista já lida responde igual e não relê os planos', (t) => {
  const seguinte = TASK.replaceAll('T-012', 'T-013')
    .replace('src/cfop.mjs (novo) · tests/cfop.test.mjs (novo, teste)', 'src/b.mjs (novo) · tests/b.test.mjs (novo, teste)')
    .replace('- LER: src/grande.mjs:400-480 · src/cte.mjs', '- LER: src/cfop.mjs');
  const montar = (dep) => `${TASK}\n${seguinte.replace('DEP: nenhuma', `DEP: ${dep}`)}`;
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': montar('T-012') } });
  const plano = path.join(p.raiz, 'docs/planos/cfop.md');
  const ler = () => ({ task: acharTask(p.cfg, 'T-013'), todas: listarTasks(p.cfg, { arquivadas: true }) });

  const ok = ler();
  const esperado = validar(p.cfg, ok.task);
  assert.deepEqual(impeditivos(esperado), []);
  assert.deepEqual(validar(p.cfg, ok.task, { todas: ok.todas }), esperado);

  fs.writeFileSync(plano, montar('T-999'));
  const semDep = ler();
  const problemas = validar(p.cfg, semDep.task);
  assert.ok(problemas.includes('DEP T-999: não existe'), problemas.join('\n'));
  assert.ok(problemas.includes('LER src/cfop.mjs: não existe'), problemas.join('\n'));
  assert.deepEqual(validar(p.cfg, semDep.task, { todas: semDep.todas }), problemas);

  fs.rmSync(plano);
  assert.deepEqual(validar(p.cfg, ok.task, { todas: ok.todas }), esperado);
});

test('validar: DEP que só está no arquivo morto não justifica LER de arquivo que não existe', (t) => {
  const atual = TASK.replace('DEP: nenhuma', 'DEP: T-001').replace('- LER: src/grande.mjs:400-480 · src/cte.mjs', '- LER: src/morto.mjs');
  const velha = TASK.replaceAll('T-012', 'T-001').replace('- [ ]', '- [x]').replace('src/cfop.mjs (novo)', 'src/morto.mjs (novo)');
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': atual, 'docs/arquivo/velho.md': velha } });
  const problemas = validar(p.cfg, acharTask(p.cfg, 'T-012'));
  assert.ok(problemas.includes('LER src/morto.mjs: não existe'), problemas.join('\n'));
  assert.ok(!problemas.includes('DEP T-001: não existe'), problemas.join('\n'));
});

test('validar: avisa arquivo citado na task e fora de ARQ/LER/PADRÃO, sem impedir', (t) => {
  const p = usar(t, { git: true, arquivos: { 'src/publica.mjs': 'export const x = 1;\n', 'docs/planos/cfop.md': TASK.replace('- FAZER: 1)', '- FAZER: copiar de publica.mjs e de src/cte.mjs; criar relatorio.mjs 1)') } });
  const v = validar(p.cfg, acharTask(p.cfg, 'T-012'));
  assert.deepEqual(v.filter((x) => /a task cita/.test(x)).map((x) => x.match(/cita ([^,]+),/)[1]), ['src/publica.mjs']);
  assert.deepEqual(impeditivos(v), []);
});

test('trava: "prettier --check" de parte dos arquivos do PRONTO passa; outro arquivo ou --write não', (t) => {
  const p = usar(t, { arquivos: { 'docs/planos/cfop.md': TASK.replace('`npm test` verde', '`npm test` verde · `npx prettier --check src/cfop.mjs tests/cfop.test.mjs`') } });
  const a = p.agente('programador');
  assert.equal(a.roda('npx prettier --check src/cfop.mjs'), null);
  assert.equal(a.roda('npx prettier --check src/cfop.mjs tests/cfop.test.mjs'), null);
  assert.match(a.roda('npx prettier --check src/cte.mjs'), /só roda/);
  assert.match(a.roda('npx prettier --write src/cfop.mjs'), /só roda/);
  assert.match(a.roda('npx prettier --check src/cfop.mjs && del x'), /só roda/);
});

test('cli: a caixa mostra o que o vigia anotou', (t) => {
  const p = usar(t);
  p.agente('testador').fim('FEITO: x');
  const lista = execFileSync(process.execPath, [path.resolve('cli.mjs'), 'melhorias'], { cwd: p.raiz, encoding: 'utf8', windowsHide: true });
  // A caixa é uma só para o arquivo inteiro: outros testes já podem ter anotado o mesmo.
  assert.match(lista, /vigia · \d+x[^\n]*testador[^\n]*\n {2}disse FEITO sem gravar arquivo/);
});
