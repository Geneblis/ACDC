// Side panel UI (RNF05). Plain ES modules, no build step.

import { carregar, onMudanca } from '../lib/storage.js';
import { listarPendencias } from '../lib/rulesEngine.js';

const conteudo = document.getElementById('conteudo');
let abaAtual = 'alertas';

const h = (tag, props = {}, ...filhos) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...filhos.flat());
  return el;
};

const telas = {
  // RF02.2 — triage list ordered by severity.
  async alertas(db) {
    const itens = listarPendencias(db);
    if (!itens.length) return h('p', { className: 'vazio' }, 'Nenhuma pendência.');
    return itens.map((i) =>
      h('div', { className: `item g${i.gravidade}` },
        h('strong', {}, `${i.tipo} · ${i.numero_contrato || '—'}`),
        h('div', {}, i.fornecedor || ''),
        h('small', {}, i.dias < 0 ? `${-i.dias} dias em atraso` : `${i.dias} dias restantes`)));
  },
  // TODO: RF05 inventory list, filters and 24-field form.
  async inventario(db) {
    return h('p', {}, `${db.contratos.length} contrato(s). TODO: lista, filtros e formulário.`);
  },
  // TODO: RF06 Fila A steps, PAD (RN06) and promotion to inventory.
  async filaA(db) {
    return h('p', {}, `${db.filaA.length} registro(s). TODO.`);
  },
  // TODO: RF07 Fila B checklist (11 docs), steps and PAD (RN06).
  async filaB(db) {
    return h('p', {}, `${db.filaB.length} renovação(ões). TODO.`);
  },
  // TODO: RF09 CSV/XLSX export, JSON backup/import, alert e-mail.
  async dados() {
    return h('p', {}, 'TODO: exportação e backup.');
  },
};

async function render() {
  const db = await carregar();
  conteudo.replaceChildren(...[await telas[abaAtual](db)].flat());
}

document.getElementById('abas').addEventListener('click', (e) => {
  const aba = e.target.dataset.aba;
  if (!aba) return;
  abaAtual = aba;
  document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b === e.target));
  render();
});

chrome.storage.session.get('sessaoSei').then(({ sessaoSei }) => {
  if (sessaoSei) document.getElementById('sessao').textContent = `${sessaoSei.usuario} · ${sessaoSei.unidade || ''}`;
});

onMudanca(render);
render();
