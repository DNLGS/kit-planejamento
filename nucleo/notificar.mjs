// Notificações leves para o /kit-rodar: alerta desktop nativo, som e/ou webhook HTTP.
// Nunca lança exceção nem vaza segredos (sempre passa por mascarar).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { mascarar } from './seguranca.mjs';

const ESCAPE_PS = (s) => String(s || '').replace(/'/g, "''").replace(/\r?\n/g, ' ');
const ESCAPE_AS = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');

function notificarDesktop(titulo, mensagem, spawnFn) {
  try {
    if (process.platform === 'win32') {
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms;',
        '$n = New-Object System.Windows.Forms.NotifyIcon;',
        '$n.Icon = [System.Drawing.SystemIcons]::Information;',
        `$n.BalloonTipTitle = '${ESCAPE_PS(titulo)}';`,
        `$n.BalloonTipText = '${ESCAPE_PS(mensagem)}';`,
        '$n.Visible = $true; $n.ShowBalloonTip(4000);',
        'Start-Sleep -Milliseconds 300; $n.Dispose();',
      ].join(' ');
      spawnFn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore', timeout: 5000, windowsHide: true });
      return true;
    }
    if (process.platform === 'darwin') {
      spawnFn('osascript', ['-e', `display notification "${ESCAPE_AS(mensagem)}" with title "${ESCAPE_AS(titulo)}"`], { stdio: 'ignore', timeout: 5000 });
      return true;
    }
    spawnFn('notify-send', [titulo, mensagem], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export async function notificar(cfg, { evento = 'fim', titulo = '', mensagem = '' } = {}, { spawnFn = spawnSync, fetchFn = fetch } = {}) {
  const n = cfg?.notificacoes;
  if (!n?.ativo) return { enviado: false, motivo: 'desligado' };
  const permitidos = Array.isArray(n.eventos) ? n.eventos : ['fim', 'critico', 'disjuntor', 'autocorrecao', 'erro'];
  if (!permitidos.includes(evento)) return { enviado: false, motivo: 'evento filtrado' };

  const projeto = path.basename(cfg.principal || cfg.raiz || 'kit');
  const titLimpo = mascarar(titulo || `Kit · ${projeto}`).slice(0, 120);
  const msgLimpa = mascarar(mensagem || evento).slice(0, 500);
  const canais = [];

  if (n.som) {
    try { process.stdout.write('\x07'); canais.push('som'); } catch { /* ok */ }
  }
  if (n.desktop !== false && notificarDesktop(titLimpo, msgLimpa, spawnFn)) {
    canais.push('desktop');
  }
  if (n.webhook && /^https?:\/\//i.test(String(n.webhook).trim())) {
    try {
      const texto = `**${titLimpo}**\n${msgLimpa}`;
      await fetchFn(String(n.webhook).trim(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ evento, projeto, titulo: titLimpo, mensagem: msgLimpa, content: texto, text: texto, quando: new Date().toISOString() }),
        signal: AbortSignal.timeout(5000),
      });
      canais.push('webhook');
    } catch { /* webhook indisponível não pode quebrar a fila */ }
  }
  return { enviado: canais.length > 0, canais };
}

// Versão síncrona leve (dispara webhook em segundo plano sem travar laços síncronos como rodarFila).
export function notificarSemEsperar(cfg, dados, deps) {
  const p = notificar(cfg, dados, deps);
  p.catch(() => {});
  return p;
}
