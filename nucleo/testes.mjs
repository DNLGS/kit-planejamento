// Roda a suíte uma vez e gera um relatório curto (.kit/relatorio-testes.md) para a IA analisar.
// Uma suíte por vez no projeto, com TEMP próprio: scripts que compilam em pasta fixa quebram se rodarem juntos.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { registrarAtividade } from './atividade.mjs';
import { noCheckout } from './caminhos.mjs';
import { ESTOUROU, executarComLimite } from './comlimite.mjs';
import { edicoesDe } from './despacho.mjs';
import { atualizar, garantirPasta, textoDaTrava, travar } from './estado.mjs';
import { mascarar } from './seguranca.mjs';
import { guardarProva } from './vigia.mjs';

const ENTIDADES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const decodificar = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(?:#x([\da-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_, c, h, d, n) =>
  c !== undefined ? c : n ? ENTIDADES[n.toLowerCase()] : String.fromCodePoint(parseInt(h || d, h ? 16 : 10))).trim();
const atributo = (attrs, nome) => {
  const m = new RegExp(`(?:^|\\s)${nome}=(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? decodificar(m[1] ?? m[2]) : '';
};
const elemento = (nomes, f) => new RegExp(`<(${nomes})\\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:/>|>([\\s\\S]*?)</\\1>)`, f);

export function lerJUnit(xml) {
  return [...xml.matchAll(elemento('testcase', 'g'))].map(([, , attrs, corpo = '']) => {
    const nome = atributo(attrs, 'name');
    const classe = atributo(attrs, 'classname');
    const ruim = elemento('failure|error').exec(corpo);
    const achou = ruim || elemento('skipped').exec(corpo);
    const detalhe = achou ? decodificar(achou[3] || '') : '';
    return {
      nome: !classe || nome.startsWith(classe) ? nome : `${classe} › ${nome}`,
      tempo: Number(atributo(attrs, 'time')) || 0,
      status: ruim ? 'falhou' : achou ? 'pulado' : 'passou',
      mensagem: achou ? (atributo(achou[2], 'message') || detalhe).split('\n')[0].trim() || 'sem mensagem' : '',
      detalhe,
    };
  });
}

// Mesma mensagem costuma ser a mesma causa: um grupo só.
function agrupar(testes, comDetalhe) {
  const grupos = [...Map.groupBy(testes, (t) => t.mensagem)];
  const blocos = grupos.slice(0, 20).map(([msg, lista]) => {
    const nomes = lista.slice(0, 10).map((t) => `- ${t.nome}`);
    if (lista.length > 10) nomes.push(`- … +${lista.length - 10}`);
    const det = comDetalhe && lista[0].detalhe ? `\n\`\`\`\n${lista[0].detalhe.split('\n').slice(0, 15).join('\n')}\n\`\`\`` : '';
    return `### ${lista.length}× ${msg}\n${nomes.join('\n')}${det}`;
  });
  if (grupos.length > 20) blocos.push(`… +${grupos.length - 20} grupos`);
  return blocos.join('\n\n');
}

export function montarRelatorio({ raiz, comando, saida, testes, texto }) {
  const de = (s) => (testes || []).filter((t) => t.status === s);
  const falhou = de('falhou');
  const pulado = de('pulado');
  const status = saida !== 0 || falhou.length || (testes && !testes.length) ? 'FALHOU' : pulado.length ? 'INCOMPLETO' : 'PASSOU';
  const p = [`# Testes: ${status}`, `Projeto: ${raiz}\nComando: \`${comando}\` (saída ${saida})\nData: ${new Date().toLocaleString('pt-BR')}`];
  p.push(testes ? `Total ${testes.length} · passaram ${de('passou').length} · falharam ${falhou.length} · pulados ${pulado.length}`
    : 'Sem detalhe por teste. Configure comandos.testReport em .kit/config.json para ver pulados e falhas por nome.');
  if (testes && !testes.length) p.push('Nenhum teste rodou.');
  if (falhou.length) p.push(`## Falhas (${falhou.length})\n${agrupar(falhou, true)}`);
  if (pulado.length) p.push(`## Pulados (${pulado.length})\n${agrupar(pulado, false)}`);
  // Sem JUnit, os totais só existem na saída do runner.
  if ((status === 'FALHOU' && !falhou.length) || !testes) p.push(`## Fim da saída\n\`\`\`\n${texto.trim().slice(status === 'FALHOU' ? -3000 : -800)}\n\`\`\``);
  const lentos = (testes || []).filter((t) => t.tempo > 1).sort((a, b) => b.tempo - a.tempo).slice(0, 5);
  if (lentos.length) p.push(`## Lentos\n${lentos.map((t) => `- ${t.tempo.toFixed(1)} s · ${t.nome}`).join('\n')}`);
  return { status, texto: `${mascarar(p.join('\n\n'))}\n` };
}

// O hook de Stop é encerrado em 10 min, por isso o padrão de 9; pelo CLI a suíte lenta pode terminar.
export const MINUTOS_CLI = 20;
// Maior que o prazo do CLI: antes disso a trava de uma suíte viva não é velha.
export const TRAVA_VELHA = 25 * 60e3;
export const travaDosTestes = (principal) => path.join(principal, '.kit', 'testes.lock');

export function rodarSuite(cfg, { sessao, espera = 9 * 60e3, minutos = 9 } = {}) {
  const { raiz } = cfg;
  const comando = cfg.comandos.testReport || cfg.comandos.test;
  if (!comando) return { status: 'SEM COMANDO', texto: 'Nenhum comando de teste em .kit/config.json (comandos.test).\n' };
  const principal = cfg.principal || raiz;
  const trava = path.join(garantirPasta(principal), 'testes.lock');
  const soltar = travar(trava, { espera, velha: TRAVA_VELHA });
  if (!soltar) return { status: 'OCUPADO', texto: `Outra sessão está rodando a suíte${textoDaTrava(trava, TRAVA_VELHA)}\n` };

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-testes-'));
  const inicio = Date.now();
  registrarAtividade(cfg, { tipo: 'teste', detalhe: `rodando ${comando}`, extra: { status: 'RODANDO' } });
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(temp|tmp|tmpdir|node_test_context)$/i.test(k)));
    const envFile = path.join(raiz, '.env');
    // O .env vai só para o processo de teste; nenhum valor é impresso. O que já está definido tem prioridade.
    if (fs.existsSync(envFile)) for (const [k, v] of Object.entries(util.parseEnv(fs.readFileSync(envFile, 'utf8')))) env[k] ??= v;
    const xml = path.join(tmp, 'xml');
    fs.mkdirSync(xml);
    // Encerra a árvore inteira: o timeout do spawnSync mata só o cmd, e a suíte cortada seguiria ocupando a CPU da próxima.
    const r = executarComLimite(comando.replaceAll('{dir}', `"${xml}"`), [], {
      minutos, cwd: raiz, shell: true, encoding: 'utf8', windowsHide: true, maxBuffer: 50e6,
      env: { ...env, TEMP: tmp, TMP: tmp, TMPDIR: tmp },
    });
    const arquivos = fs.readdirSync(xml, { recursive: true }).map(String).filter((f) => f.endsWith('.xml'));
    const rel = montarRelatorio({
      raiz, comando, saida: r.status ?? -1,
      testes: arquivos.length ? arquivos.flatMap((f) => lerJUnit(fs.readFileSync(path.join(xml, f), 'utf8'))) : null,
      texto: `${r.stdout || ''}\n${r.stderr || ''}\n${r.error ? r.error.message : ''}${r.status === ESTOUROU ? `ETIMEDOUT: a suíte passou de ${minutos} min e foi encerrada` : ''}`,
    });
    fs.writeFileSync(path.join(principal, '.kit', 'relatorio-testes.md'), rel.texto);
    registrarAtividade(cfg, { tipo: 'teste', detalhe: `${rel.status} (${Math.round((Date.now() - inicio) / 1000)}s)`, extra: { status: rel.status, ms: Date.now() - inicio } });
    // Guarda quando começou: edição feita durante a suíte não conta como testada.
    atualizar(principal, (e) => {
      e.testes = { status: rel.status, inicio, raiz, comando, sessao: sessao || null };
      guardarProva(e, 'suite', { status: rel.status, inicio, raiz, comando, resumo: rel.texto.match(/^Total .+$/m)?.[0] || '' });
      for (const arqs of edicoesDe(e, sessao)) for (const [f, q] of Object.entries(arqs)) if (q < inicio && noCheckout(raiz, f)) delete arqs[f];
      if (rel.status !== 'FALHOU') for (const [f, q] of Object.entries(e.sujo)) if (q < inicio && (noCheckout(raiz, f) || !fs.existsSync(f))) delete e.sujo[f];
    });
    return rel;
  } finally {
    // Processo que ficou de pé (servidor de build do .NET) segura arquivo aqui: sobra lixo no TEMP, mas o resultado vale.
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* fica no TEMP */ }
    soltar();
  }
}
