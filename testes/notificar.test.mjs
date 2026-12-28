import assert from 'node:assert/strict';
import test from 'node:test';
import { lerConfig } from '../nucleo/config.mjs';
import { notificar } from '../nucleo/notificar.mjs';
import { estaPausado, pausarRodar, rodarFila } from '../nucleo/rodar.mjs';
import { projeto } from './apoio.mjs';

test('notificar: respeita filtro de eventos, mascara segredo no webhook e não lança erro', async () => {
  const chamadas = [];
  const cfg = {
    principal: '/tmp/proj',
    notificacoes: { ativo: true, desktop: false, som: false, webhook: 'https://hook.local/test', eventos: ['fim', 'critico'] },
  };
  const fetchFn = async (url, init) => {
    chamadas.push({ url, body: JSON.parse(init.body) });
    return { ok: true };
  };

  const filtrado = await notificar(cfg, { evento: 'disjuntor', mensagem: 'x' }, { fetchFn });
  assert.equal(filtrado.enviado, false);
  assert.equal(chamadas.length, 0);

  const ok = await notificar(cfg, { evento: 'fim', mensagem: 'falhou com api_key=segredo123456' }, { fetchFn });
  assert.equal(ok.enviado, true);
  assert.deepEqual(ok.canais, ['webhook']);
  assert.doesNotMatch(chamadas[0].body.mensagem, /segredo123456/);
  assert.match(chamadas[0].body.mensagem, /\[REDACTED\]/);

  // Falha no fetch nunca derruba o chamador.
  const falha = await notificar(cfg, { evento: 'critico', mensagem: 'oi' }, { fetchFn: async () => { throw new Error('offline'); } });
  assert.equal(falha.enviado, false);
});

test('rodarFila: pausa limpa via pausar.flag e dispara notificarFn no encerramento', (t) => {
  const p = projeto();
  t.after(p.fim);
  const cfg = lerConfig(p.raiz);

  pausarRodar(cfg.principal, true);
  assert.equal(estaPausado(cfg.principal), true);

  const avisos = [];
  let chamouSessao = 0;
  const r = rodarFila(cfg, {
    ia: 'antigravity',
    executarSessao: () => { chamouSessao++; return { status: 0, saida: '' }; },
    notificarFn: (_c, dados) => avisos.push(dados),
  });
  assert.equal(chamouSessao, 0);
  assert.equal(r.interrompidoPorPausa, true);
  assert.equal(estaPausado(cfg.principal), false);
  assert.match(r.texto, /pausada a pedido do usuário/);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].evento, 'fim');
});
