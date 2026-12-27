// Segredos e comandos destrutivos. Vale para qualquer agente.
import path from 'node:path';

const EXEMPLO = /\.(example|sample|template|dist)(\.|$)/i;
const SEGREDOS = [
  /^\.env(\..+)?$/i, /\.(pem|key|p12|pfx|jks|keystore)$/i, /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^credentials(\.json)?$/i, /^secrets?\.(json|ya?ml|toml)$/i, /^service-account.*\.json$/i, /^\.(npmrc|pypirc|netrc)$/i,
];

export function ehSegredo(p) {
  if (!p) return false;
  const base = path.basename(String(p).replace(/["']/g, '').replace(/\\/g, '/'));
  return !EXEMPLO.test(base) && SEGREDOS.some((re) => re.test(base));
}

const TEXTO = /'[^'\n]*'|"[^"\n]*"/g;
const aspasFechadas = (s) => !/['"]/.test(s.replace(TEXTO, ''));
const MENSAGEM_GIT = /(^|[;&\n]\s*)(git\s+commit\b[^\n;&|"'`$<>]*\s-a?m\s*)"\$\(cat <<-?\s*(['"])(\w+)\3\n([\s\S]*?)\n[ \t]*\4[ \t]*\n[ \t]*\)"/g;
const HEREDOC = /^([ \t]*(?:(?:cd|mkdir(?:[ \t]+-p)?)[ \t]+(?:"[^"\n$`]*"|'[^'\n]*'|[^\s;&|<>"'`$()]+)[ \t]*(?:&&|;)[ \t]*)*cat[ \t]*>{1,2}[ \t]*("[^"\n$`]+"|'[^'\n]+'|[^\s<>|;&"'`$()]+)[ \t]*<<-?[ \t]*(['"]?)(\w+)\3)[ \t]*\n(?:[\s\S]*?\n)??[ \t]*\4[ \t]*(?=\n|$)/gm;

// Só olham o arquivo gravado, não o executam. Com pipe depois ("| sh") não vale.
const SO_OLHA = /(^|[\n;&])[ \t]*(?:wc|ls|git[ \t]+(?:add|diff|status))\b[^\n;&|<>`$()]*(?=[ \t]*(?:\n|;|&&|$))/g;

// Tira do comando o texto que ele só mostra, procura ou grava, para "echo 'rm -rf x'" não ser lido como um rm.
// Só formas em que o texto com certeza não é executado; na dúvida devolve o comando como veio e a trava vale.
export function semDados(cmd, { busca = false } = {}) {
  const base = String(cmd || '')
    .replace(MENSAGEM_GIT, (m, antes, git, _aspa, fim, corpo, pos, todo) => (
      aspasFechadas(todo.slice(0, pos)) && !corpo.split('\n').some((l) => l.trim() === fim) ? `${antes}${git}""` : m))
    .replace(HEREDOC, (m, cabeca, destino, aspa, _fim, pos, todo) => {
      // Sem aspas o shell expande $ e crase: o corpo só é texto se não tiver nenhum.
      if (!aspa && /[$`]/.test(m.slice(cabeca.length))) return m;
      const resto = (todo.slice(0, pos) + todo.slice(pos + m.length)).replace(SO_OLHA, '$1');
      // Arquivo citado de novo no mesmo comando pode ser executado nele.
      return aspasFechadas(todo.slice(0, pos)) && !resto.includes(path.basename(destino.replace(/["']/g, ''))) ? cabeca : m;
    });
  const fora = base.replace(TEXTO, '').replace(/\d?>&\d|\d?>\s*(\/dev\/null|\$null)(?=\s|$)/g, '');
  // Substituição de comando, escape, redirecionamento ou pipe para algo que não seja leitura: pode virar execução.
  if (/`|\$\(|\\["']/.test(base) || /['"<>]/.test(fora) || /(?<!\|)\|(?!\||\s*(?:head|tail|wc|grep)\b)/.test(fora)) return base;
  return base.replace(/(?:'[^'\n]*'|"[^"\n]*"|[^;&|\n'"])+/g, (parte) => {
    if (/^\s*(echo|printf)\s/.test(parte) || (busca && /^\s*(grep|rg)\s/.test(parte) && !/--(pre|hostname-bin)/.test(parte))) return parte.replace(TEXTO, '""');
    if (/^\s*git\s+commit\s/.test(parte)) return parte.replace(/(\s(?:-a?m|--message)[\s=]*)('[^'\n]*'|"[^"\n]*")/g, '$1""');
    const kit = parte.match(/^\s*node\s+(?:"[^"\n]*cli\.mjs"|[^\s"']*cli\.mjs)\s+(?:melhorias\s+anotar|conhecimento\s+buscar)\s/)?.[0];
    return kit ? kit + parte.slice(kit.length).replace(TEXTO, '""') : parte;
  });
}

// shortcut: divide por espaço, vírgula e redirecionamento; não entende variável nem curinga. Trocar por parser de shell se escapar algo real.
// --exclude=.env deixa o arquivo de fora: não é tocar nele.
export const segredoNoComando = (cmd) => semDados(cmd).replace(/--exclude(-dir)?=("[^"\n]*"|'[^'\n]*'|[^\s;&|<>]+)/g, '').split(/[\s,;|&<>()=`]+/).find(ehSegredo);
export const comandoTocaSegredo = (cmd) => Boolean(segredoNoComando(cmd));

const algumaParte = (cmd, testar) => cmd.split(/[;&|\n]+/).some(testar);

// As opções valem antes ou depois do caminho: "rm x -rf" apaga igual.
const rmRf = (cmd) => algumaParte(cmd, (parte) => {
  const resto = parte.match(/(?:^|[\s"'`(/\\!])rm(\s.*)/)?.[1];
  return Boolean(resto) && /\s(-\w*r|--recursive)/i.test(resto) && /\s(-\w*f|--force)/.test(resto);
});

// O PowerShell aceita apelido e parâmetro abreviado: "ri x -r -fo".
const removeItem = (cmd) => algumaParte(cmd, (parte) => {
  const resto = parte.match(/(?:^|[\s"'`({\\])(?:Remove-Item|ri|rd|rmdir|del|erase)(\s.*)/i)?.[1];
  return Boolean(resto) && /\s-r(e\w*)?\b/i.test(resto) && /\s-fo\w*/i.test(resto);
});

// Opções globais ficam entre "git" e o subcomando: "git -C pasta reset" é "git reset".
const VALOR = String.raw`(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|"']+)`;
const GLOBAIS_GIT = new RegExp(String.raw`\bgit(?:\.exe)?(?:\s+(?:(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)(?:\s+|=)${VALOR}|(?!(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)[\s=])--?[\w-]+(?:=${VALOR})?))*(?=\s+[a-z])`, 'gi');

// Volta ao commit uma pasta, um curinga ou tudo. Arquivo citado pelo nome continua livre.
const SEM_EXTENSAO = /(^|\/)(dockerfile|makefile|license|procfile|gemfile|jenkinsfile)$/i;
const pastaOuTudo = (p) => /[*?]|[\\/]$|^:|(^|[\\/])\.{1,2}$/.test(p);
const descartaEmMassa = (cmd) => algumaParte(cmd, (parte) => {
  const [, verbo, resto] = parte.replace(/\s\d?>{1,2}.*$/, '').match(/\bgit\s+(checkout|restore|switch)\s+(.*)/i) || [];
  if (!verbo) return false;
  const partes = resto.split(/\s+/).map((x) => x.replace(/["'`()]/g, '')).filter(Boolean);
  const corte = partes.indexOf('--');
  const antes = corte < 0 ? partes : partes.slice(0, corte);
  if (verbo.toLowerCase() !== 'restore' && antes.some((x) => /^(-f|--force|--discard-changes)$/.test(x))) return true;
  if (verbo.toLowerCase() === 'switch') return false;
  const restaura = verbo.toLowerCase() === 'restore';
  // Só tira do stage: o arquivo no disco não muda.
  if (restaura && antes.some((x) => /^(--staged|-S)$/.test(x)) && !antes.some((x) => /^(--worktree|-W|-SW|-WS)$/.test(x))) return false;
  const livres = antes.filter((x, i) => !x.startsWith('-') && !/^(-s|--source|-b|-B)$/.test(antes[i - 1] || ''));
  const certos = [...(corte < 0 ? [] : partes.slice(corte + 1)), ...(restaura ? livres : [])];
  // Sem "--", "git checkout nome" costuma ser branch: só vale o que com certeza é pasta.
  return certos.some((x) => pastaOuTudo(x) || (!/\.[^\\/]+$/.test(x) && !SEM_EXTENSAO.test(x))) || livres.some(pastaOuTudo);
});

const NOME_SQL = String.raw`(?:[\w$#]+|\[[^\]\n]+\]|\\?"[^"\n]+")`;

const PERIGOS = [
  [{ test: rmRf }, 'rm recursivo forçado'],
  [/\bgit\s+push\b.*\s(--force(?!-with-lease)|-f)\b/i, 'git push --force'],
  [/\bgit\s+push\b[^;&|\n]*\s(-\w*f\w*|--mirror\b|["']?\+[^\s+])/, 'git push --force'],
  [/\bgit\s+reset\b[^;&|\n]*\s--hard\b/i, 'git reset --hard'],
  [/\bgit\s+clean\b[^;&|\n]*\s(-\w*f|--force\b)/i, 'git clean -f'],
  [{ test: descartaEmMassa }, 'descartar alterações locais em massa; cite cada arquivo'],
  [/\bgit\s+branch\b[^;&|\n]*\s(-D\b|-df\b|-fd\b|--delete\s+(--force|-f)\b|(--force|-f)\s+(--delete|-d)\b|-d\s+(--force|-f)\b)/, 'git branch -D'],
  [/\bgit\s+stash\s+clear\b/, 'git stash clear'],
  [/\bgit\s+add\b[^;&|\n]*\s(-A\b|--all\b|["']?(\.[\\/]?|\*|:\/)["']?(?=[\s;&|)]|$))/, 'git add em massa; use caminhos explícitos'],
  [/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i, 'DROP/TRUNCATE em banco'],
  [new RegExp(String.raw`\bdelete\s+from\s+${NOME_SQL}(?:\s*\.\s*${NOME_SQL})*\s*(;|$|"|')`, 'i'), 'DELETE sem WHERE'],
  [/\bRemove-Item\b(?=.*-Recurse)(?=.*-Force)/i, 'Remove-Item -Recurse -Force'],
  [{ test: removeItem }, 'Remove-Item -Recurse -Force'],
  [/\bfind\b[^;&|\n]*\s-(delete\b|(exec|execdir|ok|okdir)\s+(\S*\/)?rm\b)/, 'find que apaga em massa'],
  [/\b(rd|rmdir)\b[^;&|\n]*\s\/s\b/i, 'rmdir /s'],
  [/\bdel\s+.*\/s\b/i, 'del /s'],
  [/\b(mkfs|format\s+[a-z]:)/i, 'formatar disco'],
  [/\bdd\s+if=/i, 'dd'],
  [/\bchmod\s+-R\s+777\b/, 'chmod -R 777'],
  [/:\(\)\s*\{.*\};\s*:/, 'fork bomb'],
];

export function perigo(cmd) {
  const limpo = semDados(cmd, { busca: true });
  // Confere também o comando como veio: o valor de uma opção global (-c alias.x='!...') pode ser o próprio perigo.
  const direto = limpo.replace(/\\\r?\n/g, ' ').replace(GLOBAIS_GIT, 'git');
  const achou = PERIGOS.find(([re]) => re.test(limpo) || re.test(direto));
  return achou ? achou[1] : null;
}

export const mascarar = (texto) => String(texto)
  .replace(/\b(bearer\s+)[\w.~+/=-]{8,}/gi, '$1[REDACTED]')
  .replace(/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[REDACTED]@')
  .replace(/((?:api[_-]?key|token|secret|senha|password)\s*[:=]\s*)\S+/gi, '$1[REDACTED]')
  .replace(/\b(sk|ghp|gho|xox[bp])[-_][A-Za-z0-9_-]{12,}/g, '[REDACTED]');
