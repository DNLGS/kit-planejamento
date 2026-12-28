// Limpeza e higiene do kit: remove worktrees órfãs, restos antigos em TEMP e rotaciona logs sem apagar travas ativas.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rotacionarAtividade } from './atividade.mjs';
import { rotacionarCusto } from './custo.mjs';
import { donoDaTrava, emAndamento, lerEstado } from './estado.mjs';
import { rotacionarMelhorias } from './melhorias.mjs';
import { descartar } from './paralelo.mjs';
import { listarTasks } from './tarefas.mjs';

const PREFIXOS_TEMP = /^(kit-build|kit-edicoes|kit-testes-|kit-autocorrecao-)/;
const TRAVA_VELHA = 12 * 60e3;

function tamanhoPasta(p) {
  let total = 0;
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) return 0;
    if (!st.isDirectory()) return st.size;
    for (const x of fs.readdirSync(p)) total += tamanhoPasta(path.join(p, x));
  } catch { /* sumiu ou sem permissão */ }
  return total;
}

function temTravaAtiva(dir) {
  try {
    for (const x of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, x.name);
      if (x.isDirectory()) {
        if (temTravaAtiva(abs)) return true;
        continue;
      }
      if (!x.name.endsWith('.lock')) continue;
      const st = fs.statSync(abs);
      if (Date.now() - st.mtimeMs > TRAVA_VELHA) continue;
      const dono = donoDaTrava(abs);
      if (!dono) return true;
      try { process.kill(dono.pid, 0); return true; } catch (e) { if (e.code === 'EPERM') return true; }
    }
  } catch { /* ok */ }
  return false;
}

function formatarBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function git(dir, ...a) {
  return execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
}

function limparWorktrees(cfg, { simular = false } = {}) {
  const passos = [];
  let bytes = 0;
  if (!cfg?.ativo) return { passos, bytes };
  const principal = cfg.principal || cfg.raiz;
  const estado = lerEstado(principal);
  const vivos = new Set(Object.values(estado.agentes || {}).filter(emAndamento).map((a) => a.task).filter(Boolean));
  const tasks = new Map(listarTasks(cfg, { arquivadas: true }).map((t) => [t.id, t]));
  const pastaWt = path.join(principal, '.worktrees');

  if (fs.existsSync(pastaWt)) {
    for (const nome of fs.readdirSync(pastaWt)) {
      const dir = path.join(pastaWt, nome);
      if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
      if (vivos.has(nome)) continue;
      const task = tasks.get(nome);
      if (task && !task.feita) continue;
      const tam = tamanhoPasta(dir);
      bytes += tam;
      passos.push(`${simular ? 'removeria' : 'removida'} worktree órfã ${nome} (${formatarBytes(tam)})`);
      if (!simular) {
        try {
          descartar(cfg, nome);
        } catch {
          try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* ok */ }
        }
      }
    }
  }

  try {
    if (!simular) git(principal, 'worktree', 'prune');
    const branches = git(principal, 'branch', '--list', 'kit/T-*').split(/\r?\n/).map((b) => b.replace(/^[*\s+]+/, '').trim()).filter(Boolean);
    for (const br of branches) {
      const tid = br.slice(4);
      if (vivos.has(tid)) continue;
      const wtExiste = fs.existsSync(path.join(pastaWt, tid));
      const task = tasks.get(tid);
      if (wtExiste || (task && !task.feita)) continue;
      passos.push(`${simular ? 'removeria' : 'removida'} branch órfã ${br}`);
      if (!simular) {
        try { git(principal, 'branch', '-D', br); } catch { /* ok */ }
      }
    }
  } catch { /* pasta sem git */ }
  return { passos, bytes };
}

function limparTemp({ simular = false, idadeMs = 24 * 3600e3, tmpDir = os.tmpdir() } = {}) {
  const passos = [];
  let bytes = 0;
  if (!fs.existsSync(tmpDir)) return { passos, bytes };
  const agora = Date.now();

  const avaliar = (abs, rotulo) => {
    let st;
    try { st = fs.statSync(abs); } catch { return; }
    if (agora - st.mtimeMs < idadeMs) return;
    if (st.isDirectory() && temTravaAtiva(abs)) return;
    const tam = tamanhoPasta(abs);
    bytes += tam;
    passos.push(`${simular ? 'removeria' : 'removido'} temp ${rotulo} (${formatarBytes(tam)})`);
    if (!simular) {
      try { fs.rmSync(abs, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* ocupado */ }
    }
  };

  for (const nome of fs.readdirSync(tmpDir)) {
    if (!PREFIXOS_TEMP.test(nome)) continue;
    const abs = path.join(tmpDir, nome);
    if (nome === 'kit-build' || nome === 'kit-edicoes') {
      if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const filho of fs.readdirSync(abs)) avaliar(path.join(abs, filho), `${nome}/${filho}`);
    } else {
      avaliar(abs, nome);
    }
  }
  return { passos, bytes };
}

function limparLogs({ simular = false } = {}) {
  const passos = [];
  let bytes = 0;
  if (simular) {
    const candidatos = [
      ['melhorias.jsonl', () => rotacionarMelhorias({ maxBytes: Infinity })],
    ];
    void candidatos;
    passos.push('rotacionaria logs grandes (melhorias.jsonl, custo.jsonl, atividade.jsonl) se acima do limite');
    return { passos, bytes };
  }
  for (const [nome, r] of [
    ['melhorias.jsonl', rotacionarMelhorias({ forcar: true })],
    ['custo.jsonl', rotacionarCusto({ forcar: true })],
    ['atividade.jsonl', rotacionarAtividade({ forcar: true })],
  ]) {
    if (r.rotacionado) {
      const ganho = Math.max(0, r.antes - r.depois);
      bytes += ganho;
      passos.push(`rotacionado ${nome}: ${formatarBytes(r.antes)} → ${formatarBytes(r.depois)}`);
    }
  }
  return { passos, bytes };
}

export function limpar(cfg, { worktrees = false, temp = false, logs = false, simular = false, idadeMs = 24 * 3600e3, tmpDir = os.tmpdir() } = {}) {
  const tudo = !worktrees && !temp && !logs;
  const passos = [];
  let bytes = 0;
  if (tudo || worktrees) {
    const r = limparWorktrees(cfg, { simular });
    passos.push(...r.passos);
    bytes += r.bytes;
  }
  if (tudo || temp) {
    const r = limparTemp({ simular, idadeMs, tmpDir });
    passos.push(...r.passos);
    bytes += r.bytes;
  }
  if (tudo || logs) {
    const r = limparLogs({ simular });
    passos.push(...r.passos);
    bytes += r.bytes;
  }
  const cab = simular ? 'SIMULAÇÃO, nada foi alterado\n' : '';
  const texto = passos.length
    ? `${cab}${passos.join('\n')}${bytes ? `\nTotal ${simular ? 'a liberar' : 'liberado'}: ${formatarBytes(bytes)}` : ''}`
    : `${cab}nada para limpar`;
  return { passos, bytes, texto };
}
