// Autocorreção do próprio kit: quando o disjuntor dispara ou sob demanda, abre uma sessão isolada no repositório fonte,
// corrige defeitos/instruções reais e valida com npm test. Dependendo de autocorrigir.autoAplicar ('tudo', 'seguro' ou 'nunca'),
// aplica a correção automaticamente (merge --ff-only, reinstala, resolve melhorias e libera o disjuntor) ou para na branch aguardando aprovação.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { INSTALADO, lerJson } from './config.mjs';
import { atualizar, zerarRodadas } from './estado.mjs';
import { disjuntor, listarMelhorias, resolverMelhorias } from './melhorias.mjs';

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

function rodarInstalarKit(dir) {
  const env = { ...process.env };
  delete env.KIT_AUTOCORRECAO;
  const r = spawnSync(process.execPath, [path.join(dir, 'cli.mjs'), 'instalar'], { cwd: dir, env, encoding: 'utf8', maxBuffer: 20e6, timeout: 120000, windowsHide: true });
  return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
}

function rodarSincronizarProjeto(dir, raizProj) {
  const env = { ...process.env };
  delete env.KIT_AUTOCORRECAO;
  const r = spawnSync(process.execPath, [path.join(dir, 'cli.mjs'), 'sincronizar'], { cwd: raizProj, env, encoding: 'utf8', maxBuffer: 20e6, timeout: 120000, windowsHide: true });
  return { status: r.status ?? (r.error ? 1 : 0), saida: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
}

export function modoAutoAplicar(valor) {
  if (valor === true || valor === 'tudo') return 'tudo';
  if (valor === 'seguro') return 'seguro';
  return 'nunca';
}

const PREFIXO = 'kit/autocorrecao-';
// Arquivos que decidem o que a IA pode fazer, e os testes que os provam.
const TRAVAS = /^(nucleo\/(seguranca|escopo|eventos|despacho|publicar|paralelo|autocorrigir|config)\.mjs|adaptadores\/|testes\/)/;

// Correção pronta que o usuário ainda não juntou nem descartou.
const esperando = (repo) => git(repo, ['for-each-ref', '--no-merged', 'HEAD', '--sort=-creatordate', '--format=%(refname:short)', `refs/heads/${PREFIXO}*`]).split('\n').filter(Boolean)[0] || '';

function pedirAprovacao(repo, branch) {
  const mudou = git(repo, ['diff', '--name-only', `HEAD...${branch}`]).split('\n').filter(Boolean);
  const travas = mudou.filter((x) => TRAVAS.test(x));
  const motivo = [
    `correção pronta e testada na branch ${branch}, esperando aprovação do usuário. Nada foi instalado.`,
    `Arquivos: ${mudou.join(', ') || 'nenhum'}`,
    ...(travas.length ? [`ATENÇÃO, MEXE NAS TRAVAS OU NOS TESTES DELAS: ${travas.join(', ')}. Leia essas mudanças antes de aprovar.`] : []),
    `Ver:       git -C "${repo}" diff HEAD...${branch}`,
    `Aprovar:   git -C "${repo}" merge --ff-only ${branch}`,
    `           node "${path.join(repo, 'cli.mjs')}" instalar`,
    '           depois, "melhorias resolver" com os códigos citados no commit',
    `Descartar: git -C "${repo}" branch -D ${branch}`,
    'Só o usuário aprova: IA não junta a branch nem instala por conta própria.',
  ].join('\n');
  return { ok: false, aguardaAprovacao: true, alterado: true, branch, motivo };
}

function aplicarCorrecao({ repo, branch, headAntes, cfg, alvoProj, abertosAntes, modo, instalarKit, sincronizarProjeto, log }) {
  const mudou = git(repo, ['diff', '--name-only', `${headAntes}...${branch}`]).split('\n').filter(Boolean);
  const travas = mudou.filter((x) => TRAVAS.test(x));
  if (modo === 'nunca' || (modo === 'seguro' && travas.length)) return pedirAprovacao(repo, branch);

  const mensagens = git(repo, ['log', '--format=%B', `${headAntes}..${branch}`]);
  log(`[autocorreção] aplicando ${branch} em ${repo} (${mudou.join(', ') || 'sem arquivos'})...`);
  try {
    git(repo, ['merge', '--ff-only', branch]);
  } catch (e) {
    const aprov = pedirAprovacao(repo, branch);
    return { ...aprov, motivo: `não foi possível aplicar automaticamente (merge --ff-only falhou: ${e.message}).\n${aprov.motivo}` };
  }

  log('[autocorreção] reinstalando o kit...');
  const inst = instalarKit(repo);
  if (inst.status !== 0) {
    try { git(repo, ['reset', '--hard', headAntes]); } catch { /* preserva diagnóstico */ }
    return {
      ok: false,
      alterado: true,
      branch,
      motivo: `merge revertido: falha ao reinstalar o kit (código ${inst.status}): ${String(inst.saida || '').trim().slice(0, 400)}\nA correção continua na branch ${branch}.`,
    };
  }

  if (cfg?.ativo && fs.existsSync(path.join(cfg.raiz, '.kit', 'config.json'))) {
    try {
      const sync = sincronizarProjeto(repo, cfg.raiz);
      if (sync?.status === 0) log('[autocorreção] agentes do projeto sincronizados.');
    } catch { /* não bloqueia se o projeto não puder sincronizar */ }
  }

  try { git(repo, ['branch', '-d', branch]); } catch { /* branch já mesclada */ }

  const abertosAgora = listarMelhorias({ projeto: alvoProj });
  const mapaAbertos = new Set(abertosAgora.map((g) => g.chave));
  const citados = [...new Set((mensagens.match(/\b[0-9a-f]{6}\b/gi) || []).map((c) => c.toLowerCase()).filter((c) => mapaAbertos.has(c)))];
  const resolvidos = [];
  if (citados.length) {
    resolverMelhorias(citados);
    resolvidos.push(...citados);
  }

  // Se o disjuntor continuar ativo por itens anteriores à sessão (ex.: commit sem os códigos),
  // baixa os itens restantes desse projeto sem --normal (se voltar, aparece como VOLTOU).
  const aindaKit = cfg?.ativo ? disjuntor(cfg) : null;
  if (aindaKit?.temProblemasKit) {
    const restantes = abertosAntes.map((g) => g.chave).filter((k) => mapaAbertos.has(k) && !resolvidos.includes(k));
    if (restantes.length) {
      resolverMelhorias(restantes);
      resolvidos.push(...restantes);
    }
  }

  // Kit atualizado: zera reprocessos que estavam travando o disjuntor para dar nova chance limpa.
  const aindaRep = cfg?.ativo ? disjuntor(cfg) : null;
  if (aindaRep && !aindaRep.temProblemasKit && aindaRep.estourosReprocessos?.length) {
    const idsRep = aindaRep.estourosReprocessos.map((x) => x.id);
    atualizar(cfg.principal, (e) => {
      for (const tid of idsRep) {
        delete e.reprocessos[tid];
        zerarRodadas(e, tid);
        if (e.iniciados) for (const k of Object.keys(e.iniciados)) if (k.startsWith(`${tid}:`)) delete e.iniciados[k];
      }
    });
    log(`[autocorreção] reprocessos zerados após atualizar o kit: ${idsRep.join(', ')}`);
  }

  const travadoFinal = cfg?.ativo ? disjuntor(cfg) : null;
  if (travadoFinal) {
    return {
      ok: false,
      alterado: true,
      aplicado: true,
      branch,
      arquivos: mudou,
      travas,
      resolvidos,
      motivo: `correção aplicada (${mudou.join(', ')}) e kit reinstalado, mas o disjuntor continua ativo: ${travadoFinal.motivos.join('; ')}`,
    };
  }

  return {
    ok: true,
    alterado: true,
    aplicado: true,
    branch,
    arquivos: mudou,
    travas,
    resolvidos,
    motivo: `correção aplicada automaticamente (${mudou.join(', ')}), kit reinstalado${resolvidos.length ? `, melhorias resolvidas: ${resolvidos.join(', ')}` : ''}.${travas.length ? ` Aviso: alterou ${travas.join(', ')}.` : ''}`,
  };
}

// Impressão digital do kit instalado: a sessão não pode mudá-lo por fora da branch.
function digitalInstalado() {
  const h = createHash('sha1');
  const andar = (p) => {
    const st = fs.statSync(p, { throwIfNoEntry: false });
    if (st?.isDirectory()) for (const x of fs.readdirSync(p).sort()) andar(path.join(p, x));
    else if (st) h.update(p).update(fs.readFileSync(p));
  };
  for (const p of ['cli.mjs', 'nucleo', 'textos', 'adaptadores']) andar(path.join(INSTALADO(), p));
  return h.digest('hex');
}

// Git sem nome e e-mail recusa o commit, e a correção se perderia. Vale só para este commit, sem mudar a config do usuário.
function identidade(dir) {
  try { git(dir, ['var', 'GIT_COMMITTER_IDENT']); git(dir, ['var', 'GIT_AUTHOR_IDENT']); return []; } catch { return ['-c', 'user.name=kit-agentes', '-c', 'user.email=kit-agentes@localhost']; }
}

const fotoDoRepo = (repo) => [git(repo, ['rev-parse', 'HEAD']), git(repo, ['status', '--porcelain'])].join('\n');

export function promptAutocorrigir({ cli, projeto = '', motivoDisjuntor = '' } = {}) {
  return [
    '/kit-melhorias',
    '',
    'MODO AUTOCORREÇÃO DO KIT (sessão isolada: cópia de trabalho temporária do repositório kit-agentes, em branch própria).',
    ...(projeto ? [`Projeto de origem: ${projeto}`] : []),
    ...(motivoDisjuntor ? [`Motivo do disparo: ${motivoDisjuntor}`] : []),
    'Execute automaticamente sem pedir confirmação:',
    `1) Rode \`${cli} melhorias\` e confira cada item no código do kit (nucleo/, adaptadores/, textos/).`,
    '2) Classifique rigorosamente: DEFEITO (corrigir código + adicionar teste em testes/), INSTRUÇÃO (melhorar texto/mensagem) ou NORMAL (trava que fez seu trabalho).',
    '3) REGRA DE SEGURANÇA INVIOLÁVEL: nunca enfraqueça nem remova travas de segredos (nucleo/seguranca.mjs), comandos destrutivos, isolamento de worktree ou escopo legítimo de escrita. Se o bloqueio foi de configuração específica do projeto (ex.: comandosExtras/leituraLivre), NÃO hardcode o projeto no kit.',
    '4) Rode `npm test` e só prossiga se TODOS os testes passarem.',
    '5) NÃO instale o kit, não junte a branch em outra e não altere nada fora desta pasta (nem o checkout principal, nem ~/.kit-agentes): o próprio kit valida com npm test e aplica (ou pede aprovação) ao final desta sessão.',
    `6) Baixe só as travas normais: \`${cli} melhorias resolver <codigos> --normal\`. Item corrigido no código continua aberto até a aplicação.`,
    '7) Se alterou arquivos, faça commit nesta branch (stage explícito, sem push), com os códigos dos itens corrigidos na mensagem. Se nada precisou mudar no código e apenas baixou itens NORMAL, encerre com o resumo.',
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
  autoAplicar = undefined,
  executarSessao,
  testarKit = rodarNpmTest,
  instalarKit = rodarInstalarKit,
  sincronizarProjeto = rodarSincronizarProjeto,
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

  const modo = modoAutoAplicar(autoAplicar ?? cfg?.autocorrigir?.autoAplicar ?? 'tudo');
  const pronta = esperando(repo);
  if (pronta) {
    return aplicarCorrecao({ repo, branch: pronta, headAntes, cfg, alvoProj, abertosAntes, modo, instalarKit, sincronizarProjeto, log });
  }

  if (typeof executarSessao !== 'function') {
    throw new Error('executarSessao é obrigatório para autocorrigirKit');
  }

  const branch = `${PREFIXO}${new Date().toISOString().replace(/\D/g, '')}`;
  const copia = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-autocorrecao-'));
  let res;
  let manter = false;
  try {
    git(repo, ['worktree', 'add', '-q', '-b', branch, copia, headAntes]);
    const fotoAntes = fotoDoRepo(repo);
    const instaladoAntes = digitalInstalado();
    log(`[autocorreção] abrindo sessão em ${copia}, branch ${branch} (${ia || 'padrão'})`);
    process.env.KIT_AUTOCORRECAO = '1'; // o "instalar" recusa enquanto isto existir
    try {
      res = executarSessao({ ia, prompt: promptAutocorrigir({ cli, projeto: alvoProj, motivoDisjuntor }), cwd: copia, modelo });
    } finally {
      delete process.env.KIT_AUTOCORRECAO;
    }

    let ponta = git(copia, ['rev-parse', 'HEAD']);
    const sobra = git(copia, ['status', '--porcelain']);
    const alterou = ponta !== headAntes || Boolean(sobra);
    let falhou = false;
    if (alterou) {
      log('[autocorreção] validando suíte do kit (npm test)...');
      falhou = testarKit(copia).status !== 0;
      if (!falhou) {
        if (sobra) {
          git(copia, ['add', '-A']);
          git(copia, [...identidade(copia), 'commit', '-q', '-m', 'fix(kit): autocorreção, mudanças que a sessão deixou sem commit']);
          ponta = git(copia, ['rev-parse', 'HEAD']);
        }
        // A sessão pode ter trocado de branch: a revisão é sempre pela branch combinada.
        git(copia, ['checkout', '-q', '-B', branch, ponta]);
        manter = true;
      }
    }

    // Só avisa: desfazer poderia apagar o que o usuário fez enquanto a sessão rodava.
    const fora = [
      ...(fotoDoRepo(repo) !== fotoAntes ? [`checkout ${repo}`] : []),
      ...(digitalInstalado() !== instaladoAntes ? [`kit instalado em ${INSTALADO()}`] : []),
    ];
    if (fora.length) {
      return {
        ok: false,
        alterado: true,
        ...(manter && { branch }),
        motivo: `algo mudou fora da branch durante a autocorreção: ${fora.join(' e ')}. Se não foi você, confira antes de continuar (reinstalar devolve o kit instalado ao que está no repositório).${manter ? ` A correção está na branch ${branch}.` : ''}`,
      };
    }
    if (falhou) {
      return { ok: false, revertido: true, motivo: 'testes do kit falharam após tentativa de autocorreção; a tentativa foi descartada e o repositório do kit não mudou.' };
    }
  } finally {
    try { fs.rmSync(copia, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* arquivo preso: sobra só a pasta temporária */ }
    try { git(repo, ['worktree', 'remove', '--force', copia]); } catch { /* a pasta já saiu */ }
    try { git(repo, ['worktree', 'prune']); } catch { /* segue */ }
    if (!manter) { try { git(repo, ['branch', '-D', branch]); } catch { /* nem chegou a nascer */ } }
  }
  if (manter) {
    return aplicarCorrecao({ repo, branch, headAntes, cfg, alvoProj, abertosAntes, modo, instalarKit, sincronizarProjeto, log });
  }

  const aindaTravado = cfg?.ativo ? disjuntor(cfg) : null;
  if (aindaTravado) {
    return { ok: false, alterado: false, motivo: `autocorreção executou, mas o disjuntor continua ativo: ${aindaTravado.motivos.join('; ')}` };
  }
  if (res.status && listarMelhorias({ projeto: alvoProj }).length >= abertosAntes.length) {
    return { ok: false, motivo: `sessão de autocorreção falhou (código ${res.status})` };
  }
  return { ok: true, alterado: false, motivo: 'itens avaliados, sem mudança no código do kit.' };
}
