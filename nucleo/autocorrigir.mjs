// Autocorreção do próprio kit: quando o disjuntor dispara ou sob demanda, abre uma sessão isolada no repositório fonte,
// corrige defeitos/instruções reais, valida com npm test (revertendo se falhar), reinstala e sincroniza o projeto.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { INSTALADO, lerJson } from './config.mjs';
import { disjuntor, listarMelhorias } from './melhorias.mjs';

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
}

function repoValido(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  if (path.resolve(dir) === path.resolve(INSTALADO())) return false;
  const pkg = lerJson(path.join(dir, 'package.json')).valor;
  return pkg?.name === 'kit-agentes' && fs.existsSync(path.join(dir, '.git'));
}

export function localizarFonteKit(preferida = '') {
  if (preferida) return repoValido(preferida) ? path.resolve(preferida) : '';
  const reg = lerJson(path.join(INSTALADO(), 'instalado.json')).valor;
  if (reg?.fonte && repoValido(reg.fonte)) return path.resolve(reg.fonte);
  const atual = path.resolve(import.meta.dirname, '..');
  return repoValido(atual) ? atual : '';
}

function rodarNpmTest(dir) {
  const win = process.platform === 'win32';
  const r = spawnSync('npm', ['test'], { cwd: dir, shell: win, encoding: 'utf8', maxBuffer: 20e6, timeout: 600000, windowsHide: true });
  return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
}

function rodarInstalar(dir) {
  const r = spawnSync(process.execPath, [path.join(dir, 'cli.mjs'), 'instalar'], { cwd: dir, encoding: 'utf8', maxBuffer: 20e6, timeout: 120000, windowsHide: true });
  return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
}

function reverterRepo(dir, head) {
  try { git(dir, ['reset', '--hard', head]); } catch { /* segue */ }
  try { git(dir, ['clean', '-fd']); } catch { /* segue */ }
}

export function promptAutocorrigir({ cli, projeto = '', motivoDisjuntor = '' } = {}) {
  return [
    '/kit-melhorias',
    '',
    'MODO AUTOCORREÇÃO DO KIT (sessão isolada no repositório kit-agentes).',
    ...(projeto ? [`Projeto de origem: ${projeto}`] : []),
    ...(motivoDisjuntor ? [`Motivo do disparo: ${motivoDisjuntor}`] : []),
    'Execute automaticamente sem pedir confirmação:',
    `1) Rode \`${cli} melhorias\` e confira cada item no código do kit (nucleo/, adaptadores/, textos/).`,
    '2) Classifique rigorosamente: DEFEITO (corrigir código + adicionar teste em testes/), INSTRUÇÃO (melhorar texto/mensagem) ou NORMAL (trava que fez seu trabalho).',
    '3) REGRA DE SEGURANÇA INVIOLÁVEL: nunca enfraqueça nem remova travas de segredos (nucleo/seguranca.mjs), comandos destrutivos, isolamento de worktree ou escopo legítimo de escrita. Se o bloqueio foi de configuração específica do projeto (ex.: comandosExtras/leituraLivre), NÃO hardcode o projeto no kit.',
    '4) Rode `npm test` e só prossiga se TODOS os testes passarem.',
    '5) Rode `node cli.mjs instalar` e `node cli.mjs doutor` (tudo OK).',
    `6) Baixe os itens tratados: \`${cli} melhorias resolver <codigos>\` para corrigidos e \`${cli} melhorias resolver <codigos> --normal\` para travas normais.`,
    '7) Se alterou arquivos do repositório, faça commit local (stage explícito, sem push). Se nada precisou mudar no código e apenas baixou itens NORMAL, encerre com o resumo.',
  ].join('\n');
}

export function autocorrigirKit({
  cfg = null,
  ia = '',
  modelo = '',
  cli = 'kit',
  fonte = '',
  projeto = '',
  motivoDisjuntor = '',
  executarSessao,
  testarKit = rodarNpmTest,
  instalarKit = rodarInstalar,
  sincronizarProjeto = null,
  log = () => {},
} = {}) {
  const repo = localizarFonteKit(fonte);
  if (!repo) {
    return { ok: false, motivo: 'repositório fonte do kit não encontrado. Reinstale o kit a partir do repositório (node cli.mjs instalar) para habilitar autocorreção.' };
  }

  let sujo = '';
  let headAntes = '';
  try {
    sujo = git(repo, ['status', '--porcelain']);
    headAntes = git(repo, ['rev-parse', 'HEAD']);
  } catch (e) {
    return { ok: false, motivo: `não foi possível inspecionar git em ${repo}: ${e.message}` };
  }
  if (sujo) {
    return { ok: false, motivo: `repositório do kit (${repo}) tem alterações não commitadas; autocorreção abortada para não misturar nem sobrescrever seu trabalho.` };
  }

  const alvoProj = projeto || (cfg?.ativo ? path.basename(cfg.principal || cfg.raiz) : '');
  const abertosAntes = listarMelhorias({ projeto: alvoProj });
  if (!abertosAntes.length && (!cfg || !disjuntor(cfg))) {
    return { ok: true, alterado: false, motivo: 'nenhum erro ou melhoria pendente para autocorrigir.' };
  }

  if (typeof executarSessao !== 'function') {
    throw new Error('executarSessao é obrigatório para autocorrigirKit');
  }

  log(`[autocorreção] abrindo sessão em ${repo} (${ia || 'padrão'})`);
  const prompt = promptAutocorrigir({ cli, projeto: alvoProj, motivoDisjuntor });
  const res = executarSessao({ ia, prompt, cwd: repo, modelo });

  let headDepois = headAntes;
  let sujoDepois = '';
  try {
    headDepois = git(repo, ['rev-parse', 'HEAD']);
    sujoDepois = git(repo, ['status', '--porcelain']);
  } catch (e) {
    return { ok: false, motivo: `falha ao conferir git após autocorreção: ${e.message}` };
  }

  const alterouCodigo = headDepois !== headAntes || Boolean(sujoDepois);
  if (alterouCodigo) {
    log('[autocorreção] validando suíte do kit (npm test)...');
    const teste = testarKit(repo);
    if (teste.status !== 0) {
      reverterRepo(repo, headAntes);
      return {
        ok: false,
        revertido: true,
        motivo: 'testes do kit falharam após tentativa de autocorreção; todas as alterações no repositório do kit foram revertidas.',
      };
    }
    const inst = instalarKit(repo);
    if (inst.status !== 0) {
      return { ok: false, motivo: `kit passou nos testes, mas falhou ao reinstalar: ${String(inst.saida || '').trim().slice(0, 240)}` };
    }
    if (cfg?.ativo && typeof sincronizarProjeto === 'function') {
      try { sincronizarProjeto(cfg.raiz); } catch { /* aviso no próximo início */ }
    }
  }

  const aindaTravado = cfg?.ativo ? disjuntor(cfg) : null;
  if (aindaTravado) {
    return {
      ok: false,
      alterado: alterouCodigo,
      motivo: `autocorreção executou, mas o disjuntor continua ativo: ${aindaTravado.motivos.join('; ')}`,
    };
  }
  if (res.status && !alterouCodigo && listarMelhorias({ projeto: alvoProj }).length >= abertosAntes.length) {
    return { ok: false, motivo: `sessão de autocorreção falhou (código ${res.status})` };
  }
  return {
    ok: true,
    alterado: alterouCodigo,
    commit: headDepois !== headAntes ? headDepois.slice(0, 7) : '',
    motivo: alterouCodigo ? `kit autocorrigido, testado e reinstalado${headDepois !== headAntes ? ` (${headDepois.slice(0, 7)})` : ''}.` : 'itens avaliados e disjuntor liberado.',
  };
}
