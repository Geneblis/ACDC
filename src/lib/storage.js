// Local persistence in IndexedDB, the browser's database. Only the extension's own pages and worker can open it.
// No data leaves the browser (LGPD). chrome.storage.session holds only what may vanish when the browser closes.

import { aplicarAjustes, sanearAjustes } from './config.js';
import { dbVazio, garantirLogImutavel, sanearBanco, sanearOrigensSei } from './banco.js';
import { terminoEfetivo } from './rulesEngine.js';

const REGISTROS = ['contratos'];
const ITENS = 'itens'; // single values: ajustes, sei, vistos
const LEGADO = 'acdc_db_v1'; // early builds kept everything in chrome.storage.local

let conexao = null;
function abrir() {
  conexao ||= new Promise((ok, falha) => {
    const req = indexedDB.open('acdc', 1);
    req.onupgradeneeded = () => {
      for (const loja of REGISTROS) req.result.createObjectStore(loja, { keyPath: 'id' });
      req.result.createObjectStore(ITENS, { keyPath: 'chave' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); conexao = null; };
      db.onclose = () => { conexao = null; };
      ok(db);
    };
    req.onerror = () => { conexao = null; falha(new Error('Não foi possível abrir o banco de dados do navegador.')); };
  });
  return conexao;
}

// Runs fn(transaction) and resolves with its requests' results only after the data is really saved.
async function transacao(lojas, modo, fn) {
  const t = (await abrir()).transaction(lojas, modo);
  const pedidos = fn(t);
  await new Promise((ok, falha) => {
    t.oncomplete = ok;
    t.onabort = () => falha(new Error(t.error?.name === 'QuotaExceededError'
      ? 'Não há espaço em disco para salvar.' : 'Não foi possível salvar no banco de dados do navegador.'));
  });
  return pedidos?.map((p) => p.result);
}

// Wakes the service worker and redraws other open panels.
const avisarMudanca = () => chrome.runtime.sendMessage({ tipo: 'DADOS_MUDARAM' }).catch(() => {});

const gravarBanco = (t, antigo, novo) => {
  for (const loja of REGISTROS) {
    const antes = new Map(antigo[loja].map((r) => [r.id, JSON.stringify(r)]));
    for (const r of novo[loja]) {
      if (antes.get(r.id) !== JSON.stringify(r)) t.objectStore(loja).put(r);
      antes.delete(r.id);
    }
    for (const id of antes.keys()) t.objectStore(loja).delete(id);
  }
  t.objectStore(ITENS).put({ chave: 'ajustes', valor: novo.config });
};

let migracao = null;
function migrarLegado() {
  migracao ||= navigator.locks.request('acdc-migracao', async () => {
    const antigo = (await chrome.storage.local.get(LEGADO))[LEGADO];
    if (!antigo) return;
    const novo = sanearBanco(antigo);
    await transacao([...REGISTROS, ITENS], 'readwrite', (t) => gravarBanco(t, dbVazio(), novo));
    await chrome.storage.local.remove(LEGADO);
  }).catch((e) => { migracao = null; throw e; });
  return migracao;
}

const porTexto = (k) => (a, b) => String(a[k] || '9999').localeCompare(String(b[k] || '9999'));

function temTrechoLegado(contratos) {
  return contratos.some((c) => c?.origens_sei && Object.values(c.origens_sei).some((v) => v && typeof v === 'object' && 'trecho' in v));
}

let limpezaTrechosFeita = false;
// Loading also puts the user's settings in effect, so rules never run with stale limits or sectors.
export async function carregar() {
  await migrarLegado();
  const [contratosBrutos, ajustes] = await transacao([...REGISTROS, ITENS], 'readonly', (t) => [
    ...REGISTROS.map((l) => t.objectStore(l).getAll()), t.objectStore(ITENS).get('ajustes'),
  ]);
  const contratos = contratosBrutos.map((c) => ({ ...c, origens_sei: sanearOrigensSei(c.origens_sei) }));
  if (!limpezaTrechosFeita && temTrechoLegado(contratosBrutos)) {
    limpezaTrechosFeita = true;
    await navigator.locks.request('acdc-db', async () => {
      await transacao(REGISTROS, 'readwrite', (t) => {
        const loja = t.objectStore('contratos');
        for (const c of contratos) loja.put(c);
      });
    });
  }
  const config = sanearAjustes(ajustes?.valor);
  aplicarAjustes(config);
  return {
    ...dbVazio(), config, contratos: contratos.sort((a, b) => (terminoEfetivo(a) || '9999').localeCompare(terminoEfetivo(b) || '9999')),
  };
}

// Read-modify-write under a lock: the panel and the service worker both write.
// Returning false from fn skips the write.
export async function atualizar(fn) {
  await migrarLegado();
  const novo = await navigator.locks.request('acdc-db', async () => {
    const antigo = await carregar();
    const copia = structuredClone(antigo);
    const r = fn(copia);
    if (r === false) return null;
    const final = r?.contratos ? r : copia;
    garantirLogImutavel(antigo, final);
    await transacao([...REGISTROS, ITENS], 'readwrite', (t) => gravarBanco(t, antigo, final));
    return final;
  });
  if (novo) avisarMudanca();
}

export async function lerItem(chave) {
  const [r] = await transacao([ITENS], 'readonly', (t) => [t.objectStore(ITENS).get(chave)]);
  return r?.valor;
}

export async function gravarItem(chave, valor) {
  await transacao([ITENS], 'readwrite', (t) => {
    if (valor === undefined) t.objectStore(ITENS).delete(chave);
    else t.objectStore(ITENS).put({ chave, valor });
  });
  avisarMudanca();
}

// LGPD (Art. 18) — selective erasure of a single contract (even with audit log), keeping edits/imports immutable.
export async function excluirContrato(id) {
  if (!id || typeof id !== 'string') throw new Error('Contrato inválido.');
  await navigator.locks.request('acdc-db', async () => {
    await transacao(REGISTROS, 'readwrite', (t) => {
      t.objectStore('contratos').delete(id);
    });
  });
  avisarMudanca();
}

// LGPD — erase everything the extension keeps, including settings and the audit log.
export async function apagarTudo() {
  await navigator.locks.request('acdc-db', async () => {
    await transacao([...REGISTROS, ITENS], 'readwrite', (t) => { for (const l of [...REGISTROS, ITENS]) t.objectStore(l).clear(); });
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
  });
  avisarMudanca();
}

export function onMudanca(cb) {
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.tipo === 'DADOS_MUDARAM' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) cb();
    return false;
  });
}
