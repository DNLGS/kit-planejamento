import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { enfileirar, filaEmUso, processarFila } from '../nucleo/aprendizados.mjs';
import { quemAtende } from '../nucleo/config.mjs';
import { encerrar, preparar, vincular } from '../nucleo/despacho.mjs';
import { atualizar, lerEstado } from '../nucleo/estado.mjs';
import { antes } from '../nucleo/eventos.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { decidirGateLeitor, procurarDireto } from '../nucleo/procurar.mjs';
import { mockOllama, projeto, TASK } from './apoio.mjs';

// Trava do agente local para leitor e escriba: a nuvem só entra depois que ele falhar.
const LOCAL = { ativo: true, modelo: 'm', fallback: '', papeis: ['ler', 'anotar'], modelosPorPapel: { ler: 'modelo-ler', anotar: 'modelo-anotar' }, leitorPorMapa: false };
const SEMANTICA = 'Resuma como funciona o fluxo de emissão do CT-e';

const comLocal = (t, { local = {}, arquivos = {}, git = false } = {}) => {
  const p = projeto({ config: { local: { ...LOCAL, ...local } }, arquivos, git });
  t.after(p.fim);
  return p;
};
const pedir = (p, agente, prompt, ia = 'claude') => preparar({ cfg: p.cfg, agente, prompt, ia, cli: 'kit' });
const leitor = (p, { ia = 'claude', extra = '' } = {}) => pedir(p, 'leitor', `${extra}${SEMANTICA}`, ia);
const escriba = (p, ia = 'claude') => pedir(p, 'escriba', 'organize a fila', ia);
const itemLivre = (p, texto = 'Ao validar CFOP interestadual sempre normalizar UF em maiúsculas antes de comparar') =>
  enfileirar(p.raiz, [{ tipo: 'padrao', texto }], { task: 'T-012', agente: 'revisor', data: '2026-12-29' });

const rodarLocal = (p, agente, fetchFn, { task = '' } = {}) =>
  executarLocal({ cfg: p.cfg, agente, pedido: montarPedidoLocal({ task, instrucao: agente === 'leitor' ? SEMANTICA : 'organize a fila' }), fetchFn });
const responde = (content) => mockOllama(Array.from({ length: 8 }, () => ({ message: { role: 'assistant', content } })));
const FORA = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
const falhas = (p) => lerEstado(p.cfg.principal).falhouLocal || {};

test('escriba na nuvem com item livre na fila é negado com kit local escriba e o modelo de anotar, nas 3 IAs', (t) => {
  const p = comLocal(t);
  itemLivre(p);
  for (const ia of ['claude', 'antigravity', 'opencode']) {
    const { negar } = escriba(p, ia);
    assert.match(negar || '', /kit local escriba "/, ia);
    assert.match(negar, /modelo-anotar/, ia);
    assert.match(negar, /local ligar/, ia);
  }
});

test('leitor com consulta semântica e LER é negado com kit local leitor e o LER em --ler sem aspas extras', (t) => {
  const p = comLocal(t);
  const { negar } = leitor(p, { extra: 'LER: "src/cte.mjs"\n' });
  assert.match(negar || '', /kit local leitor --ler "src\/cte\.mjs" /);
  assert.match(negar, /modelo-ler/);
  assert.match(negar, /local ligar/);
  assert.doesNotMatch(negar, /--pasta|--task/);
});

test('leitor com PASTA de worktree no pedido recebe --pasta no comando', (t) => {
  const p = comLocal(t, { git: true });
  const wt = path.join(p.raiz, '.worktrees', 'T-012');
  const git = (...a) => execFileSync('git', ['-C', p.raiz, ...a], { stdio: 'ignore', windowsHide: true });
  git('worktree', 'add', '-q', '-b', 'wt-T-012', wt);
  t.after(() => { try { git('worktree', 'remove', '--force', wt); } catch { /* a pasta pode já ter sido apagada */ } });
  const { negar } = leitor(p, { extra: 'PASTA: .worktrees/T-012\n' });
  assert.match(negar || '', /kit local leitor .*--pasta "\.worktrees\/T-012"/);
});

test('leitor com task de risco fiscal no pedido é negado igual, com --task no comando', (t) => {
  const p = comLocal(t);
  const { negar } = leitor(p, { extra: 'TASK: T-012\n' });
  assert.match(negar || '', /kit local leitor .*--task T-012/);
});

test('leitor com busca objetiva continua mandando para procurar', (t) => {
  const p = comLocal(t);
  const { negar } = pedir(p, 'leitor', 'Onde está emitir?');
  assert.match(negar || '', /kit procurar/);
  assert.match(negar, /rode primeiro `kit procurar /);
  assert.doesNotMatch(negar, /é do agente local/);
});

test('escriba com fila vazia continua respondendo que a fila está vazia', (t) => {
  const p = comLocal(t);
  assert.match(escriba(p).negar || '', /fila de aprendizados está vazia/);
});

test('leitor e escriba com ia ollama passam', (t) => {
  const p = comLocal(t);
  itemLivre(p);
  assert.equal(leitor(p, { ia: 'ollama' }).negar, undefined);
  assert.equal(escriba(p, 'ollama').negar, undefined);
});

test('leitor e escriba com local desligado passam', (t) => {
  const p = comLocal(t, { local: { ativo: false } });
  itemLivre(p);
  assert.equal(leitor(p).negar, undefined);
  assert.equal(escriba(p).negar, undefined);
});

test('leitor e escriba com papeis sem ler e sem anotar passam', (t) => {
  const p = comLocal(t, { local: { papeis: ['programar'] } });
  itemLivre(p);
  assert.equal(leitor(p).negar, undefined);
  assert.equal(escriba(p).negar, undefined);
});

test('leitor local que devolve FALTA libera o leitor da nuvem e o escriba continua negado', async (t) => {
  const p = comLocal(t);
  itemLivre(p);
  assert.match(leitor(p).negar || '', /kit local leitor/);
  await rodarLocal(p, 'leitor', responde('FALTA: não consegui entender o fluxo').fetchFn);
  assert.equal(leitor(p).negar, undefined);
  assert.match(escriba(p).negar || '', /kit local escriba/);
});

test('leitor da nuvem que encerra consome a liberação e o pedido seguinte é negado', async (t) => {
  const p = comLocal(t);
  await rodarLocal(p, 'leitor', responde('FALTA: não consegui').fetchFn);
  const liberado = leitor(p);
  assert.equal(liberado.negar, undefined);
  assert.ok(vincular(p.cfg, 'n1', 'leitor', liberado.prompt));
  encerrar(p.cfg, 'n1', 'ACHADO: o fluxo passa por emitir');
  assert.match(leitor(p).negar || '', /kit local leitor/);
});

test('falha do leitor local de 16 minutos atrás não libera a nuvem', (t) => {
  const p = comLocal(t);
  atualizar(p.cfg.principal, (e) => { e.falhouLocal = { ler: Date.now() - 16 * 60e3 }; });
  assert.match(leitor(p).negar || '', /kit local leitor/);
});

test('leitor local que devolve NÃO ACHEI mantém a nuvem negada', async (t) => {
  const p = comLocal(t);
  const m = responde('NÃO ACHEI: fluxo de emissão');
  await rodarLocal(p, 'leitor', m.fetchFn);
  assert.ok(m.chamadas.length > 0);
  assert.match(leitor(p).negar || '', /kit local leitor/);
});

test('pedido que não cabe no contexto do leitor local libera a nuvem', async (t) => {
  const p = comLocal(t);
  assert.match(leitor(p).negar || '', /kit local leitor/);
  const estourou = async () => ({ ok: false, status: 400, async text() { return '{"error":"the request exceeds the available context size"}'; } });
  const r = await rodarLocal(p, 'leitor', estourou);
  assert.match(r.resposta, /não cabe no contexto/);
  assert.equal(leitor(p).negar, undefined);
});

test('provedor local fora do ar mantém leitor e escriba negados na nuvem', async (t) => {
  const p = comLocal(t);
  itemLivre(p);
  await assert.rejects(rodarLocal(p, 'leitor', FORA), /fetch failed|ECONNREFUSED/);
  await assert.rejects(rodarLocal(p, 'escriba', FORA), /fetch failed|ECONNREFUSED/);
  assert.match(leitor(p).negar || '', /kit local leitor/);
  assert.match(escriba(p).negar || '', /kit local escriba/);
});

test('escriba local que responde sem seção válida e deixa a fila em uso libera a nuvem', async (t) => {
  const p = comLocal(t);
  itemLivre(p);
  assert.match(escriba(p).negar || '', /kit local escriba/);
  await rodarLocal(p, 'escriba', responde('FEITO: organizei a fila').fetchFn);
  assert.equal(filaEmUso(p.raiz), true);
  assert.equal(escriba(p).negar, undefined);
});

test('escriba local que conclui a fila não grava falha e o próximo item continua negado na nuvem', async (t) => {
  const p = comLocal(t);
  itemLivre(p);
  await rodarLocal(p, 'escriba', responde('PENDENTES: 0\nDESCARTADOS: 1 (específico)\nVEREDITO: OK').fetchFn);
  assert.equal(filaEmUso(p.raiz), false);
  assert.equal(falhas(p).anotar, undefined);
  itemLivre(p, 'Relatórios de manifesto precisam agrupar por filial antes de somar o peso transportado');
  assert.match(escriba(p).negar || '', /kit local escriba/);
});

test('leitor local que falha em T-012 de risco baixo não libera o programador da nuvem na task', async (t) => {
  const p = comLocal(t, {
    local: { papeis: ['ler', 'anotar', 'programar'] },
    arquivos: { 'docs/planos/cfop.md': `# Plano\n\n${TASK.replace('RISCO: fiscal', 'RISCO: baixo')}` },
  });
  await rodarLocal(p, 'leitor', responde('FALTA: não consegui').fetchFn, { task: 'T-012' });
  assert.equal(typeof falhas(p).ler, 'number');
  assert.equal(falhas(p)['T-012'], undefined);
  assert.match(pedir(p, 'programador', 'TASK: T-012\nimplemente').negar || '', /kit local programador --task T-012 /);
});

test('mensagem de leitor e escriba negados não contém configurar', (t) => {
  const p = comLocal(t);
  itemLivre(p);
  for (const { negar } of [leitor(p), escriba(p)]) {
    assert.match(negar || '', /kit local (leitor|escriba)/);
    assert.doesNotMatch(negar, /configurar/);
  }
});

test('leitor com LER de caminho entre crases recebe --ler sem crase no comando', (t) => {
  const p = comLocal(t);
  const { negar } = leitor(p, { extra: 'LER: `src/cte.mjs`\n' });
  assert.match(negar || '', /kit local leitor --ler "src\/cte\.mjs" /);
  assert.doesNotMatch(negar, /`/);
});

const falharLeitorLocal = (p) => rodarLocal(p, 'leitor', responde('FALTA: não consegui').fetchFn);
const iniciarLeitorNuvem = (p, id) => {
  const liberado = leitor(p);
  assert.equal(liberado.negar, undefined);
  assert.ok(vincular(p.cfg, id, 'leitor', liberado.prompt));
};
// Recua o início do agente da nuvem: a falha seguinte fica depois dele em qualquer máquina.
const recuarInicio = (p, id) => atualizar(p.cfg.principal, (e) => { e.agentes[id].inicio -= 1000; });
const falhaDepoisDoInicio = (p, id) => assert.ok(falhas(p).ler > lerEstado(p.cfg.principal).agentes[id].inicio);

test('leitor da nuvem em andamento, leitor local falha e o da nuvem encerra: a nuvem continua liberada', async (t) => {
  const p = comLocal(t);
  await falharLeitorLocal(p);
  iniciarLeitorNuvem(p, 'n1');
  recuarInicio(p, 'n1');
  await falharLeitorLocal(p);
  falhaDepoisDoInicio(p, 'n1');
  encerrar(p.cfg, 'n1', 'ACHADO: o fluxo passa por emitir');
  assert.equal(leitor(p).negar, undefined);
});

test('leitor da nuvem que encerra 2 vezes com falha local entre as duas mantém a nuvem liberada', async (t) => {
  const p = comLocal(t);
  await falharLeitorLocal(p);
  iniciarLeitorNuvem(p, 'n1');
  encerrar(p.cfg, 'n1', 'ACHADO: o fluxo passa por emitir');
  recuarInicio(p, 'n1');
  await falharLeitorLocal(p);
  falhaDepoisDoInicio(p, 'n1');
  encerrar(p.cfg, 'n1', 'ACHADO: o fluxo passa por emitir');
  assert.equal(leitor(p).negar, undefined);
});

test('escriba local que responde uma vez e perde o provedor na chamada seguinte, com a fila em uso, continua negado na nuvem', async (t) => {
  const p = comLocal(t);
  itemLivre(p);
  const m = mockOllama([{ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'listar', arguments: { caminho: '.' } } }] } }]);
  let chamadas = 0;
  const caiNaSegunda = (url, init) => (++chamadas === 1 ? m.fetchFn(url, init) : FORA());
  await assert.rejects(rodarLocal(p, 'escriba', caiNaSegunda), /fetch failed|ECONNREFUSED/);
  assert.equal(m.chamadas.length, 1);
  assert.ok(chamadas >= 2);
  assert.equal(filaEmUso(p.raiz), true);
  assert.equal(falhas(p).anotar, undefined);
  assert.match(escriba(p).negar || '', /kit local escriba/);
});

test('quemAtende com local ligado manda ler e anotar para o agente local', (t) => {
  const p = comLocal(t);
  assert.equal(quemAtende(p.cfg, 'leitor'), 'kit local leitor');
  assert.equal(quemAtende(p.cfg, 'escriba'), 'kit local escriba');
});

test('quemAtende com local desligado, papel fora de papeis e projeto sem kit volta para a nuvem', (t) => {
  const desligado = comLocal(t, { local: { ativo: false } });
  assert.equal(quemAtende(desligado.cfg, 'leitor'), 'agente leitor');
  assert.equal(quemAtende(desligado.cfg, 'escriba'), 'agente escriba');
  const semPapel = comLocal(t, { local: { papeis: ['programar'] } });
  assert.equal(quemAtende(semPapel.cfg, 'leitor'), 'agente leitor');
  assert.equal(quemAtende(semPapel.cfg, 'escriba'), 'agente escriba');
  const semKit = { ativo: false, local: { ...LOCAL } };
  assert.equal(quemAtende(semKit, 'leitor'), 'agente leitor');
  assert.equal(quemAtende(semKit, 'escriba'), 'agente escriba');
});

test('processarFila com item livre e local ligado manda usar kit local escriba', (t) => {
  const p = comLocal(t);
  itemLivre(p);
  const r = processarFila(p.cfg);
  assert.equal(r.precisaLlm, true);
  assert.match(r.texto, /kit local escriba/);
  assert.doesNotMatch(r.texto, /agente escriba liberado/);
});

test('procurarDireto com consulta semântica e local ligado manda usar kit local leitor', (t) => {
  const p = comLocal(t);
  const r = procurarDireto(p.cfg, { consulta: SEMANTICA, registrarNoEstado: false });
  assert.match(r.texto, /MODO: ESCALAR PARA LEITOR LLM/);
  assert.match(r.texto, /kit local leitor/);
});

test('leitor com busca objetiva e local ligado recebe motivo com procurar e kit local leitor', (t) => {
  const p = comLocal(t);
  const r = decidirGateLeitor({ cfg: p.cfg, prompt: 'Onde está emitir?' });
  assert.equal(r.permitir, false);
  assert.match(r.motivo, /procurar/);
  assert.match(r.motivo, /kit local leitor/);
});

test('arquivo grande lido pelo orquestrador com local ligado avisa com kit local leitor', (t) => {
  const p = comLocal(t, { arquivos: { 'src/gigante.log': 'linha de log grande\n'.repeat(4000) } });
  const aviso = antes({ acao: 'ler', caminho: path.join(p.raiz, 'src', 'gigante.log'), cfg: p.cfg, ia: 'claude' });
  assert.match(aviso || '', /kit local leitor --ler /);
});
