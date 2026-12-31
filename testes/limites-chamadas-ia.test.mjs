import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { concluir, desfazer } from '../nucleo/andamento.mjs';
import { PADRAO } from '../nucleo/config.mjs';
import { preparar } from '../nucleo/despacho.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { acharTask, semTestador } from '../nucleo/tarefas.mjs';
import { projeto } from './apoio.mjs';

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

test('pasta .worktrees/T-012 que nao eh worktree: revisor em lote nao eh negado', (t) => {
  const p = projetoComPastaComum(t);
  const r = preparar({ cfg: p.cfg, agente: 'revisor', prompt: 'TASK: T-012, T-013\nrevise lote', ia: 'claude', cli: 'kit' });
  assert.equal(r.negar, undefined);
  assert.ok(r.prompt);
});
