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

// shortcut: divide por espaço, aspas e redirecionamento; não entende variável nem curinga. Trocar por parser de shell se escapar algo real.
export const comandoTocaSegredo = (cmd) => String(cmd || '').split(/[\s;|&<>()=`]+/).some(ehSegredo);

function rmRf(cmd) {
  return cmd.split(/[;&|]+/).some((parte) => {
    const m = parte.match(/(?:^|\s)rm\s+((?:-{1,2}[\w-]+\s*)+)/);
    return Boolean(m) && /(^|\s)(-\w*r|--recursive)/i.test(m[1]) && /(^|\s)(-\w*f|--force)/.test(m[1]);
  });
}

const PERIGOS = [
  [{ test: rmRf }, 'rm recursivo forçado'],
  [/\bgit\s+push\b.*\s(--force(?!-with-lease)|-f)\b/i, 'git push --force'],
  [/\bgit\s+reset\s+--hard\b/i, 'git reset --hard'],
  [/\bgit\s+clean\s+-\w*f/i, 'git clean -f'],
  [/\bgit\s+(checkout|restore)\s+(--\s+)?\.(\s|$)/i, 'descartar todas as alterações locais'],
  [/\bgit\s+branch\s+-D\b/, 'git branch -D'],
  [/\bgit\s+add\s+(-A\b|--all\b|\.(\s|$))/, 'git add em massa; use caminhos explícitos'],
  [/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i, 'DROP/TRUNCATE em banco'],
  [/\bdelete\s+from\s+\w+\s*(;|$|")/i, 'DELETE sem WHERE'],
  [/\bRemove-Item\b(?=.*-Recurse)(?=.*-Force)/i, 'Remove-Item -Recurse -Force'],
  [/\b(rd|rmdir)\s+\/s\b/i, 'rmdir /s'],
  [/\bdel\s+.*\/s\b/i, 'del /s'],
  [/\b(mkfs|format\s+[a-z]:)/i, 'formatar disco'],
  [/\bdd\s+if=/i, 'dd'],
  [/\bchmod\s+-R\s+777\b/, 'chmod -R 777'],
  [/:\(\)\s*\{.*\};\s*:/, 'fork bomb'],
];

export function perigo(cmd) {
  const achou = PERIGOS.find(([re]) => re.test(String(cmd || '')));
  return achou ? achou[1] : null;
}

export const mascarar = (texto) => String(texto)
  .replace(/((?:api[_-]?key|token|secret|senha|password)\s*[:=]\s*)\S+/gi, '$1[REDACTED]')
  .replace(/\b(sk|ghp|gho|xox[bp])[-_][A-Za-z0-9_-]{12,}/g, '[REDACTED]');
