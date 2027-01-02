import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { concluir, desfazer } from '../nucleo/andamento.mjs';
import { PADRAO } from '../nucleo/config.mjs';
import { encerrar, preparar, vincular } from '../nucleo/despacho.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { acharTask, semTestador } from '../nucleo/tarefas.mjs';
import { acharTypeScript, arquivosDoTs, mockOllama, projeto } from './apoio.mjs';

const taskMd = ({ id = 'T-012', risco = 'baixo', extra = '', arq = 'src/cfop.mjs · tests/cfop.test.mjs (teste)', pronto = '`npm test` verde' } = {}) => `### ${id}: Validar CFOP
- [ ] Concluída
- TIPO: api · DEP: nenhuma · RISCO: ${risco}
- OBJ: validar CFOP
- LIB: nenhuma
- ARQ: ${arq}
- LER: src/cte.mjs
- CONTRATO:
  \`\`\`js
  export function validarCfop(cfop) // string
  \`\`\`
- PADRÃO: copiar estilo de src/cte.mjs
- FAZER: 1) validar
- TESTES: caso valido · caso invalido · caso borda
${extra ? `${extra}\n` : ''}- NUNCA: mudar emitir
- PRONTO: ${pronto}
`;

const gitCmd = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], {
  stdio: ['ignore', 'pipe', 'pipe'],
  encoding: 'utf8',
  windowsHide: true,
});

test('PADRAO expoe limites de delegacao e tddIntegradoAltoRisco', () => {
  assert.equal(PADRAO.limites.maxDelegacoesPorTask, 6);
  assert.equal(PADRAO.limites.maxTestadorPorTask, 2);
  assert.equal(PADRAO.limites.maxRevisorPorTask, 3);
  assert.equal(PADRAO.execucao.tddIntegradoAltoRisco, false);
});

test('testador em RISCO baixo eh negado orientando programador; com TDD separado eh permitido', (t) => {
  const p = projeto({
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'baixo' })}\n${taskMd({ id: 'T-013', risco: 'baixo', extra: '- TDD: separado' })}`,
      'src/cfop.mjs': 'export function validarCfop() { return ""; }\n',
      'tests/cfop.test.mjs': '// teste\n',
    },
  });
  t.after(p.fim);

  const negado = preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-012\nescreva testes', ia: 'claude', cli: 'kit' });
  assert.ok(negado.negar, 'deveria negar testador em RISCO: baixo');
  assert.match(negado.negar, /programador/i);

  const permitido = preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-013\nescreva testes', ia: 'claude', cli: 'kit' });
  assert.equal(permitido.negar, undefined, `esperava permitir com TDD: separado, recebeu: ${permitido.negar}`);
  assert.ok(permitido.prompt);
});

test('tddIntegradoAltoRisco true em RISCO fiscal faz semTestador true e bloqueia testador salvo TDD separado ou rigoroso', (t) => {
  const p = projeto({
    config: { execucao: { perfil: 'padrao', tddIntegradoAltoRisco: true } },
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal' })}\n${taskMd({ id: 'T-013', risco: 'fiscal', extra: '- TDD: separado' })}`,
      'src/cfop.mjs': 'export function validarCfop() { return ""; }\n',
      'tests/cfop.test.mjs': '// teste\n',
    },
  });
  t.after(p.fim);

  const tFiscal = acharTask(p.cfg, 'T-012');
  const tSeparado = acharTask(p.cfg, 'T-013');
  assert.equal(semTestador(tFiscal, p.cfg), true);
  assert.equal(semTestador(tSeparado, p.cfg), false);
  assert.equal(semTestador(tFiscal, { ...p.cfg, execucao: { ...p.cfg.execucao, perfil: 'rigoroso' } }), false);

  const negado = preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-012\nescreva testes', ia: 'claude', cli: 'kit' });
  assert.ok(negado.negar);
  assert.match(negado.negar, /programador/i);

  const permitido = preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-013\nescreva testes', ia: 'claude', cli: 'kit' });
  assert.equal(permitido.negar, undefined);
  assert.ok(permitido.prompt);
});

test('revisor em RISCO baixo com diff pequeno sem quebra de assinatura eh negado e grava revisoesRapidas', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'baixo', arq: 'src/cfop.mjs' })}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) {\n  return cfop ? "" : "erro";\n}\n',
    },
  });
  t.after(p.fim);

  fs.writeFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'export function validarCfop(cfop) {\n  return String(cfop || "").trim() ? "" : "erro";\n}\n');

  const r = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise o diff', ia: 'claude', cli: 'kit' });
  assert.ok(r.negar, 'deveria negar revisor LLM quando checar-diff ja aprovou');
  assert.match(r.negar, /checar-diff|aprovad|fechar/i);

  const e = lerEstado(p.cfg.principal);
  assert.equal(e.revisoesRapidas?.['T-012']?.ok, true);
  assert.equal(e.revisoesRapidas?.['T-012']?.precisaRevisorLlm, false);
});

test('revisor com arquivo fora de ARQ eh negado com o bloqueante sem abrir LLM', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal', arq: 'src/cfop.mjs' })}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) { return cfop ? "" : "erro"; }\n',
    },
  });
  t.after(p.fim);

  fs.writeFileSync(path.join(p.raiz, 'src/outro.mjs'), 'export const x = 2;\n');

  const r = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise o diff', ia: 'claude', cli: 'kit' });
  assert.ok(r.negar, 'deveria negar revisor quando ha arquivo fora de ARQ');
  assert.match(r.negar, /outro\.mjs|ARQ|escopo/i);
});

test('checkout limpo: commit alheio no HEAD nao nega o revisor; commit da task com arquivo fora de ARQ nega', (t) => {
  const p = projeto({
    git: true,
    arquivos: { 'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal', arq: 'src/cfop.mjs' })}` },
  });
  t.after(p.fim);
  const commitar = (...arqs) => {
    for (const f of arqs) fs.appendFileSync(path.join(p.raiz, f), '// ajuste\n');
    gitCmd(p.raiz, 'add', '--', ...arqs);
    gitCmd(p.raiz, 'commit', '-qm', 'x');
    return preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise', ia: 'claude', cli: 'kit' });
  };

  const alheio = commitar('src/outro.mjs');
  assert.equal(alheio.negar, undefined);
  assert.match(alheio.prompt, /nenhuma alteração encontrada para T-012/);

  assert.match(commitar('src/cfop.mjs', 'src/outro.mjs').negar, /fora de ARQ da T-012: src\/outro\.mjs/);
});

test('revisor apos APROVADO sem edicao posterior eh negado orientando fechar; com edicao posterior em sujo permite', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal', arq: 'src/cfop.mjs' })}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) { return cfop ? "" : "erro"; }\n',
    },
  });
  t.after(p.fim);

  const quando = Date.now() - 5000;
  atualizar(p.cfg.principal, (e) => {
    e.vereditos['T-012'] = { revisor: { veredito: 'APROVADO', quando } };
  });

  const negado = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise de novo', ia: 'claude', cli: 'kit' });
  assert.ok(negado.negar, 'deveria negar revisor apos APROVADO sem edicao posterior');
  assert.match(negado.negar, /fechar/i);

  atualizar(p.cfg.principal, (e) => {
    e.sujo[path.join(p.raiz, 'src/cfop.mjs')] = Date.now();
  });

  const permitido = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise apos ajuste', ia: 'claude', cli: 'kit' });
  assert.equal(permitido.negar, undefined, `nao deveria cair no bloqueio de ja aprovada, recebeu: ${permitido.negar}`);
  assert.ok(permitido.prompt);
});

test('limites maxTestadorPorTask, maxRevisorPorTask e maxDelegacoesPorTask negam sem incrementar; concluir e desfazer limpam delegacoes', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal' })}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) { return cfop ? "" : "erro"; }\n',
      'tests/cfop.test.mjs': '// teste\n',
    },
  });
  t.after(p.fim);

  atualizar(p.cfg.principal, (e) => {
    e.delegacoes = { 'T-012': { total: 2, testador: 2, revisor: 0, programador: 0 } };
  });
  const negTestador = preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-012\ntestes', ia: 'claude', cli: 'kit' });
  assert.match(negTestador.negar || '', /limite de/);
  assert.equal(lerEstado(p.cfg.principal).delegacoes['T-012'].testador, 2);
  assert.equal(lerEstado(p.cfg.principal).delegacoes['T-012'].total, 2);

  atualizar(p.cfg.principal, (e) => {
    e.delegacoes = { 'T-012': { total: 3, testador: 0, revisor: 3, programador: 0 } };
  });
  const negRevisor = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevisar', ia: 'claude', cli: 'kit' });
  assert.match(negRevisor.negar || '', /limite de/);
  assert.equal(lerEstado(p.cfg.principal).delegacoes['T-012'].revisor, 3);
  assert.equal(lerEstado(p.cfg.principal).delegacoes['T-012'].total, 3);

  atualizar(p.cfg.principal, (e) => {
    e.delegacoes = { 'T-012': { total: 6, testador: 1, revisor: 1, programador: 4 } };
  });
  const negTotal = preparar({ cfg: p.cfg, agente: 'programador', prompt: 'TASK: T-012\nimplementar', ia: 'claude', cli: 'kit' });
  assert.match(negTotal.negar || '', /limite de/);
  assert.equal(lerEstado(p.cfg.principal).delegacoes['T-012'].total, 6);

  concluir(p.cfg, 'T-012', { forcar: 'teste' });
  assert.equal(lerEstado(p.cfg.principal).delegacoes?.['T-012'], undefined);

  atualizar(p.cfg.principal, (e) => {
    e.delegacoes = { 'T-012': { total: 2, testador: 1, revisor: 1, programador: 0 } };
  });
  desfazer(p.cfg, 'T-012', { semGit: true });
  assert.equal(lerEstado(p.cfg.principal).delegacoes?.['T-012'], undefined);
});

test('revisor em task unica com worktree .worktrees/T-012 sem PASTA resolve worktree; em lote com worktree aberta nega', (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal', arq: 'src/cfop.mjs' })}\n${taskMd({ id: 'T-013', risco: 'fiscal', arq: 'src/outro.mjs' })}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) { return cfop ? "" : "erro"; }\n',
    },
  });
  const wt = path.join(p.raiz, '.worktrees', 'T-012');
  t.after(() => {
    try { gitCmd(p.raiz, 'worktree', 'remove', '--force', wt); } catch { /* ok */ }
    p.fim();
  });

  gitCmd(p.raiz, 'worktree', 'add', '-q', '-b', 'wt-T-012', wt);
  fs.writeFileSync(path.join(wt, 'src/cfop.mjs'), 'export function validarCfop(cfop) { return String(cfop || "").trim() ? "" : "erro"; }\n');

  const unico = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise', ia: 'claude', cli: 'kit' });
  assert.equal(unico.negar, undefined, `esperava resolver worktree automaticamente, recebeu: ${unico.negar}`);
  assert.ok(unico.prompt);
  const despacho = lerEstado(p.cfg.principal).despachos.at(-1);
  assert.equal(path.resolve(despacho.worktree), path.resolve(wt));

  const lote = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012, T-013\nrevise lote', ia: 'claude', cli: 'kit' });
  assert.ok(lote.negar, 'deveria negar revisor em lote com worktree aberta');
  assert.match(lote.negar, /worktree|PASTA/i);
});

test('limite atingido nega; rodadas --zerar limpa delegacoes e a mesma delegacao eh permitida', (t) => {
  const p = projeto({
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal' })}`,
      'src/cfop.mjs': 'export function validarCfop() { return ""; }\n',
      'tests/cfop.test.mjs': '// teste\n',
    },
  });
  t.after(p.fim);
  const delegar = () => preparar({ cfg: p.cfg, agente: 'testador', prompt: 'TASK: T-012\nescreva testes', ia: 'claude', cli: 'kit' });

  atualizar(p.cfg.principal, (e) => {
    e.delegacoes = { 'T-012': { total: 2, testador: 2 } };
  });
  assert.match(delegar().negar || '', /limite de/);

  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  execFileSync(process.execPath, [cli, 'rodadas', 'T-012', '--zerar'], { cwd: p.raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  assert.equal(lerEstado(p.cfg.principal).delegacoes?.['T-012'], undefined, 'rodadas --zerar deveria remover delegacoes da task');
  assert.equal(delegar().negar, undefined);
});

const projetoComPastaComum = (t) => {
  const p = projeto({
    git: true,
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', risco: 'fiscal', arq: 'src/cfop.mjs' })}\n${taskMd({ id: 'T-013', risco: 'fiscal', arq: 'src/outro.mjs' })}`,
      'src/cfop.mjs': 'export function validarCfop(cfop) { return cfop ? "" : "erro"; }\n',
    },
  });
  t.after(p.fim);
  fs.mkdirSync(path.join(p.raiz, '.worktrees', 'T-012'), { recursive: true });
  fs.appendFileSync(path.join(p.raiz, 'src/cfop.mjs'), '// ajuste\n');
  return p;
};

test('pasta .worktrees/T-012 que nao eh worktree: revisor de task unica nao recebe worktree', (t) => {
  const p = projetoComPastaComum(t);
  const r = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012\nrevise', ia: 'claude', cli: 'kit' });
  assert.equal(r.negar, undefined);
  assert.equal(lerEstado(p.cfg.principal).despachos.at(-1).worktree, null);
});

// Trava do agente local: em risco baixo a nuvem só programa depois que ele falhar.
const LOCAL = { ativo: true, modelo: 'm', fallback: '', papeis: ['testar', 'programar'], modelosPorPapel: { programar: 'openrouter/x/y' } };
const ts = acharTypeScript();
const comTs = { skip: ts ? false : 'nenhum TypeScript nesta máquina' };
const comLocal = (t, { local = {}, arquivos = {}, ...task } = {}) => {
  const p = projeto({
    config: { local: { ...LOCAL, ...local } },
    arquivos: {
      'docs/planos/cfop.md': `# Plano\n\n${taskMd({ id: 'T-012', ...task })}\n${taskMd({ id: 'T-013' })}`,
      'src/cfop.mjs': 'export function validarCfop() { return ""; }\n',
      'tests/cfop.test.mjs': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { validarCfop } from '../src/cfop.mjs';\n\ntest('cfop', () => assert.equal(validarCfop('1'), 'erro'));\n",
      ...arquivos,
    },
  });
  t.after(p.fim);
  const pedir = (agente = 'programador', { id = 'T-012', ia = 'claude', extra = '' } = {}) => preparar({ cfg: p.cfg, agente, prompt: `TASK: ${id}\n${extra}faça`, ia, cli: 'kit' });
  return { p, pedir };
};
const PRONTO_TESTE = '`node --test tests/cfop.test.mjs` verde';
const rodarLocal = (p, instrucao, fetchFn, agente = 'programador') => executarLocal({ cfg: p.cfg, agente, pedido: montarPedidoLocal({ task: 'T-012', instrucao }), fetchFn });
const FORA = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
const zerar = (p) => {
  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  execFileSync(process.execPath, [cli, 'rodadas', 'T-012', '--zerar'], { cwd: p.raiz, windowsHide: true });
  assert.equal(lerEstado(p.cfg.principal).delegacoes?.['T-012'], undefined);
};

test('trava local: programador na nuvem em risco baixo eh negado com o comando e o modelo', (t) => {
  const { pedir } = comLocal(t);
  for (const ia of ['claude', 'antigravity', 'opencode']) {
    const { negar } = pedir('programador', { ia });
    assert.match(negar || '', /kit local programador --task T-012 /, ia);
    assert.match(negar, /openrouter\/x\/y/);
    assert.match(negar, /local ligar/);
  }
  assert.match(pedir('programador-forte').negar || '', /kit local programador --task T-012 /);
  assert.match(pedir('programador-emissor').negar || '', /kit local programador-emissor --task T-012 /);
});

test('trava local: PASTA do pedido vai para o comando', (t) => {
  const { pedir } = comLocal(t);
  assert.match(pedir('programador', { extra: 'PASTA: .worktrees/T-012\n' }).negar || '', /--pasta "\.worktrees\/T-012"/);
});

test('trava local: testador com TDD separado tambem vai para o agente local', (t) => {
  const { pedir } = comLocal(t, { extra: '- TDD: separado' });
  assert.match(pedir('testador').negar || '', /kit local testador --task T-012 /);
});

test('trava local: passa quem ja eh local, risco alto, local desligado e papel da nuvem', (t) => {
  assert.equal(comLocal(t).pedir('programador', { ia: 'ollama' }).negar, undefined);
  assert.equal(comLocal(t, { risco: 'fiscal' }).pedir().negar, undefined);
  assert.equal(comLocal(t, { local: { ativo: false } }).pedir().negar, undefined);
  assert.equal(comLocal(t, { local: { papeis: ['ler', 'testar'] } }).pedir().negar, undefined);
});

test('trava local: uma falha do agente local libera a nuvem so naquela task', (t) => {
  const { p, pedir } = comLocal(t);
  vincular(p.cfg, 'a1', 'programador', pedir('programador', { ia: 'ollama' }).prompt);
  encerrar(p.cfg, 'a1', 'FEITO: ok');
  assert.ok(pedir().negar, 'sem falha continua negado');
  vincular(p.cfg, 'a2', 'programador', pedir('programador', { ia: 'ollama' }).prompt);
  encerrar(p.cfg, 'a2', 'FALTA: x', { falhou: true });
  assert.match(pedir('programador', { id: 'T-013' }).negar || '', /--task T-013 /);
  assert.equal(pedir().negar, undefined);
});

test('trava local: uma rodada reprovada libera a nuvem', (t) => {
  const { p, pedir } = comLocal(t);
  assert.ok(pedir().negar);
  atualizar(p.cfg.principal, (e) => { e.rodadas['T-012'] = 1; });
  assert.equal(pedir().negar, undefined);
});

test('trava local: modelo que nao altera nada conta como falha', async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE });
  assert.ok(pedir().negar);
  const m = mockOllama(Array.from({ length: 8 }, () => ({ message: { role: 'assistant', content: 'FEITO: ok' } })));
  await rodarLocal(p, 'Implemente', m.fetchFn);
  assert.ok(m.chamadas.length > 0);
  assert.equal(pedir().negar, undefined);
});

test('trava local: zerar a contagem nao apaga que o agente local ja falhou', (t) => {
  const { p, pedir } = comLocal(t);
  vincular(p.cfg, 'a1', 'programador', pedir('programador', { ia: 'ollama' }).prompt);
  encerrar(p.cfg, 'a1', 'FALTA: x', { falhou: true });
  zerar(p);
  assert.equal(pedir().negar, undefined);
});

test('trava local: rodada reprovada continua valendo depois de zerar', (t) => {
  const { p, pedir } = comLocal(t);
  atualizar(p.cfg.principal, (e) => { e.rodadas['T-012'] = 3; });
  zerar(p);
  assert.equal(pedir().negar, undefined);
  const limpo = comLocal(t);
  zerar(limpo.p);
  assert.ok(limpo.pedir().negar, 'zerar sem reprovação não libera');
});

test('trava local: so zerarRodadas apaga a contagem de uma task aberta', () => {
  // concluir e desfazer (andamento.mjs) recomeçam a task do zero; os outros têm de guardar a reprovação.
  const raiz = fileURLToPath(new URL('..', import.meta.url));
  const fontes = ['cli.mjs', ...fs.readdirSync(path.join(raiz, 'nucleo')).filter((f) => f.endsWith('.mjs')).map((f) => `nucleo/${f}`)];
  const apagam = fontes.filter((f) => /delete \w+\.rodadas\b/.test(fs.readFileSync(path.join(raiz, f), 'utf8')));
  assert.deepEqual(apagam.sort(), ['nucleo/andamento.mjs', 'nucleo/estado.mjs']);
});

test('trava local: chamada de ferramenta cortada ate desistir conta como falha do modelo', async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE });
  const cortada = async () => ({ ok: false, status: 500, async text() { return '{"error":"llama-server returned invalid tool call arguments for \\"editar_arquivo\\": unexpected end of JSON input"}'; } });
  assert.ok(pedir().negar);
  await assert.rejects(rodarLocal(p, 'Implemente', cortada), /invalid tool call arguments/);
  assert.equal(pedir().negar, undefined);
});

test('trava local: task desfeita volta a comecar pelo agente local', (t) => {
  const { p, pedir } = comLocal(t);
  const marcar = () => atualizar(p.cfg.principal, (e) => { e.falhouLocal = { 'T-012': 1 }; e.testadorLocal = { 'T-012': 2 }; });
  const limpo = () => { const e = lerEstado(p.cfg.principal); return [e.falhouLocal?.['T-012'], e.testadorLocal?.['T-012']]; };
  marcar();
  concluir(p.cfg, 'T-012', { forcar: 'teste' });
  assert.deepEqual(limpo(), [undefined, undefined]);
  marcar();
  desfazer(p.cfg, 'T-012', { semGit: true });
  assert.deepEqual(limpo(), [undefined, undefined]);
  assert.match(pedir().negar || '', /kit local programador/);
});

test('trava local: quedas do provedor no testador nao liberam a nuvem, nem no limite', async (t) => {
  const { p, pedir } = comLocal(t, { extra: '- TDD: separado' });
  for (let i = 0; i <= PADRAO.limites.maxTestadorPorTask; i++) await assert.rejects(rodarLocal(p, 'Escreva', FORA, 'testador'));
  assert.match(pedir('testador', { ia: 'ollama' }).negar || '', /limite de/);
  zerar(p);
  assert.match(pedir('testador').negar || '', /kit local testador/);
});

test('trava local: provedor que cai durante a correcao nao libera a nuvem', comTs, async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE, arquivos: arquivosDoTs(ts) });
  let quedas = 0;
  let n = 0;
  const fetchFn = async (url, init) => {
    if (!JSON.parse(init.body).tools) { quedas++; return FORA(); }
    const message = n++ ? { role: 'assistant', content: 'FEITO: ok' }
      : { role: 'assistant', content: '', tool_calls: [{ function: { name: 'editar_arquivo', arguments: { caminho: 'src/cfop.mjs', antigo: 'return "";', novo: 'return "x";' } } }] };
    return { ok: true, status: 200, async json() { return { message }; }, async text() { return JSON.stringify({ message }); } };
  };
  const r = await rodarLocal(p, 'Implemente', fetchFn);
  assert.ok(quedas > 0, 'a correção tem de ter chamado o provedor');
  assert.match(r.resposta, /falhou/);
  assert.match(pedir().negar || '', /kit local programador/);
});

test('trava local: testador local no limite libera a nuvem depois de zerar', (t) => {
  const { p, pedir } = comLocal(t, { extra: '- TDD: separado' });
  for (let i = 0; i < PADRAO.limites.maxTestadorPorTask; i++) {
    assert.match(pedir('testador').negar || '', /kit local testador/);
    vincular(p.cfg, `t${i}`, 'testador', pedir('testador', { ia: 'ollama' }).prompt);
    encerrar(p.cfg, `t${i}`, 'FEITO: ok', { respondeu: true });
  }
  assert.match(pedir('testador').negar || '', /limite de/);
  zerar(p);
  assert.equal(pedir('testador').negar, undefined);
});

test('trava local: teste que cai por ambiente nao libera a nuvem', async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE, local: { corrigirPeloTeste: false } });
  fs.writeFileSync(path.join(p.raiz, 'tests/cfop.test.mjs'), "import net from 'node:net';\nimport test from 'node:test';\ntest('banco', () => new Promise((_, nao) => { net.connect(1, '127.0.0.1').on('error', nao); }));\n");
  const editar = { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'editar_arquivo', arguments: { caminho: 'src/cfop.mjs', antigo: 'return "";', novo: 'return "x";' } } }] } };
  const m = mockOllama([editar, ...Array.from({ length: 8 }, () => ({ message: { role: 'assistant', content: 'FEITO: ok' } }))]);
  const r = await rodarLocal(p, 'Implemente', m.fetchFn);
  assert.match(r.resposta, /ECONNREFUSED/);
  assert.match(pedir().negar || '', /kit local programador/);
});

test('trava local: edicao pronta recusada nao libera a nuvem', async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE });
  const m = mockOllama([]);
  const r = await rodarLocal(p, 'TROCAR: src/cfop.mjs\n<<<<<<<\nlinha que nao existe\n=======\nx\n>>>>>>>', m.fetchFn);
  assert.match(r.resposta, /edição pronta não aplicada/);
  assert.match(pedir().negar || '', /kit local programador/);
});

test('trava local: provedor fora do ar nao libera a nuvem', async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE });
  await assert.rejects(rodarLocal(p, 'Implemente', FORA));
  assert.match(pedir().negar || '', /kit local programador/);
});

test('trava local: edicao pronta que reprova nao libera a nuvem', async (t) => {
  const { p, pedir } = comLocal(t, { pronto: PRONTO_TESTE });
  const m = mockOllama([]);
  const r = await rodarLocal(p, 'TROCAR: src/cfop.mjs\n<<<<<<<\nexport function validarCfop() { return ""; }\n=======\nexport function validarCfop() { return "x"; }\n>>>>>>>', m.fetchFn);
  assert.equal(m.chamadas.length, 0);
  assert.match(r.resposta, /falhou/);
  assert.match(pedir().negar || '', /kit local programador/);
});

test('pasta .worktrees/T-012 que nao eh worktree: revisor em lote nao eh negado', (t) => {
  const p = projetoComPastaComum(t);
  const r = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012, T-013\nrevise lote', ia: 'claude', cli: 'kit' });
  assert.equal(r.negar, undefined);
  assert.ok(r.prompt);
});

test('edicao pronta (TROCAR) nao conta no limite de delegacoes nem eh barrada por ele', async (t) => {
  const { p } = comLocal(t, { pronto: PRONTO_TESTE, risco: 'fiscal' });
  const cheio = { total: 2, testador: 2 };
  atualizar(p.cfg.principal, (e) => { e.delegacoes = { 'T-012': { ...cheio } }; e.iniciados = { 'T-012:testador': 1 }; });
  const m = mockOllama([]);
  const r = await rodarLocal(p, "TROCAR: tests/cfop.test.mjs\n<<<<<<<\ntest('cfop', () => assert.equal(validarCfop('1'), 'erro'));\n=======\ntest('cfop', () => assert.equal(validarCfop('1'), ''));\n>>>>>>>", m.fetchFn, 'testador');
  assert.match(r.resposta, /edição pronta aplicada/);
  assert.equal(m.chamadas.length, 0);
  const e = lerEstado(p.cfg.principal);
  assert.deepEqual(e.delegacoes['T-012'], cheio);
  assert.equal(e.reprocessos?.['T-012'], undefined);
  await assert.rejects(rodarLocal(p, 'Escreva o teste', m.fetchFn, 'testador'), /limite de 2 delegação/);
});
