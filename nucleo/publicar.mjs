// Leva os commits locais ao GitHub: traz a base, abre o PR, espera o CI, faz o merge e atualiza este checkout.
// Pode ser repetido: reaproveita o PR aberto e continua de onde parou.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { faltaVerde } from './andamento.mjs';
import { ehDocumento } from './caminhos.mjs';
import { registrarEdicao } from './despacho.mjs';
import { dormir } from './estado.mjs';
import { ehSegredo, mascarar, segredosNoTexto } from './seguranca.mjs';

// Sem terminal para responder: pedido de senha falha na hora em vez de travar.
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GH_PROMPT_DISABLED: '1' };
const executar = (programa) => (dir, a, timeout = 120e3) => {
  try {
    return execFileSync(programa, a, { cwd: dir, env, timeout, encoding: 'utf8', maxBuffer: 200e6, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  } catch (e) {
    const motivo = e.code === 'ENOENT' ? 'não instalado' : e.code === 'ETIMEDOUT' ? 'demorou demais' : `${e.stderr || ''}${e.stdout || ''}`.trim() || e.message;
    throw Object.assign(new Error(mascarar(`${programa} ${a[0]}: ${motivo}`)), { code: e.code });
  }
};
const gitReal = executar('git');
const ghReal = executar('gh');

// Branch que também recebe entregas: o PR volta para ela, para não promover homologação a produção sem ninguém pedir.
const INTERMEDIARIA = /^(dev|develop|development|desenvolvimento|homolog\w*|hml|staging|release([/-].*)?)$/i;

// O que cada commit acrescentou, por arquivo: [{ arquivo, commit, texto }].
function acrescimos(log) {
  const r = [];
  let commit = '';
  let atual = null;
  let cabecalho = false;
  for (const linha of log.split('\n')) {
    if (linha.startsWith('\0')) { commit = linha.slice(1).trim(); atual = null; } else if (linha.startsWith('diff --git ')) { cabecalho = true; atual = null; } else if (cabecalho && linha.startsWith('+++ ')) {
      atual = { arquivo: linha.slice(4).trim().replace(/^"?b\//, '').replace(/"$/, ''), commit, texto: '' };
      r.push(atual);
    } else if (linha.startsWith('@@')) cabecalho = false;
    else if (atual && !cabecalho && linha.startsWith('+')) atual.texto += `${linha.slice(1)}\n`;
  }
  return r;
}

// CI: devolve se algum check passou; sem check nenhum, false. Com workflow no projeto, dá um tempo para o check aparecer.
// shortcut: CI de fora do GitHub Actions que demore a se registrar não é esperado; exija o check na proteção da branch.
function esperarChecks(gh, raiz, repo, pr, pausa) {
  const temWorkflow = fs.existsSync(path.join(raiz, '.github', 'workflows'));
  for (let i = 0; ; i++) {
    try {
      gh(raiz, ['pr', 'checks', pr, '-R', repo, '--watch', '--fail-fast'], 8 * 60e3);
      return true;
    } catch (e) {
      if (e.code === 'ETIMEDOUT') throw new Error('o CI ainda está rodando. Espere e repita publicar');
      if (!/no checks reported/i.test(e.message)) throw new Error(`o CI não passou. ${e.message}`);
      if (!temWorkflow || i >= 6) return false;
      dormir(pausa);
    }
  }
}

export function publicar(cfg, { titulo = '', sessao, gh = ghReal, pausa = 5000 } = {}) {
  const { raiz } = cfg;
  const git = (...a) => gitReal(raiz, a);
  const tentar = (...a) => { try { return git(...a); } catch { return ''; } };

  if (!cfg.publicarAoConcluir) return 'PR desligado neste projeto ("publicarAoConcluir": false). Ficou no commit local';
  // Sempre no origin: num fork, o gh escolheria o repositório original, que é de terceiros.
  const repo = tentar('remote', 'get-url', 'origin');
  if (!repo) return 'Sem repositório remoto (origin). Ficou no commit local';
  let padrao;
  try {
    padrao = JSON.parse(gh(raiz, ['repo', 'view', repo, '--json', 'defaultBranchRef'])).defaultBranchRef?.name;
  } catch (e) {
    return `AVISO: não publicado, ficou no commit local. Precisa de repositório no GitHub e do gh com login (gh auth login). ${e.message}`;
  }
  if (!padrao) return 'AVISO: repositório remoto vazio, não há base para o PR. O primeiro push é com o usuário';

  const atual = tentar('symbolic-ref', '--short', '-q', 'HEAD');
  const base = INTERMEDIARIA.test(atual) ? atual : padrao;
  const remota = `origin/${base}`;
  const buscarBase = () => git('fetch', 'origin', `+refs/heads/${base}:refs/remotes/${remota}`);
  buscarBase();

  if (tentar('rev-parse', '-q', '--verify', 'MERGE_HEAD')) throw new Error('não publicado: há um merge em andamento neste checkout. Termine-o antes');
  const antes = git('rev-parse', 'HEAD');
  if (git('rev-list', '--count', `HEAD..${remota}`) !== '0') {
    try {
      git('merge', '--no-edit', remota);
    } catch (e) {
      tentar('merge', '--abort');
      throw new Error(`não publicado: ${remota} tem mudança que não junta sozinha com a sua. Nada foi alterado. ${e.message}`);
    }
    // Código de outra pessoa entrou aqui: a suíte e o build de antes não valem mais.
    for (const f of git('diff', '--name-only', '--relative', '-z', antes, 'HEAD').split('\0')) {
      if (f && !ehDocumento(f, cfg.docsDir)) registrarEdicao(cfg, path.join(raiz, f), sessao);
    }
  }

  const commits = git('rev-list', '--reverse', '--topo-order', '--no-merges', `${remota}..HEAD`).split('\n').filter(Boolean);
  if (!commits.length) return `Nada para publicar: ${base} já tem tudo${antes === git('rev-parse', 'HEAD') ? '' : ', e este checkout foi atualizado'}`;
  const tocados = git('diff', '--name-only', '--relative', '-z', `${remota}..HEAD`).split('\0').filter(Boolean);
  const soDocs = tocados.length > 0 && tocados.every((f) => ehDocumento(f, cfg.docsDir));
  const falta = soDocs ? [] : faltaVerde(cfg);
  if (falta.length) throw new Error(`não publicado: ${falta.join('; ')}. Resolva e repita publicar`);
  // Olha cada commit, não só o resultado: segredo apagado depois continua no histórico.
  const segredos = [...new Set(git('log', '--format=', '--name-only', '--diff-filter=d', '-z', `${remota}..HEAD`).split('\0').map((f) => f.trim()).filter(ehSegredo))];
  if (segredos.length) throw new Error(`não publicado: há arquivo de segredo nos commits (${segredos.join(', ')}). Mostre ao usuário`);

  const expostos = acrescimos(git('log', '-p', '--no-merges', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', '--format=%x00%h', `${remota}..HEAD`))
    .flatMap((a) => segredosNoTexto(a.texto).map((tipo) => `${a.arquivo} (${tipo}, commit ${a.commit})`));
  if (expostos.length) throw new Error(`não publicado: há segredo escrito nos commits: ${[...new Set(expostos)].join(', ')}. Apagar num commit novo não basta, ele continua no histórico. Mostre ao usuário, sem repetir o valor`);

  // Commit feito direto na base sai por uma branch só do remoto, com nome fixo enquanto o primeiro commit for o mesmo.
  const propria = !atual || atual === base;
  const branch = propria ? `kit/pr-${commits[0].slice(0, 10)}` : atual;
  git('push', 'origin', `HEAD:refs/heads/${branch}`);
  const ponta = git('rev-parse', 'HEAD');

  const assuntos = git('log', '--reverse', '--no-merges', '--format=- %s', `${remota}..HEAD`);
  let pr = JSON.parse(gh(raiz, ['pr', 'list', '-R', repo, '--head', branch, '--base', base, '--state', 'open', '--json', 'number,url']))[0];
  if (!pr) {
    const url = gh(raiz, ['pr', 'create', '-R', repo, '--head', branch, '--base', base, '--title', titulo || git('log', '-1', '--no-merges', '--format=%s'), '--body', `Commits:\n${assuntos}`]).split('\n').at(-1);
    pr = { url, number: url.split('/').at(-1) };
  }

  const numero = String(pr.number);
  try {
    const temCi = esperarChecks(gh, raiz, repo, numero, pausa);
    // Sem CI ninguém além desta máquina conferiu o código: quem decide é o usuário.
    if (!temCi && !soDocs && !cfg.mergeSemCi) {
      return `PR aberto, sem merge: ${pr.url}\n${assuntos}\nEste repositório não tem CI rodando no PR, então o merge fica com o usuário. Para o kit fazer o merge assim mesmo: "mergeSemCi": true no .kit/config.json. Commits novos entram neste mesmo PR.`;
    }
    // Merge commit, e não squash: só assim o checkout local avança sem reescrever o que já existe.
    gh(raiz, ['pr', 'merge', numero, '-R', repo, '--merge', '--match-head-commit', ponta, ...(propria ? ['--delete-branch'] : [])]);
    const estado = JSON.parse(gh(raiz, ['pr', 'view', numero, '-R', repo, '--json', 'state'])).state;
    if (estado !== 'MERGED') throw new Error(`o GitHub deixou o merge na fila (${estado})`);
  } catch (e) {
    throw new Error(`PR aberto, sem merge: ${pr.url}. ${e.message}`);
  }
  try {
    buscarBase();
    git('merge', '--ff-only', remota);
  } catch (e) {
    return `PR com merge em ${base}: ${pr.url}\nAVISO: este checkout não foi atualizado. ${e.message}`;
  }
  return `PR com merge em ${base}: ${pr.url}\n${assuntos}\nCheckout atualizado (${git('rev-parse', '--short', 'HEAD')})`;
}
