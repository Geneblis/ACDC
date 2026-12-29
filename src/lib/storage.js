// Local persistence (chrome.storage.local). No data leaves the browser (LGPD).
// TODO: migrate to IndexedDB if volume grows.

const KEY = 'acdc_db_v1';

export const dbVazio = () => ({ versao: 1, contratos: [], filaA: [], filaB: [], config: {} });

export async function carregar() {
  const r = await chrome.storage.local.get(KEY);
  return { ...dbVazio(), ...(r[KEY] || {}) };
}

export async function salvar(db) {
  await chrome.storage.local.set({ [KEY]: db });
}

// RF08 — audit log is append-only: refuse any write that edits or removes old entries.
export function garantirLogImutavel(antigo, novo) {
  for (const c of antigo.contratos) {
    const n = novo.contratos.find((x) => x.id === c.id);
    const logAntigo = c.log_auditoria || [];
    const logNovo = n?.log_auditoria || [];
    if (n && JSON.stringify(logNovo.slice(0, logAntigo.length)) !== JSON.stringify(logAntigo)) {
      throw new Error(`Log de auditoria do contrato ${c.numero_contrato} não pode ser alterado.`);
    }
  }
}

export async function atualizar(fn) {
  const antigo = await carregar();
  const novo = (await fn(structuredClone(antigo))) || antigo;
  garantirLogImutavel(antigo, novo);
  await salvar(novo);
  return novo;
}

export function onMudanca(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) cb(changes[KEY].newValue);
  });
}
