import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { mockOllama, projeto } from './apoio.mjs';
import { lerConfig } from '../nucleo/config.mjs';
import { custos } from '../nucleo/custo.mjs';
import { lerEstado } from '../nucleo/estado.mjs';
import { aoIniciar } from '../nucleo/eventos.mjs';
import { definirModeloLocal, executarLocal, extrairToolCallsDoTexto, ferramentasDoPerfil, ligarOllama, montarPedidoLocal, postarSemTeto, resolverAgenteLocal } from '../nucleo/local.mjs';
import { listarMelhorias } from '../nucleo/melhorias.mjs';
import { perfilDe } from '../nucleo/escopo.mjs';

test('local: resolve nomes de papel e agente e expõe só ferramentas do perfil', () => {
  assert.equal(resolverAgenteLocal('ler'), 'leitor');
  assert.equal(resolverAgenteLocal('programar'), 'programador');
  assert.equal(resolverAgenteLocal('anotar'), 'escriba');
  assert.equal(resolverAgenteLocal('programador-tributos'), 'programador-tributos');

  const leitor = ferramentasDoPerfil(perfilDe('leitor')).map((t) => t.function.name);
  assert.deepEqual(leitor, ['ler_arquivo', 'buscar_texto', 'listar_arquivos']);

  const prog = ferramentasDoPerfil(perfilDe('programador')).map((t) => t.function.name);
  assert.ok(prog.includes('editar_arquivo'));
  assert.ok(prog.includes('escrever_arquivo'));
  assert.ok(prog.includes('executar_comando'));
});

test('local: programador lê, cria arquivo no escopo, respeita bloqueio de segredo/fora de ARQ e grava edição no estado', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'qwen3:8b', fallback: 'qwen2.5-coder:7b' } } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  const { fetchFn, chamadas } = mockOllama([
    // Passo 1: tenta ler .env (bloqueado) e cria src/cfop.mjs (permitido em ARQ)
    {
      eval_count: 40,
      eval_duration: 1_000_000_000,
      message: {
        role: 'assistant',
        content: '',
        tool_calls: [
          { function: { name: 'ler_arquivo', arguments: { caminho: '.env' } } },
          { function: { name: 'escrever_arquivo', arguments: { caminho: 'src/outro.mjs', conteudo: 'hack' } } },
          { function: { name: 'escrever_arquivo', arguments: { caminho: 'src/cfop.mjs', conteudo: 'export function validarCfop() { return ""; }\n' } } },
        ],
      },
    },
    // Passo 2: devolve resposta final com tag <think> que deve ser removida
    {
      eval_count: 30,
      eval_duration: 500_000_000,
      message: {
        role: 'assistant',
        content: '<think>raciocínio interno</think>\nFEITO: implementado validarCfop\nARQ: src/cfop.mjs\nTESTES: não rodei: teste unitário mockado',
      },
    },
  ]);

  const r = await executarLocal({
    cfg,
    agente: 'programador',
    pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Implemente validarCfop' }),
    fetchFn,
  });

  assert.equal(r.modelo, 'qwen3:8b');
  assert.equal(r.passos, 2);
  assert.equal(r.usouFallback, false);
  assert.ok(!r.resposta.includes('<think>'));
  assert.match(r.resposta, /FEITO: implementado validarCfop/);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8'), 'export function validarCfop() { return ""; }\n');
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/outro.mjs'), 'utf8'), 'export const x = 1;\n');

  // Conferir que o segundo turno recebeu os bloqueios do kit nas mensagens de tool
  const toolMsgs = chamadas[1].body.messages.filter((m) => m.role === 'tool');
  assert.match(toolMsgs[0].content, /\[kit\].*segredo/);
  assert.match(toolMsgs[1].content, /\[kit\].*fora de ARQ/);
  assert.match(toolMsgs[2].content, /^OK: src\/cfop\.mjs gravado/);

  // Estado do kit registrou a edição
  const estado = lerEstado(cfg.principal);
  const esperado = path.join(p.raiz, 'src/cfop.mjs').replaceAll('\\', '/');
  assert.ok(estado.sujo[esperado], `esperava ${esperado} em ${Object.keys(estado.sujo).join(', ')}`);
});

test('local: troca automaticamente para o modelo fallback quando o principal falha com 404/timeout', async (t) => {
  const p = projeto({ config: { local: { ativo: true, leitorPorMapa: false, modelo: 'qwen3:8b', fallback: 'qwen2.5-coder:7b' } } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);
  const logs = [];

  const { fetchFn, chamadas } = mockOllama([
    async () => ({ ok: false, status: 404, async text() { return 'model "qwen3:8b" not found'; } }),
    {
      eval_count: 20,
      eval_duration: 500_000_000,
      message: { role: 'assistant', content: 'FEITO: resumo pelo fallback\nARQ: nenhum' },
    },
  ]);

  const r = await executarLocal({
    cfg,
    agente: 'leitor',
    pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Resuma src/cte.mjs' }),
    fetchFn,
    log: (m) => logs.push(m),
  });

  assert.equal(r.modelo, 'qwen2.5-coder:7b');
  assert.equal(r.usouFallback, true);
  assert.equal(chamadas[0].body.model, 'qwen3:8b');
  assert.equal(chamadas[1].body.model, 'qwen2.5-coder:7b');
  assert.ok(logs.some((l) => l.includes('fallback')));
});

test('local: verificador grava veredito no estado e aoIniciar anuncia papéis locais', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'qwen3:8b', fallback: 'qwen2.5-coder:7b', papeis: ['ler', 'verificar'] } } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  assert.match(aoIniciar(cfg), /Local \(Ollama qwen3:8b · fallback qwen2\.5-coder:7b\): delegue ler, verificar/);

  const { fetchFn } = mockOllama([
    {
      eval_count: 15,
      eval_duration: 300_000_000,
      message: { role: 'assistant', content: 'VEREDITO: APROVADO\nTESTES: npm test → passou' },
    },
  ]);

  const r = await executarLocal({
    cfg,
    agente: 'verificador',
    pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Verifique T-012' }),
    fetchFn,
  });

  assert.equal(r.encerrado?.veredito, 'APROVADO');
  assert.equal(lerEstado(cfg.principal).vereditos['T-012']?.verificador?.veredito, 'APROVADO');
});

test('local: definirModeloLocal grava padrao.json e permite trocar modelo principal', (t) => {
  const p = projeto();
  t.after(p.fim);
  const r = definirModeloLocal({ raiz: p.raiz, projeto: true, modelo: 'qwen2.5-coder:7b', fallback: 'qwen3:8b' });
  assert.equal(r.local.modelo, 'qwen2.5-coder:7b');
  assert.equal(r.local.fallback, 'qwen3:8b');
  const atualizado = lerConfig(p.raiz);
  assert.equal(atualizado.local.ativo, true);
  assert.equal(atualizado.local.modelo, 'qwen2.5-coder:7b');
});

test('local: interpreta tool call emitido como JSON no texto (estilo qwen2.5-coder)', async (t) => {
  const permitidas = new Set(['ler_arquivo']);
  const c = extrairToolCallsDoTexto('{"name": "ler_arquivo", "arguments": {"caminho": "src/cte.mjs"}}', permitidas);
  assert.equal(c.length, 1);
  assert.equal(c[0].function.name, 'ler_arquivo');

  const p = projeto({ config: { local: { ativo: true, leitorPorMapa: false, modelo: 'qwen2.5-coder:7b' } } });
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);
  const { fetchFn } = mockOllama([
    { message: { role: 'assistant', content: '{"name": "ler_arquivo", "arguments": {"caminho": "src/cte.mjs"}}' } },
    { message: { role: 'assistant', content: 'ACHADO: emitir\nONDE: src/cte.mjs:1' } },
  ]);
  const r = await executarLocal({
    cfg,
    agente: 'leitor',
    pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Ache a função em src/cte.mjs' }),
    fetchFn,
  });
  assert.equal(r.passos, 2);
  assert.match(r.resposta, /ACHADO: emitir/);
});

test('local: ligarOllama só abre se estiver parado e nesta máquina, espera responder e falha com o motivo', async () => {
  const cfg = { local: { ativo: true, url: 'http://127.0.0.1:11434', papeis: ['ler'] } };
  let abriu = 0;
  const abrir = () => { abriu++; return () => ''; };
  const responde = (...seq) => { let i = 0; return async () => ({ online: seq[Math.min(i++, seq.length - 1)] }); };
  const op = { abrir, esperaMs: 30, intervaloMs: 1 };

  assert.equal((await ligarOllama({ local: { ...cfg.local, ativo: false } }, { ...op, status: () => { throw new Error('não deveria consultar'); } })).ok, true);
  assert.equal((await ligarOllama(cfg, { ...op, status: responde(true) })).ok, true);
  assert.equal(abriu, 0);

  // Responde na 2ª espera: com 30 ms, máquina ocupada estourava o prazo antes. A folga não demora, porque volta assim que responde.
  const ligou = await ligarOllama(cfg, { ...op, esperaMs: 10_000, status: responde(false, false, true) });
  assert.deepEqual([ligou.ok, ligou.ligou, abriu], [true, true, 1]);

  const mudo = await ligarOllama(cfg, { ...op, status: responde(false) });
  assert.equal(mudo.ok, false);
  assert.match(mudo.texto, /não respondeu/);
  assert.match((await ligarOllama(cfg, { ...op, status: responde(false), abrir: () => () => 'comando "ollama" não encontrado no PATH' })).texto, /não encontrado no PATH/);

  abriu = 0;
  const remoto = await ligarOllama({ local: { ...cfg.local, url: 'http://192.168.0.9:11434' } }, { ...op, status: responde(false) });
  assert.equal(remoto.ok, false);
  assert.match(remoto.texto, /outra máquina/);
  assert.equal(abriu, 0);
});

const chamar = (...cs) => ({ message: { role: 'assistant', content: '', tool_calls: cs.map(([name, args]) => ({ function: { name, arguments: args } })) } });
const bloqueiosDe = (p) => listarMelhorias({ projeto: path.basename(p.raiz) }).filter((g) => g.tipo === 'bloqueio').reduce((s, g) => s + g.vezes, 0);

test('local: mesma chamada recusada 3 vezes encerra com FALTA e entra uma vez na caixa de melhorias', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'qwen3:8b' } } });
  t.after(p.fim);
  const criar = (conteudo) => ['escrever_arquivo', { caminho: 'src/cfop.mjs', conteudo }];
  const { fetchFn, chamadas } = mockOllama([
    chamar(criar('export const a = 1;\n')),
    chamar(criar('v2'), criar('v2')), // iguais no mesmo passo contam uma vez
    chamar(['ler_arquivo', { caminho: 'src/cte.mjs' }]), // ler no meio não zera
    chamar(criar('v3')),
    chamar(criar('v4')),
  ]);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Implemente' }), fetchFn });

  assert.equal(r.passos, 5);
  assert.match(r.resposta, /^FALTA: .*3x.*src\/cfop\.mjs já existe: altere com editar_arquivo/);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8'), 'export const a = 1;\n');
  assert.equal(chamadas[2].body.messages.filter((m) => /^\[kit\]/.test(m.content)).length, 2); // toda repetição continua bloqueada
  assert.equal(bloqueiosDe(p), 1);
});

test('local: gravação aceita zera a contagem de recusas e alvos diferentes não somam', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'qwen3:8b' } } });
  t.after(p.fim);
  const fora = (caminho) => ['escrever_arquivo', { caminho, conteudo: 'x' }];
  const { fetchFn } = mockOllama([
    chamar(fora('src/outro.mjs')), chamar(fora('src/outro.mjs')),
    chamar(['escrever_arquivo', { caminho: 'src/cfop.mjs', conteudo: 'export const a = 1;\n' }]),
    chamar(fora('src/outro.mjs')), chamar(fora('src/outro.mjs')),
    chamar(fora('src/mais.mjs')),
    { message: { role: 'assistant', content: 'FEITO: ok' } },
  ]);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Implemente' }), fetchFn });
  assert.match(r.resposta, /^FEITO: ok/);
  assert.equal(bloqueiosDe(p), 2);
});

test('local: chamada ao Ollama não usa o fetch do Node (corta em 300 s); só o timeoutMs limita e leva ao fallback', async (t) => {
  const modelos = [];
  const srv = http.createServer(async (req, res) => {
    let corpo = '';
    for await (const c of req) corpo += c;
    const { model } = JSON.parse(corpo);
    modelos.push(model);
    if (model === 'lento') return; // nunca responde
    res.end(JSON.stringify({ message: { role: 'assistant', content: 'ACHADO: ação' } }));
  });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const p = projeto({ config: { local: { ativo: true, leitorPorMapa: false, url: `http://127.0.0.1:${srv.address().port}`, modelo: 'lento', fallback: 'rapido', timeoutMs: 1000 } } });
  const original = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('não deveria usar fetch'); };
  t.after(() => { globalThis.fetch = original; srv.closeAllConnections(); srv.close(); p.fim(); });

  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Resuma' }) });
  assert.deepEqual(modelos, ['lento', 'rapido']);
  assert.equal(r.usouFallback, true);
  assert.match(r.resposta, /ACHADO: ação/);

  const fechada = http.createServer();
  await new Promise((ok) => { fechada.listen(0, '127.0.0.1', ok); });
  const { port } = fechada.address();
  await new Promise((ok) => { fechada.close(ok); });
  await assert.rejects(postarSemTeto(`http://127.0.0.1:${port}/`, { body: '{}' }), /ECONNREFUSED/);
});

test('local: trecho "antigo" que não bate devolve o ponto mais parecido do arquivo', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'qwen3:8b' } }, arquivos: { 'src/cfop.mjs': 'const x = 1;\nexport function f() {\n    return x;\n}\n' } });
  t.after(p.fim);
  const editar = (antigo) => ['editar_arquivo', { caminho: 'src/cfop.mjs', antigo, novo: 'z' }];
  const { fetchFn, chamadas } = mockOllama([
    chamar(editar('export function f() {\n  return x;')),
    chamar(editar('nada disso existe')),
    { message: { role: 'assistant', content: 'FEITO: nada' } },
  ]);
  await executarLocal({ cfg: lerConfig(p.raiz), agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Corrija' }), fetchFn });
  assert.match(chamadas[1].body.messages.at(-1).content, /não encontrado[\s\S]*linhas 2-3[\s\S]*export function f\(\) \{\n {4}return x;$/);
  assert.match(chamadas[2].body.messages.at(-1).content, /não encontrado[\s\S]*buscar_texto/);
  assert.match(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8'), /return x/); // nada foi alterado
});

test('local: editar_arquivo aceita deslocamento uniforme de recuo, preserva indentação real e recusa ambíguo', async (t) => {
  const p = projeto({
    config: { local: { ativo: true, modelo: 'qwen3:8b' } },
    arquivos: { 'src/cfop.mjs': 'export function f() {\n    const valor = 10;\n    return valor + 1;\n}\n' },
  });
  t.after(p.fim);
  const { fetchFn, chamadas } = mockOllama([
    chamar(['editar_arquivo', {
      caminho: 'src/cfop.mjs',
      antigo: '  const valor = 10;  \n  return valor + 1;',
      novo: '  const valor = 20;\n  return valor + 2;',
    }]),
    { message: { role: 'assistant', content: 'FEITO: ok' } },
  ]);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Ajuste' }), fetchFn });
  assert.match(chamadas[1].body.messages.at(-1).content, /OK: src\/cfop\.mjs atualizado \(recuo ajustado\)\./);
  assert.equal(fs.readFileSync(path.join(p.raiz, 'src/cfop.mjs'), 'utf8'), 'export function f() {\n    const valor = 20;\n    return valor + 2;\n}\n');
  assert.match(r.resposta, /^FEITO: ok/);
});

test('local: resgata tool call após narração, cutuca resposta parada e usa opções seguras de código', async (t) => {
  const permitidas = new Set(['ler_arquivo']);
  const achado = extrairToolCallsDoTexto('Vou conferir o arquivo agora:\n{"name": "ler_arquivo", "arguments": {"caminho": "src/cte.mjs"}}', permitidas);
  assert.equal(achado.length, 1);
  assert.equal(achado[0].function.arguments.caminho, 'src/cte.mjs');

  const p = projeto({ config: { local: { ativo: true, leitorPorMapa: false, modelo: 'qwen3:8b', pensar: true, opcoes: { top_k: 20 } } } });
  t.after(p.fim);
  const { fetchFn, chamadas } = mockOllama([
    { prompt_eval_count: 1500, message: { role: 'assistant', content: 'Vou ler o arquivo src/cte.mjs agora:' } },
    { prompt_eval_count: 1800, message: { role: 'assistant', content: 'ACHADO: emitir\nONDE: src/cte.mjs:1' } },
  ]);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'leitor', pedido: montarPedidoLocal({ ler: 'src/cte.mjs', instrucao: 'Ache emitir' }), fetchFn });
  assert.equal(r.passos, 2);
  assert.equal(r.picoContexto, 1800);
  assert.equal(chamadas[0].body.options.repeat_penalty, 1.02);
  assert.equal(chamadas[0].body.options.min_p, 0.05);
  assert.equal(chamadas[0].body.options.top_k, 20);
  assert.equal(chamadas[0].body.options.num_predict, 4096);
  assert.equal(chamadas[0].body.think, true);
  assert.match(chamadas[1].body.messages.at(-1).content, /não chamou nenhuma ferramenta nem entregou o RETORNO/);
  assert.match(r.resposta, /ACHADO: emitir/);
});

test('local: compacta resultados antigos em lote proativamente quando prompt_eval_count chega a 78% do contexto', async (t) => {
  const p = projeto({ config: { local: { ativo: true, modelo: 'qwen3:8b', contexto: 10000 } } });
  t.after(p.fim);
  const ler = (inicio) => ({
    prompt_eval_count: 2000,
    message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'ler_arquivo', arguments: { caminho: 'src/grande.mjs', inicio, fim: inicio + 60 } } }] },
  });
  const { fetchFn, chamadas } = mockOllama([
    ler(400),
    ler(420),
    { prompt_eval_count: 8200, message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'ler_arquivo', arguments: { caminho: 'src/grande.mjs', inicio: 440, fim: 460 } } }] } },
    { prompt_eval_count: 4500, message: { role: 'assistant', content: 'FALTA: nada' } },
  ]);
  const r = await executarLocal({ cfg: lerConfig(p.raiz), agente: 'programador', pedido: montarPedidoLocal({ task: 'T-012', instrucao: 'Leia' }), fetchFn });
  assert.equal(r.picoContexto, 8200);
  const msgAntiga = chamadas[3].body.messages.find((m) => m.role === 'tool' && m.content.includes('retirado pelo kit'));
  assert.ok(msgAntiga, 'esperava compactação proativa antes de estourar');
  assert.match(msgAntiga.content, /de ler_arquivo/);

  // Telemetria local gravada em custo.jsonl aparece agregada por modelo em custos().locais.
  const resumoCusto = custos({ projeto: path.basename(p.raiz) });
  assert.ok(resumoCusto.locais.some((m) => m.modelo === 'qwen3:8b' && m.agente === 'programador' && m.picoContexto === 8200));
});
