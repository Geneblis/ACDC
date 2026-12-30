// In-memory stand-in for the chrome.* APIs, so the worker and the panel run under `node --test` without a browser.
const BASE = 'chrome-extension://teste/';

// Only what storage.js uses. It copies values like the real one and commits after the current task.
function instalarIndexedDB() {
  const lojas = new Map();
  const pedido = (result) => ({ result: structuredClone(result) });
  const loja = (nome) => {
    const { chave, dados } = lojas.get(nome);
    return {
      getAll: () => pedido([...dados.values()]),
      getAllKeys: () => pedido([...dados.keys()]),
      get: (k) => pedido(dados.get(k)),
      put: (v) => { if (!v[chave]) throw new Error('DataError'); dados.set(v[chave], structuredClone(v)); },
      delete: (k) => { dados.delete(k); },
      clear: () => dados.clear(),
    };
  };
  const db = {
    createObjectStore: (nome, { keyPath }) => { lojas.set(nome, { chave: keyPath, dados: new Map() }); },
    transaction: (nomes) => {
      const t = { objectStore: (n) => { if (!nomes.includes(n)) throw new Error(`NotFoundError ${n}`); return loja(n); } };
      setTimeout(() => t.oncomplete(), 0);
      return t;
    },
  };
  globalThis.indexedDB = {
    open: () => {
      const req = { result: db };
      setTimeout(() => { if (!lojas.size) req.onupgradeneeded(); req.onsuccess(); }, 0);
      return req;
    },
  };
}

export function instalarChrome() {
  instalarIndexedDB();
  const ouvintes = { mensagem: [], mudanca: [] };
  const abas = { criadas: [], enviadas: [], responder: async () => { throw new Error('no tab'); } };
  const evento = (lista = []) => ({ addListener: (f) => lista.push(f) });
  const area = (nome) => {
    let dados = {};
    const avisar = (changes) => {
      if (Object.keys(changes).length) for (const f of ouvintes.mudanca) f(changes, nome);
    };
    const remover = async (ks) => {
      const m = {};
      for (const k of [ks].flat()) if (k in dados) { m[k] = { oldValue: dados[k] }; delete dados[k]; }
      avisar(m);
    };
    return {
      get: async (ks) => structuredClone(ks == null ? dados : Object.fromEntries([ks].flat().filter((k) => k in dados).map((k) => [k, dados[k]]))),
      set: async (novo) => {
        const m = {};
        for (const [k, v] of Object.entries(structuredClone(novo))) {
          if (JSON.stringify(dados[k]) !== JSON.stringify(v)) m[k] = { oldValue: dados[k], newValue: v };
          dados[k] = v;
        }
        avisar(m);
      },
      remove: remover,
      clear: () => remover(Object.keys(dados)),
      setAccessLevel: async () => {},
    };
  };
  const badge = { texto: '' };
  globalThis.chrome = {
    runtime: { id: 'teste', getURL: (p) => BASE + p, onMessage: evento(ouvintes.mensagem), onInstalled: evento(), onStartup: evento(), sendMessage: async (m) => enviar(m, { id: 'teste', url: `${BASE}src/sidepanel/sidepanel.html` }) },
    storage: { local: area('local'), session: area('session'), onChanged: evento(ouvintes.mudanca) },
    sidePanel: { setPanelBehavior() {}, open: async () => {} },
    alarms: { get: async () => undefined, create() {}, onAlarm: evento() },
    action: { setBadgeText: async ({ text }) => { badge.texto = text; }, setBadgeBackgroundColor: async () => {} },
    tabs: {
      query: async () => [],
      create: async (a) => { abas.criadas.push(a.url); },
      update: async () => {},
      sendMessage: async (id, m) => { abas.enviadas.push(m); return abas.responder(id, m); },
      onRemoved: evento(),
    },
  };
  function enviar(msg, sender) {
    return new Promise((ok) => {
      const assincrono = ouvintes.mensagem.map((f) => f(msg, sender, ok)).some((r) => r === true);
      if (!assincrono) ok(undefined);
    });
  }
  return { enviar, abas, badge };
}
