// Roda um programa com limite de tempo e, estourou, encerra a árvore inteira de processos.
// O timeout do spawnSync mata só o primeiro processo: no Windows ele é o cmd, e a IA continuaria mexendo no projeto.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

export const ESTOUROU = 124;

// Mesma assinatura do spawnSync. minutos = 0: sem limite.
export function executarComLimite(bin, args, { minutos = 0, shell = false, ...op } = {}) {
  if (!(minutos > 0)) return spawnSync(bin, args, { windowsHide: true, ...op, shell });
  return spawnSync(process.execPath, [import.meta.filename, String(minutos), shell ? '1' : '0', bin, ...args], { windowsHide: true, ...op });
}

function principal([minutos, shell, bin, ...args]) {
  const win = process.platform === 'win32';
  const filho = spawn(bin, args, { shell: shell === '1', stdio: 'inherit', windowsHide: true, detached: !win });
  const encerrar = () => {
    if (win) spawnSync('taskkill', ['/PID', String(filho.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(-filho.pid, 'SIGKILL'); } catch { /* já terminou */ } }
  };
  const sair = (codigo) => { clearTimeout(relogio); process.exitCode = codigo; };
  let estourou = false;
  // O temporizador do Node não passa de 2^31 ms.
  const relogio = setTimeout(() => {
    estourou = true;
    encerrar();
    console.error(`KIT: a sessão passou do limite de ${minutos} min e foi encerrada. Confira se ficou alteração sem commit.`);
  }, Math.min(Number(minutos) * 60e3, 2 ** 31 - 1));
  for (const sinal of ['SIGINT', 'SIGTERM']) process.on(sinal, () => { encerrar(); sair(130); });
  filho.on('error', (e) => { console.error(e.message); sair(127); });
  filho.on('exit', (codigo) => sair(estourou ? ESTOUROU : codigo ?? 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) principal(process.argv.slice(2));
