import assert from 'node:assert/strict';
import test from 'node:test';
import { preparar } from '../nucleo/despacho.mjs';
import { indiceDocs } from '../nucleo/pacote.mjs';
import { projeto } from './apoio.mjs';

const CHEIO = Array.from({ length: 200 }, () => 'x'.repeat(80)).join('\n');
const GRANDE = `# Design\n## Banco\n${CHEIO}\n\`\`\`md\n## Exemplo\n\`\`\`\n## Rotas\nfim\n### Detalhe\n### T-020: Criar tabela\nobj`;
const montar = (t, arquivos) => {
  const p = projeto({ arquivos });
  t.after(p.fim);
  return p;
};

test('indice: documento grande traz secoes e tasks com as linhas; bloco de codigo e arquivo morto ficam fora', (t) => {
  const p = montar(t, { 'docs/DESIGN.md': GRANDE, 'docs/arquivo/VELHO.md': GRANDE });
  assert.equal(indiceDocs(p.cfg), 'docs/DESIGN.md: Banco 2-205 · Rotas 206-208 · T-020: Criar tabela 209-210');
});

test('indice: CRLF nao muda nome nem linhas', (t) => {
  const p = montar(t, { 'docs/DESIGN.md': GRANDE.replaceAll('\n', '\r\n') });
  assert.equal(indiceDocs(p.cfg), 'docs/DESIGN.md: Banco 2-205 · Rotas 206-208 · T-020: Criar tabela 209-210');
});

test('indice: documento pequeno fica fora, e passou do teto vai so o nome', (t) => {
  assert.equal(indiceDocs(montar(t, {}).cfg), '');
  const p = montar(t, { 'docs/A.md': GRANDE, 'docs/B.md': GRANDE });
  assert.match(indiceDocs(p.cfg, 100), /^docs\/A\.md: Banco .*\nGrandes, sem índice aqui .*: docs\/B\.md$/);
});

test('indice: vai no pacote do planejador e nao no do testador', (t) => {
  const p = montar(t, { 'docs/DESIGN.md': GRANDE });
  const pedir = (agente, prompt) => preparar({ cfg: p.cfg, agente, prompt, ia: 'claude' }).prompt;
  assert.match(pedir('planejador', 'NIVEL: ENXUTO\nplaneje'), /# ÍNDICE DOS DOCUMENTOS GRANDES[^\n]*\ndocs\/DESIGN\.md: Banco 2-205/);
  assert.doesNotMatch(pedir('testador', 'TASK: T-012'), /ÍNDICE DOS DOCUMENTOS GRANDES/);
});
