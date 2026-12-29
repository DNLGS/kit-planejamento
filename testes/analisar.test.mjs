import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { tratar as tratarAgy } from '../adaptadores/antigravity/hook.mjs';
import { analisarMetricas, formatarAnalise } from '../nucleo/analisar.mjs';
import { registrarAtividade } from '../nucleo/atividade.mjs';
import { custos, estimarCustoUsd, registrarExecucao } from '../nucleo/custo.mjs';
import { decidir, semCorteDeSaida } from '../nucleo/escopo.mjs';
import { registrar } from '../nucleo/melhorias.mjs';
import { montar } from '../nucleo/pacote.mjs';
import { projeto } from './apoio.mjs';

function comCasaTemp(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-analisar-'));
  const antesCasa = process.env.KIT_CASA;
  const antesSem = process.env.KIT_SEM_REGISTRO;
  process.env.KIT_CASA = casa;
  delete process.env.KIT_SEM_REGISTRO;
  t.after(() => {
    if (antesCasa === undefined) delete process.env.KIT_CASA; else process.env.KIT_CASA = antesCasa;
    if (antesSem !== undefined) process.env.KIT_SEM_REGISTRO = antesSem;
    fs.rmSync(casa, { recursive: true, force: true, maxRetries: 3 });
  });
  return casa;
}

test('antigravity: captura input_tokens/output_tokens/cache_read_tokens no nível raiz e estima custo de modelos Neon/Helium', (t) => {
  comCasaTemp(t);
  assert.ok(estimarCustoUsd('gemini-4-neon-high', { entrada: 100000, saida: 10000, cache: 50000 }, 'antigravity') > 0.2);
  assert.ok(estimarCustoUsd('gemini-helium-low', { entrada: 100000, saida: 10000, cache: 50000 }, 'antigravity') > 0.05);

  const p = projeto();
  t.after(p.fim);

  const del = tratarAgy({
    hookEventName: 'PreToolUse',
    cwd: p.raiz,
    conversationId: 'pai-1',
    toolCall: { name: 'invoke_subagent', args: { TypeName: 'revisor', Prompt: 'TASK: T-012' } },
  });
  const promptMarcado = del.overwrite?.Prompt || 'TASK: T-012';

  const transcript = path.join(p.raiz, 'transcript.jsonl');
  fs.writeFileSync(transcript, [
    JSON.stringify({ step_index: 1, source: 'USER', type: 'USER_INPUT', content: promptMarcado }),
    JSON.stringify({ step_index: 2, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 12000, cache_read_tokens: 48000, output_tokens: 800, tool_calls: [{ name: 'send_message', args: { Message: 'Conferi frete.\nVEREDITO: APROVADO' } }] }),
  ].join('\n'));

  // 1) send_message encerra com veredito e tokens; 2) Stop chega depois sem duplicar nem perder tokens.
  tratarAgy({
    hookEventName: 'PostToolUse',
    cwd: p.raiz,
    conversationId: 'sub-1',
    transcriptPath: transcript,
    toolCall: { name: 'send_message', args: { Message: 'Conferi frete.\nVEREDITO: APROVADO' } },
  });
  tratarAgy({
    hookEventName: 'Stop',
    cwd: p.raiz,
    conversationId: 'sub-1',
    transcriptPath: transcript,
    terminationReason: 'NO_TOOL_CALL',
  });

  const c = custos({ projeto: path.basename(p.raiz) });
  assert.equal(c.total.vezes, 1);
  assert.equal(c.total.tokensEntrada, 12000);
  assert.equal(c.total.tokensSaida, 800);
  assert.equal(c.total.tokensCache, 48000);
  assert.ok(c.total.custoUsd > 0.03);
});

test('pacote: pré-injeta trechos Windows-1252 para planejador sem shell e contexto LER para revisor', (t) => {
  const p = projeto();
  t.after(p.fim);
  // Bytes Windows-1252 ("cálculo de operação" com á=0xE1, ç=0xE7, ã=0xE3) -> não é UTF-8 válido.
  const bytesAnsi = Buffer.concat([
    Buffer.from('unit uCalc;\r\n// c'),
    Buffer.from([0xE1]),
    Buffer.from('lculo de opera'),
    Buffer.from([0xE7, 0xE3]),
    Buffer.from('o\r\ninterface\r\nimplementation\r\nend.\r\n'),
  ]);
  fs.writeFileSync(path.join(p.raiz, 'src', 'uCalc.pas'), bytesAnsi);

  const pktPlanejador = montar({
    cfg: p.cfg,
    ia: 'antigravity',
    agente: 'planejador',
    liberados: [{ caminho: 'src/uCalc.pas', faixa: [1, 5] }],
    cli: 'node cli.mjs',
  });
  assert.match(pktPlanejador, /# WINDOWS-1252 \(já decodificado em UTF-8/);
  assert.match(pktPlanejador, /cálculo de operação/);
  assert.doesNotMatch(pktPlanejador, /vá direto por shell/i);

  const pktRevisor = montar({
    cfg: p.cfg,
    ia: 'antigravity',
    agente: 'revisor',
    liberados: [{ caminho: 'src/uCalc.pas', faixa: [1, 5] }],
    cli: 'node cli.mjs',
  });
  assert.match(pktRevisor, /# CONTEXTO WINDOWS-1252 DE LER/);
  assert.match(pktRevisor, /cálculo de operação/);
});

test('escopo: tolera sufixo seguro de Write-Output $LASTEXITCODE no PowerShell, mas continua barrando comandos encadeados', (t) => {
  const base = 'powershell -NoProfile -ExecutionPolicy Bypass -File Testes\\build-teste.ps1 -Dpr Relatorios\\teste\\TestRelatorio.dpr';
  const p = projeto({ config: { comandos: { test: base } } });
  t.after(p.fim);

  assert.equal(semCorteDeSaida(`${base}; Write-Output "EXIT:$LASTEXITCODE"`), base);
  assert.equal(semCorteDeSaida(`${base} | Select-Object -Last 60; Write-Output "EXIT:$LASTEXITCODE"`), base);

  const ok = decidir({
    cfg: p.cfg,
    ia: 'antigravity',
    agente: 'programador',
    acao: 'shell',
    dir: p.raiz,
    cli: 'node cli.mjs',
    comando: `Set-Location "${p.raiz}"; ${base}; Write-Output "EXIT:$LASTEXITCODE"`,
  });
  assert.equal(ok, null);

  // Subexpressão ou comando extra continua barrado.
  const barrado = decidir({
    cfg: p.cfg,
    ia: 'antigravity',
    agente: 'programador',
    acao: 'shell',
    dir: p.raiz,
    cli: 'node cli.mjs',
    comando: `${base}; Write-Output "$(whoami) $LASTEXITCODE"`,
  });
  assert.ok(barrado);
});

test('analisar: cruza custo, atividade, melhorias e comparativo antes/depois da instalação', (t) => {
  const casa = comCasaTemp(t);
  const p = projeto();
  t.after(p.fim);
  const proj = path.basename(p.raiz);

  const instTs = Date.now() - 1000;
  const dirInst = path.join(casa, '.kit-agentes');
  fs.mkdirSync(dirInst, { recursive: true });
  fs.writeFileSync(path.join(dirInst, 'instalado.json'), JSON.stringify({ quando: new Date(instTs).toISOString(), ias: ['antigravity'] }));

  // Registro antes da instalação (simulado gravando direto em custo.jsonl).
  const arqCusto = path.join(dirInst, 'custo.jsonl');
  fs.writeFileSync(arqCusto, `${JSON.stringify({
    id: 'old-1',
    quando: new Date(instTs - 60000).toISOString(),
    projeto: proj,
    task: 'T-001',
    agente: 'revisor',
    ia: 'antigravity',
    ms: 90000,
    veredito: 'REPROVADO',
    ambiente: false,
  })}\n`);

  // Registro depois da instalação com tokens e aprovação.
  registrarExecucao(p.cfg, { id: 'new-1', task: 'T-002', agente: 'revisor', ia: 'antigravity', inicio: Date.now() - 20000 }, {
    veredito: 'APROVADO',
    uso: { modelo: 'gemini-4-neon-high', entrada: 10000, saida: 1000, cache: 40000 },
  });
  registrarAtividade(p.cfg, { tipo: 'acao', ia: 'antigravity', agente: 'orquestrador', detalhe: 'ler' });
  registrarAtividade(p.cfg, { tipo: 'acao', ia: 'antigravity', agente: 'revisor', detalhe: 'buscar' });
  registrarAtividade(p.cfg, { tipo: 'bloqueio', ia: 'antigravity', agente: 'revisor', detalhe: 'fora do escopo' });
  registrarAtividade(p.cfg, { tipo: 'teste', detalhe: 'PASSOU (3/3)' });
  registrarAtividade(p.cfg, { tipo: 'build', detalhe: 'PASSOU (12s)' });
  registrarAtividade(p.cfg, { tipo: 'verificar', detalhe: 'VEREDITO: APROVADO', extra: { veredito: 'APROVADO' } });
  registrar(p.cfg, { tipo: 'sugestao', texto: 'ajuste de teste', ia: 'antigravity', agente: 'revisor' });

  const d = analisarMetricas({ projeto: proj });
  assert.equal(d.resumo.execucoes, 2);
  assert.equal(d.resumo.aprovados, 1);
  assert.equal(d.resumo.reprovados, 1);
  assert.equal(d.resumo.taxaAprovacao, 50);
  assert.equal(d.resumo.taxaCacheHit, 80);
  assert.ok(d.resumo.custoUsd > 0);
  assert.equal(d.qualidade.testes.passou, 1);
  assert.equal(d.qualidade.builds.passou, 1);
  assert.equal(d.qualidade.builds.mediaSeg, 12);
  assert.equal(d.qualidade.verificacoes.aprovado, 1);
  assert.equal(d.atrito.acoesTotal, 2);
  assert.equal(d.atrito.acoesOrquestrador, 1);
  assert.equal(d.atrito.pctOrquestrador, 50);
  assert.equal(d.atrito.bloqueiosTotal, 1);
  assert.equal(d.atrito.taxaBloqueio, 50);
  assert.equal(d.atrito.melhoriasAbertas, 1);
  assert.ok(d.comparativoInstalacao);
  assert.equal(d.comparativoInstalacao.antes.execucoes, 1);
  assert.equal(d.comparativoInstalacao.depois.execucoes, 1);

  const texto = formatarAnalise(d);
  assert.match(texto, /ANÁLISE DO KIT/);
  assert.match(texto, /cache hit 80%/);
  assert.match(texto, /orquestrador 50%/);
  assert.match(texto, /ANTES vs DEPOIS DA ÚLTIMA INSTALAÇÃO/);
});
