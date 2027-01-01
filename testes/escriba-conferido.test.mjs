import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { enfileirar, lerFila, lerPendentes, resolverPendentes } from '../nucleo/aprendizados.mjs';
import { encerrar, preparar, vincular } from '../nucleo/despacho.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { mockOllama, projeto } from './apoio.mjs';

const usar = (t) => { const p = projeto(); t.after(p.fim); return p; };

// Fila real: enfileira, entrega ao escriba, liga a sessão e devolve o retorno do encerrar.
const rodar = (p, itens, resposta) => {
  enfileirar(p.raiz, itens, { task: 'T-029', data: '2027-01-01', agente: 'programador' });
  const r = preparar({ cfg: p.cfg, agente: 'escriba', prompt: 'organize', ia: 'claude', cli: 'kit' });
  vincular(p.cfg, 'e1', 'escriba', r.prompt);
  return encerrar(p.cfg, 'e1', resposta);
};

const item = (texto, tipo = 'bug') => ({ tipo, texto });
const secao = (titulo, sintoma, { geral = 'nao', origem = '' } = {}) => [
  `## ${titulo}`, 'TIPO: bug', `SINTOMA: ${sintoma}`, 'CAUSA: x', 'SOLUCAO: y',
  ...(origem ? [`ORIGEM: ${origem}`] : []), `GERAL: ${geral}`,
].join('\n');
const resposta = (n, notas) => `PENDENTES: ${n}\nVEREDITO: OK\n\n${notas.join('\n\n')}`;

// Todos os .md do cofre, para conferir o que foi aprovado.
const md = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? md(path.join(dir, e.name))
  : e.name.endsWith('.md') ? [path.join(dir, e.name)] : [])) : []);

test('escriba: só entra nota que veio de item da fila; item sem nota entra cru', (t) => {
  const p = usar(t);
  const itens = [
    item('Rejeicao 539 no CT-e duplicado ao reenviar nota com chave repetida'),
    item('Timeout no MSBuild paralelo quando dois builds usam a mesma pasta temp'),
    item('Encoding Delphi corrompido ao gravar acento em arquivo pas com UTF-8'),
    item('CFOP interestadual sem normalizar UF maiuscula antes de comparar na emissao'),
    item('Pool de conexoes esgotado no servico de emissao sem limite configurado'),
  ];
  const notas = [
    secao('Rejeicao 539 no reenvio', itens[0].texto),
    secao('Timeout no MSBuild paralelo', itens[1].texto),
    secao('Encoding Delphi corrompido', itens[2].texto),
    secao('Planilha de custos', 'planilha de custos desatualizada no fechamento mensal'),
    secao('Backup noturno', 'backup noturno nao roda quando o disco cheio'),
    secao('Certificado vencido', 'certificado digital vencido bloqueia a assinatura do lote'),
    secao('Impressora fiscal', 'impressora fiscal some depois de atualizar o driver'),
    secao('Tela congelada', 'tela de pedidos congela ao filtrar por transportadora'),
  ];
  const r = rodar(p, itens, resposta(8, notas));
  assert.equal(r.escriba.recusadas.length, 5);
  const pends = lerPendentes(p.cfg);
  assert.equal(pends.length, 5);
  assert.equal(pends.filter((s) => /^FILA: /m.test(s)).length, 3);
  assert.equal(pends.filter((s) => /^SEM NOTA:/m.test(s)).length, 2);
});

test('escriba: ORIGEM que o modelo inventou sai trocada pela task e data do item', (t) => {
  const p = usar(t);
  const it = item('Rejeicao 539 no CT-e duplicado ao reenviar nota com chave repetida');
  rodar(p, [it], resposta(1, [secao('Rejeicao 539 no reenvio', it.texto, { origem: '2026-12-17' })]));
  const pend = lerPendentes(p.cfg)[0];
  assert.match(pend, /^ORIGEM: T-029 · 2027-01-01$/m);
  assert.doesNotMatch(pend, /2026-12-17/);
});

test('escriba: PENDENTES: 0 com VEREDITO: OK e 1 item na fila grava o item cru e esvazia a fila', (t) => {
  const p = usar(t);
  rodar(p, [item('Pool de conexoes esgotado no servico de emissao sem limite configurado')], 'PENDENTES: 0\nVEREDITO: OK');
  const pends = lerPendentes(p.cfg);
  assert.equal(pends.length, 1);
  assert.match(pends[0], /^SEM NOTA:/m);
  assert.equal(lerFila(p.raiz).length, 0);
});

test('escriba: uma nota que cobre 2 itens gera 2 linhas FILA e nenhum SEM NOTA', (t) => {
  const p = usar(t);
  const a = item('Rejeicao 539 chave duplicada no cte ao reenviar');
  const b = item('Timeout msbuild paralelo com dois builds na mesma pasta temp');
  rodar(p, [a, b], resposta(1, [secao('Rejeicao e timeout', `${a.texto} ${b.texto}`)]));
  const pends = lerPendentes(p.cfg);
  assert.equal(pends.length, 1);
  assert.equal(pends[0].split('\n').filter((l) => /^FILA: /.test(l)).length, 2);
  assert.doesNotMatch(pends[0], /^SEM NOTA:/m);
});

test('escriba: nota com título de nota já aprovada entra com " (2)"', (t) => {
  const p = usar(t);
  p.nota('Kit/Projetos/Loja/Aprendizados/X.md', '## Titulo\nConteudo aprovado bem longo sobre outro assunto completamente diferente do item da fila.\n');
  const it = item('Rejeicao 539 chave duplicada no cte ao reenviar');
  rodar(p, [it], resposta(1, [secao('Titulo', it.texto)]));
  const pends = lerPendentes(p.cfg);
  assert.equal(pends.length, 1);
  assert.match(pends[0], /^## Titulo \(2\)$/m);
});

test('escriba: dois itens com os mesmos 90 primeiros caracteres e sem nota viram 2 pendentes', (t) => {
  const p = usar(t);
  const prefixo = 'erro no envio cte '.repeat(5);
  assert.equal(prefixo.length, 90);
  rodar(p, [
    item(`${prefixo}chave duplicada protocolo rejeitado`),
    item(`${prefixo}timeout conexao pool esgotado`),
  ], 'PENDENTES: 0\nVEREDITO: OK');
  assert.equal(lerPendentes(p.cfg).length, 2);
});

test('escriba: nota aprovada não leva FILA nem SEM NOTA para o Obsidian', (t) => {
  const p = usar(t);
  const a = item('Rejeicao 539 chave duplicada no cte ao reenviar');
  const b = item('Pool de conexoes esgotado no servico de emissao sem limite configurado');
  rodar(p, [a, b], resposta(1, [secao('Rejeicao 539 no reenvio', a.texto)]));
  assert.equal(lerPendentes(p.cfg).length, 2);
  resolverPendentes(p.cfg, 'todos');
  const arquivos = md(p.cofre);
  assert.ok(arquivos.length >= 2);
  for (const f of arquivos) {
    const texto = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(texto, /^FILA:/m, f);
    assert.doesNotMatch(texto, /^SEM NOTA:/m, f);
  }
});

test('escriba: GERAL: sim continua sim quando o caminho do projeto só aparece na linha FILA', (t) => {
  const p = usar(t);
  const it = item('ao emitir cte o arquivo src/cte.mjs devolve nulo quando falta ncm');
  rodar(p, [it], resposta(1, [secao('CTe devolve nulo sem NCM', 'ao emitir cte o arquivo devolve nulo quando falta ncm', { geral: 'sim' })]));
  const pend = lerPendentes(p.cfg)[0];
  assert.match(pend, /^FILA: .*src\/cte\.mjs/m);
  assert.match(pend, /^GERAL: sim$/m);
});

test('escriba: evento de fim repetido não duplica pendentes', (t) => {
  const p = usar(t);
  const it = item('Rejeicao 539 chave duplicada no cte ao reenviar');
  const resp = resposta(1, [secao('Rejeicao 539 no reenvio', it.texto)]);
  rodar(p, [it], resp);
  assert.equal(lerPendentes(p.cfg).length, 1);
  encerrar(p.cfg, 'e1', resp);
  assert.equal(lerPendentes(p.cfg).length, 1);
});

test('escriba: resposta sem seção válida com PENDENTES: 1 guarda a fila', (t) => {
  const p = usar(t);
  rodar(p, [item('Pool de conexoes esgotado no servico de emissao sem limite configurado')], 'PENDENTES: 1\nVEREDITO: OK');
  assert.equal(lerFila(p.raiz).length, 1);
  assert.equal(lerPendentes(p.cfg).length, 0);
});

// Escriba local: a resposta dele termina com o que o kit conferiu, não só com o relato do modelo.
const LOCAL = { ativo: true, modelo: 'm', fallback: '', papeis: ['anotar'], modelosPorPapel: { anotar: 'm' }, leitorPorMapa: false };
const comLocal = (t) => { const p = projeto({ config: { local: LOCAL } }); t.after(p.fim); return p; };
const rodarLocal = (p, content) => executarLocal({
  cfg: p.cfg,
  agente: 'escriba',
  pedido: montarPedidoLocal({ task: '', instrucao: 'organize a fila' }),
  fetchFn: mockOllama(Array.from({ length: 8 }, () => ({ message: { role: 'assistant', content } }))).fetchFn,
});

test('escriba local: CONFERIDO PELO KIT mostra o que entrou e o título da nota recusada', async (t) => {
  const p = comLocal(t);
  enfileirar(p.raiz, [item('Pool de conexoes esgotado no servico de emissao sem limite configurado')], { task: 'T-032', data: '2027-01-02', agente: 'programador' });
  const notas = [
    secao('Pool de conexoes esgotado', 'Pool de conexoes esgotado no servico de emissao sem limite configurado'),
    secao('Impressora fiscal some depois do driver', 'impressora fiscal some depois de atualizar o driver'),
  ];
  const r = await rodarLocal(p, resposta(2, notas));
  assert.match(r.resposta, /CONFERIDO PELO KIT/);
  assert.match(r.resposta, /entraram nos pendentes: 1/);
  assert.match(r.resposta, /Impressora fiscal some depois do driver/);
});

test('escriba local: só a nota verdadeira deixa o bloco sem recusada nem sem nota', async (t) => {
  const p = comLocal(t);
  enfileirar(p.raiz, [item('Pool de conexoes esgotado no servico de emissao sem limite configurado')], { task: 'T-032', data: '2027-01-02', agente: 'programador' });
  const r = await rodarLocal(p, resposta(1, [secao('Pool de conexoes esgotado', 'Pool de conexoes esgotado no servico de emissao sem limite configurado')]));
  assert.match(r.resposta, /CONFERIDO PELO KIT/);
  assert.doesNotMatch(r.resposta, /recusadas|sem nota do escriba/);
});

test('escriba local: fila resolvida na triagem não ganha o bloco CONFERIDO PELO KIT', async (t) => {
  const p = comLocal(t);
  enfileirar(p.raiz, [{ tipo: 'falha', texto: 'bloqueado pelo kit: programador não altera teste' }], { task: 'T-032', data: '2027-01-02', agente: 'programador' });
  const r = await rodarLocal(p, 'PENDENTES: 0\nDESCARTADOS: 1 (queixa de bloqueio do próprio kit)\nVEREDITO: OK');
  assert.doesNotMatch(r.resposta, /CONFERIDO PELO KIT/);
});
