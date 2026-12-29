import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { projeto } from './apoio.mjs';
import { anotarPendentes, lerPendentes } from '../nucleo/aprendizados.mjs';
import { lerAtividades, listarProjetos, painelAtivo, registrarAtividade } from '../nucleo/atividade.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { encerrar, preparar, vincular } from '../nucleo/despacho.mjs';
import { antes, depoisDeEditar } from '../nucleo/eventos.mjs';
import { executarLocal, montarPedidoLocal } from '../nucleo/local.mjs';
import { listarMelhorias, registrar as registrarMelhoria } from '../nucleo/melhorias.mjs';
import { iniciarServidorPainel } from '../nucleo/painel.mjs';
import { estaPausado, lerPendencias, registrarPendencia } from '../nucleo/rodar.mjs';

test('atividade: mascara segredos, respeita KIT_SEM_REGISTRO e registra projeto automaticamente', (t) => {
  const p = projeto();
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  const gravou = registrarAtividade(cfg, {
    tipo: 'acao',
    ia: 'claude',
    agente: 'programador',
    task: 'T-012',
    detalhe: 'shell curl -H "ghp_123456789012345678901234567890123456" --password segredo_abc',
  });
  assert.equal(gravou, true);

  process.env.KIT_SEM_REGISTRO = '1';
  t.after(() => { delete process.env.KIT_SEM_REGISTRO; });
  assert.equal(registrarAtividade(cfg, { tipo: 'acao', ia: 'claude', detalhe: 'nao deve gravar' }), false);
  delete process.env.KIT_SEM_REGISTRO;

  const itens = lerAtividades({ projeto: path.basename(p.raiz) });
  assert.equal(itens.length, 1);
  assert.ok(!itens[0].detalhe.includes('ghp_1234567890'));
  assert.ok(!itens[0].detalhe.includes('segredo_abc'));
  assert.match(itens[0].detalhe, /\[REDACTED\]/);

  const projs = listarProjetos();
  assert.ok(projs.some((x) => x.nome === path.basename(p.raiz)));
});

test('atividade: registra ciclo completo de subagente de nuvem (delegar, inicio, acao, bloqueio, edicao, fim)', (t) => {
  const p = projeto();
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  const prep = preparar({ cfg, agente: 'programador', prompt: 'TASK: T-012\nImplemente cfop', ia: 'antigravity', cli: 'kit' });
  assert.ok(prep.prompt);
  vincular(cfg, 'ag-1', 'programador', prep.prompt);

  assert.equal(antes({ cfg, ia: 'antigravity', agenteId: 'ag-1', agente: 'programador', sub: true, acao: 'ler', caminho: path.join(p.raiz, 'src/cte.mjs') }), null);
  const negado = antes({ cfg, ia: 'antigravity', agenteId: 'ag-1', agente: 'programador', sub: true, acao: 'ler', caminho: path.join(p.raiz, '.env') });
  assert.ok(negado);
  depoisDeEditar(path.join(p.raiz, 'src/cfop.mjs'), 'ag-1');
  encerrar(cfg, 'ag-1', 'FEITO: pronto');

  const tipos = lerAtividades({ projeto: path.basename(p.raiz) }).map((x) => x.tipo);
  for (const esperado of ['delegar', 'inicio', 'acao', 'bloqueio', 'edicao', 'fim']) {
    assert.ok(tipos.includes(esperado), `faltou evento ${esperado} em ${tipos.join(', ')}`);
  }
});

test('painel: sobe em 127.0.0.1, responde HTML e /api/estado, envia SSE ao vivo e limpa painelAtivo ao fechar', async (t) => {
  const p = projeto();
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  const prep = preparar({ cfg, agente: 'leitor', prompt: 'LER: src/cte.mjs\nResuma como funciona cte', ia: 'claude', cli: 'kit' });
  vincular(cfg, 'ag-live', 'leitor', prep.prompt);

  assert.equal(painelAtivo({ forcar: true }), false);

  const painel = await iniciarServidorPainel({
    porta: 0,
    raiz: p.raiz,
    ollamaStatus: async (url) => ({ online: true, url, modelos: [{ nome: 'qwen3:8b' }], carregados: [{ nome: 'qwen3:8b', vramGb: 5.2, totalGb: 5.2 }] }),
  });
  t.after(() => painel.fechar());

  assert.equal(painel.host, '127.0.0.1');
  assert.equal(painelAtivo({ forcar: true }), true);

  const htmlRes = await fetch(painel.url);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /Kit de Agentes/);

  const apiRes = await fetch(`${painel.url}/api/estado`);
  assert.equal(apiRes.status, 200);
  const estado = await apiRes.json();
  assert.equal(estado.ollama.online, true);
  assert.equal(estado.agentesAtivos.length, 1);
  assert.equal(estado.agentesAtivos[0].agente, 'leitor');
  assert.ok(estado.projetos.some((x) => x.nome === path.basename(p.raiz)));

  // Conecta no SSE e dispara novo evento para confirmar entrega em tempo real
  const recebido = await new Promise((ok, falha) => {
    const req = http.get(`${painel.url}/api/eventos`, (res) => {
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('event: atividade') && buf.includes('teste-sse-vivo')) {
          req.destroy();
          ok(buf);
        }
      });
      setTimeout(() => {
        registrarAtividade(cfg, { tipo: 'acao', ia: 'claude', agente: 'leitor', detalhe: 'teste-sse-vivo' });
      }, 100);
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') falha(e); });
    setTimeout(() => { req.destroy(); falha(new Error('timeout aguardando SSE')); }, 4000);
  });
  assert.match(recebido, /teste-sse-vivo/);

  await painel.fechar();
  assert.equal(painelAtivo({ forcar: true }), false);
});

test('painel + local: Ollama usa stream:true só com painel aberto e reconstrói a resposta fielmente sem tokens extras', async (t) => {
  const recebidos = [];
  const ollamaMock = http.createServer(async (req, res) => {
    const partes = [];
    for await (const chunk of req) partes.push(chunk);
    const body = JSON.parse(Buffer.concat(partes).toString('utf8'));
    recebidos.push(body);
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ model: body.model, message: { role: 'assistant', thinking: 'analisando ' }, done: false })}\n`);
      res.write(`${JSON.stringify({ model: body.model, message: { role: 'assistant', thinking: 'o arquivo' }, done: false })}\n`);
      res.write(`${JSON.stringify({ model: body.model, message: { role: 'assistant', content: 'ACHADO: ' }, done: false })}\n`);
      res.write(`${JSON.stringify({ model: body.model, message: { role: 'assistant', content: 'src/cte.mjs:1' }, done: false })}\n`);
      res.write(`${JSON.stringify({ model: body.model, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 120, eval_count: 25, eval_duration: 500_000_000 })}\n`);
      res.end();
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: body.model,
        message: { role: 'assistant', content: 'ACHADO: src/cte.mjs:1' },
        done: true, done_reason: 'stop', prompt_eval_count: 120, eval_count: 25, eval_duration: 500_000_000,
      }));
    }
  });
  await new Promise((ok) => ollamaMock.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => ollamaMock.close(ok)));
  const { port } = ollamaMock.address();

  const p = projeto({ config: { local: { ativo: true, leitorPorMapa: false, url: `http://127.0.0.1:${port}`, modelo: 'qwen3:8b' } } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  // 1) Sem painel aberto: stream permanece false
  const rSem = await executarLocal({ cfg, agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Onde está cte?' }) });
  assert.equal(recebidos[0].stream, false);
  assert.match(rSem.resposta, /ACHADO: src\/cte\.mjs:1/);

  // 2) Com painel aberto: stream liga automaticamente, grava pensamento/texto ao vivo e entrega a mesma resposta
  const painel = await iniciarServidorPainel({ porta: 0, raiz: p.raiz, ollamaStatus: async (url) => ({ online: true, url, modelos: [], carregados: [] }) });
  t.after(() => painel.fechar());
  assert.equal(painelAtivo({ forcar: true }), true);

  const rCom = await executarLocal({ cfg, agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Onde está cte?' }) });
  assert.equal(recebidos[1].stream, true);
  // Mesmo prompt exato (descontando só o ID aleatório do despacho): zero tokens extras
  const norm = (msgs) => msgs.map((m) => ({ ...m, content: m.content.replace(/\[kit:[0-9a-f]{8}\]/g, '[kit:ID]') }));
  assert.deepEqual(norm(recebidos[1].messages), norm(recebidos[0].messages));
  assert.match(rCom.resposta, /ACHADO: src\/cte\.mjs:1/);
  assert.equal(rCom.picoContexto, 120);

  const atividades = lerAtividades({ projeto: path.basename(p.raiz) });
  const streams = atividades.filter((x) => x.tipo === 'stream');
  const passos = atividades.filter((x) => x.tipo === 'passo');
  assert.ok(streams.some((x) => x.extra?.canal === 'pensamento' && x.extra?.trecho.includes('analisando')));
  assert.ok(streams.some((x) => x.extra?.canal === 'texto' && x.extra?.trecho.includes('ACHADO: src/cte.mjs:1')));
  assert.ok(passos.some((x) => x.extra?.promptTokens === 120 && x.extra?.modelo === 'qwen3:8b'));
});

test('painel: ações POST exigem token e origin válido e operam pendências, aprendizados, melhorias e pausa', async (t) => {
  const p = projeto();
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  registrarPendencia(cfg.principal, { id: 'T-012', motivo: 'confirmar regra fiscal' });
  anotarPendentes(cfg, ['## Regra fiscal\nTIPO: decisao\nCAUSA: x\nSOLUCAO: y']);
  registrarMelhoria(cfg, { tipo: 'bloqueio', texto: 'bloqueio painel teste', alvo: 'x', ia: 'claude' });
  const [mel] = listarMelhorias({ projeto: path.basename(cfg.principal) });

  const painel = await iniciarServidorPainel({
    porta: 0,
    raiz: p.raiz,
    ollamaStatus: async (url) => ({ online: false, url, erro: 'off', modelos: [], carregados: [] }),
  });
  t.after(() => painel.fechar());

  // Sem token -> 403
  const semToken = await fetch(`${painel.url}/api/rodar/pausar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ raiz: cfg.principal, pausar: true }),
  });
  assert.equal(semToken.status, 403);

  // Origin externa -> 403
  const origemRuim = await fetch(`${painel.url}/api/rodar/pausar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-kit-token': painel.token, origin: 'https://evil.example' },
    body: JSON.stringify({ raiz: cfg.principal, pausar: true }),
  });
  assert.equal(origemRuim.status, 403);

  const post = (rota, body) => fetch(`${painel.url}${rota}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-kit-token': painel.token },
    body: JSON.stringify(body),
  });

  // Pausar fila
  assert.equal((await post('/api/rodar/pausar', { raiz: cfg.principal, pausar: true })).status, 200);
  assert.equal(estaPausado(cfg.principal), true);

  // Resolver pendência
  assert.equal((await post('/api/pendencias/resolver', { raiz: cfg.principal, id: 'T-012' })).status, 200);
  assert.equal(lerPendencias(cfg.principal).length, 0);

  // Aprovar aprendizado
  assert.equal((await post('/api/aprendizados/resolver', { raiz: cfg.principal, indices: [1], descartar: false })).status, 200);
  assert.equal(lerPendentes(cfg).length, 0);

  // Resolver melhoria como normal
  assert.equal((await post('/api/melhorias/resolver', { chaves: [mel.chave], normal: true })).status, 200);
  assert.equal(listarMelhorias({ projeto: path.basename(cfg.principal) }).some((x) => x.chave === mel.chave), false);
});
