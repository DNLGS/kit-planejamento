// Build e verificação determinísticos (sem LLM): executam os comandos fechados do kit e gravam prova e veredito no estado.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { registrarAtividade } from './atividade.mjs';
import { compilar } from './build.mjs';
import { barras } from './caminhos.mjs';
import { ehFalhaDeAmbiente, semCor } from './corrigir.mjs';
import { comandosDe, perfilDe } from './escopo.mjs';
import { atualizar } from './estado.mjs';
import { mascarar } from './seguranca.mjs';
import { acharTask, comandosDoPronto, ehFormatadorEmMassa, soConfereFormato } from './tarefas.mjs';
import { MINUTOS_CLI, rodarSuite } from './testes.mjs';
import { provaFresca } from './vigia.mjs';

const PRAZO_VERIFICAR = 9 * 60e3;

// Total de linhas de cobertura de cada ferramenta: istanbul/vitest/node ("All files | 85.3"), pytest ("TOTAL … 85%"), go ("coverage: 85.3%").
export function percentualDeCobertura(saida) {
  const s = semCor(saida);
  const m = s.match(/^\W*all files\s*\|\s*([\d.]+)/im)
    || s.match(/^\s*TOTAL\b.*?([\d.]+)%/m)
    || s.match(/\bcoverage:\s*([\d.]+)%/i)
    || s.match(/^\s*(?:Lines|Statements)\s*:\s*([\d.]+)%/im);
  return m ? Number(m[1]) : null;
}

function rodarShellDireto(raiz, comando) {
  const r = spawnSync(comando, {
    cwd: raiz,
    shell: true,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 20e6,
    timeout: PRAZO_VERIFICAR,
  });
  const corpo = mascarar(`${r.stdout || ''}\n${r.stderr || ''}\n${r.error ? r.error.message : ''}`).trim();
  return `exit=${r.status ?? -1}\n${corpo}`;
}

// Formatação reprovada é do orquestrador (FORMATAR), não defeito do código.
export function conferirFormatoComandos(cfg, task, arquivos, executarCmd) {
  const linhas = [];
  const formatar = new Set();
  for (const comando of comandosDoPronto(task).livres.filter((c) => soConfereFormato(c) && !ehFormatadorEmMassa(c, cfg))) {
    const saida = barras(executarCmd(comando));
    const ruins = arquivos.filter((a) => saida.split(/[\s'"]+/).includes(a));
    if (saida.startsWith('exit=0\n')) linhas.push(`- \`${comando}\`: passou`);
    else if (saida.startsWith('exit=1\n') && ruins.length) {
      linhas.push(`- \`${comando}\`: só a formatação reprovou`);
      for (const a of ruins) formatar.add(a);
    } else linhas.push(`- \`${comando}\`: não conferiu a formatação\n${saida.slice(-600)}`);
  }
  if (formatar.size) linhas.push(`FORMATAR: ${[...formatar].join(' · ')}`);
  return linhas;
}

function gravarVereditoDireto(cfg, taskId, papel, veredito, ambiente) {
  if (!cfg.ativo || !taskId) return;
  atualizar(cfg.principal, (e) => {
    (e.vereditos[taskId] ||= {})[papel] = { veredito, quando: Date.now() };
    if (veredito === 'REPROVADO' && !ambiente) {
      e.rodadas[taskId] = (e.rodadas[taskId] || 0) + 1;
    }
  });
}

// Compila o projeto direto em código, grava prova (e veredito se houver task) e devolve o relatório estruturado.
export function executarBuildDireto(cfg, { taskId = '', pasta = '', sessao = null, config = '', platform = '', gravarVeredito = true, reaproveitarProva = true, log = () => {} } = {}) {
  const raiz = pasta ? path.resolve(cfg.raiz, pasta) : cfg.raiz;
  if (taskId && cfg.ativo && !acharTask(cfg, taskId)) throw new Error(`${taskId} não existe em ${cfg.docsDir}/`);
  if (reaproveitarProva && !config && !platform) {
    const fresca = provaFresca(cfg, raiz, 'build');
    if (fresca) {
      const hora = new Date(fresca.inicio).toLocaleTimeString('pt-BR');
      log(`[kit] compilar: PASSOU (reaproveitado de ${hora})`);
      if (gravarVeredito) gravarVereditoDireto(cfg, taskId, 'construtor', 'APROVADO', false);
      registrarAtividade(cfg, { tipo: 'build', task: taskId, detalhe: `PASSOU (reaproveitado de ${hora})`, extra: { status: 'PASSOU', reaproveitado: true } });
      return { status: 'PASSOU', veredito: 'APROVADO', ambiente: false, reaproveitado: true, texto: `BUILD: PASSOU (reaproveitado de ${hora})\nVEREDITO: APROVADO`, relatorioBruto: '' };
    }
  }
  const r = compilar({ ...cfg, raiz }, { sessao, config, platform });
  log(`[kit] compilar: ${r.status}`);
  const linhas = [`BUILD: ${r.status}`];
  const gerado = r.texto.match(/^Gerado:\s*(.+)$/m)?.[1]?.trim();
  if (gerado) linhas.push(`GERADO: ${gerado}`);
  const logArq = r.texto.match(/^Log inteiro:\s*(.+)$/m)?.[1]?.trim();
  const veredito = r.status === 'PASSOU' ? 'APROVADO' : 'REPROVADO';
  const ambiente = r.status !== 'PASSOU' && (
    ['SEM COMANDO', 'OCUPADO'].includes(r.status)
    || /n.o .+ reconhecido|is not recognized|command not found|ENOENT|usado por outro processo|being used by another process/i.test(r.texto)
  );
  if (r.status === 'PASSOU') {
    linhas.push('VEREDITO: APROVADO');
  } else {
    const erros = r.texto.match(/## Erros\n([\s\S]*?)(?=\n## |$)/)?.[1]?.trim();
    if (erros) linhas.push(`ERROS:\n${erros}`);
    else if (r.texto.trim()) linhas.push(r.texto.trim().slice(0, 1500));
    if (logArq && r.status === 'FALHOU') linhas.push(`LOG: ${logArq}`);
    linhas.push(`VEREDITO: REPROVADO${ambiente ? ' - AMBIENTE' : ''}`);
  }
  if (gravarVeredito) gravarVereditoDireto(cfg, taskId, 'construtor', veredito, ambiente);
  return { status: r.status, veredito, ambiente, texto: linhas.join('\n'), relatorioBruto: r.texto };
}

// Roda suíte, lint, cobertura, comandos livres de PRONTO e checagem de formato sem LLM, gravando veredito quando há task.
export function executarVerificacaoDireta(cfg, {
  taskId = '',
  task: taskPassada = null,
  pasta = '',
  cobertura = false,
  extras = [],
  instrucao = '',
  sessao = null,
  cli = 'kit',
  gravarVeredito = true,
  reaproveitarProva = true,
  executarCmd = null,
  log = () => {},
} = {}) {
  const inicio = Date.now();
  const raiz = pasta ? path.resolve(cfg.raiz, pasta) : cfg.raiz;
  const task = taskPassada || (taskId ? acharTask(cfg, taskId) : null);
  if (taskId && !task) throw new Error(`${taskId} não existe em ${cfg.docsDir}/`);
  const idEfetivo = task?.id || taskId || '';
  const rodar = executarCmd || ((comando) => rodarShellDireto(raiz, comando));

  const reprovou = [];
  const semProva = [];
  let ambiente = false;
  let rodou = 0;
  let reaproveitouSuite = false;
  const falhou = (nome, saida, doAmbiente) => {
    reprovou.push(nome);
    ambiente ||= doAmbiente;
    return String(saida).trim();
  };

  const frescaSuite = reaproveitarProva && !cobertura ? provaFresca(cfg, raiz, 'suite') : null;
  let s;
  const linhas = [];
  if (frescaSuite) {
    reaproveitouSuite = true;
    const hora = new Date(frescaSuite.inicio).toLocaleTimeString('pt-BR');
    s = { status: frescaSuite.status, texto: '' };
    rodou++;
    log(`[kit] verificar: suíte (${frescaSuite.status}, reaproveitada de ${hora})`);
    linhas.push(`SUITE: ${frescaSuite.status} · reaproveitado de ${hora}`);
    registrarAtividade(cfg, { tipo: 'teste', task: idEfetivo, detalhe: `PASSOU (reaproveitado de ${hora})`, extra: { status: frescaSuite.status, reaproveitado: true } });
  } else {
    s = rodarSuite({ ...cfg, raiz }, { sessao, minutos: MINUTOS_CLI });
    log(`[kit] verificar: suíte (${s.status})`);
    const resumo = s.texto.match(/^Total .+$/m)?.[0] || 'sem totais';
    linhas.push(`SUITE: ${s.status}${s.status === 'SEM COMANDO' ? '' : ` · ${resumo}`}`);
    if (s.status === 'SEM COMANDO') semProva.push('suíte: nenhum comando de teste em .kit/config.json');
    else rodou++;
    if (s.status === 'INCOMPLETO') semProva.push(`testes pulados:\n${s.texto.match(/## Pulados[\s\S]*?(?=\n## (?!#)|$)/)?.[0].slice(0, 1500) || ''}`);
    if (['FALHOU', 'OCUPADO'].includes(s.status)) {
      const trecho = s.texto.match(/## (?:Falhas|Fim da saída)[\s\S]*?(?=\n## (?!#)|$)/)?.[0] || s.texto;
      linhas.push(`FALHAS:\n${falhou('suíte', trecho.slice(0, 4000), s.status === 'OCUPADO' || ehFalhaDeAmbiente(trecho))}`);
    }
  }

  const perfil = perfilDe('verificador');
  const comandos = Object.entries(comandosDe(perfil, { cfg, task, cli, agente: 'verificador' })).filter(([k]) => k !== 'suíte');
  const querCobertura = Boolean(cobertura) || /cobertura|coverage/i.test(instrucao);
  const listaExtras = Array.isArray(extras) ? extras : [extras].filter(Boolean);

  for (const [chave, comando] of comandos) {
    const ehCobertura = /^coverage\d*$/.test(chave);
    if (ehCobertura && !querCobertura) continue;
    if ((chave.startsWith('extra') && !listaExtras.includes(comando) && !instrucao.includes(comando)) || soConfereFormato(comando)) continue;
    const saida = rodar(comando);
    const passou = saida.startsWith('exit=0\n');
    rodou++;
    log(`[kit] verificar: ${comando} (${passou ? 'passou' : 'falhou'})`);
    const rotulo = chave.startsWith('lint') ? 'LINT' : ehCobertura ? 'COBERTURA' : `\`${comando}\``;
    if (!passou) {
      linhas.push(`${rotulo}: falhou\n${falhou(rotulo, saida.slice(-2500), ehFalhaDeAmbiente(saida))}`);
      continue;
    }
    if (!ehCobertura) {
      linhas.push(`${rotulo}: ok`);
      continue;
    }
    const pct = percentualDeCobertura(saida);
    linhas.push(`COBERTURA: ${pct ?? '?'}% (mínimo ${cfg.coberturaMinima}%)`);
    if (pct === null) semProva.push('cobertura: o comando passou, mas não achei o percentual na saída');
    else if (pct < cfg.coberturaMinima) reprovou.push('cobertura abaixo do mínimo');
  }

  const formato = conferirFormatoComandos(cfg, task, (task?.escrita || []).map((a) => barras(a.caminho)), rodar);
  linhas.push(...formato);

  const { livres, barrados } = comandosDoPronto(task);
  for (const c of [...barrados, ...livres.filter((x) => ehFormatadorEmMassa(x, cfg))]) semProva.push(`\`${c}\`: o kit não roda este comando`);
  if (/\bmanual\b/i.test(task?.campos.PRONTO || '')) semProva.push('item manual de PRONTO');
  if (!rodou) {
    reprovou.push('nenhum comando para rodar');
    ambiente = true;
  }
  if (semProva.length) linhas.push(`NAO VERIFICADO: ${semProva.join(' · ')}`);
  const veredito = reprovou.length ? 'REPROVADO' : 'APROVADO';
  linhas.push(`VEREDITO: ${veredito}${reprovou.length && ambiente ? ' - AMBIENTE' : ''}`);

  if (gravarVeredito) {
    gravarVereditoDireto(cfg, idEfetivo, 'verificador', veredito, ambiente);
    registrarAtividade(cfg, {
      tipo: 'verificar',
      task: idEfetivo,
      detalhe: `VEREDITO: ${veredito}${reprovou.length && ambiente ? ' AMBIENTE' : ''}`,
      extra: { ms: Date.now() - inicio, veredito, ambiente, modo: 'direto' },
    });
  }
  return { status: veredito, veredito, ambiente, reprovou, reaproveitouSuite, texto: linhas.join('\n') };
}
