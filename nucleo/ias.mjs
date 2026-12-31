// Detecção e verificação da IA em uso; separado de rodar.mjs para os hooks não carregarem o executor autônomo.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { INSTALADO, lerJson } from './config.mjs';

export function detectarIa(preferida = '') {
  if (preferida) return preferida;
  if (process.env.ANTIGRAVITY_CONVERSATION_ID || process.env.ANTIGRAVITY_LS_ADDRESS) return 'antigravity';
  if (process.env.CLAUDECODE || process.env.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (process.env.OPENCODE) return 'opencode';
  const reg = lerJson(path.join(INSTALADO(), 'instalado.json')).valor;
  for (const ia of ['antigravity', 'claude', 'opencode']) if (reg?.ias?.includes(ia)) return ia;
  return 'antigravity';
}

// Confere antes do laço se a CLI da IA está no PATH e (no Claude) com login ativo: falha de ambiente não vira pendência da task.
export function verificarIa(ia, { executar = spawnSync } = {}) {
  const win = process.platform === 'win32';
  const bin = { antigravity: 'agy', claude: 'claude', opencode: 'opencode' }[ia];
  if (!bin) throw new Error(`IA não suportada em rodar: ${ia}. Use: antigravity, claude ou opencode`);
  const ver = executar(bin, ['--version'], { shell: win && bin !== 'agy', encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (ver.error || ver.status !== 0) {
    throw new Error(`CLI "${bin}" não encontrada ou indisponível no PATH. Instale a CLI de ${ia} ou rode com outra IA (--ia antigravity|claude|opencode).`);
  }
  if (ia === 'claude') {
    const auth = executar('claude', ['auth', 'status'], { shell: win, encoding: 'utf8', timeout: 15000, windowsHide: true });
    const saida = `${auth.stdout || ''}${auth.stderr || ''}`.trim();
    let deslogado = auth.error || auth.status !== 0;
    if (!deslogado) {
      try { deslogado = JSON.parse(saida).loggedIn === false; } catch { deslogado = /"loggedIn"\s*:\s*false|\bnot\s+logged\s+in\b/i.test(saida); }
    }
    if (deslogado) throw new Error('CLI "claude" sem login ativo (auth status loggedIn: false). Rode "claude auth login" no terminal e tente novamente.');
  }
}
