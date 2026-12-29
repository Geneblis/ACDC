// Service worker: badge counter, alerts, SEI page messages and navigation requests.
// Everything that comes from a page is untrusted: it is type-checked, bounded and never saved to the inventory by itself.

import { carregar, atualizar, gravarItem, lerItem, onMudanca } from '../lib/storage.js';
import { listarPendencias, atualizarStatusAutomatico, calcAlerta } from '../lib/rulesEngine.js';
import { CFG } from '../lib/config.js';
import { registrarArvore } from '../lib/contratos.js';
import { onlyDigits } from '../lib/cnpj.js';
import { parseTooltip } from '../lib/extractors.js';
import { descrever, ehNovo, juntarListas, registrarLista, vistosVazio } from '../lib/novos.js';

const PRAZO_ACAO = 5 * 60_000;


// Set on every start, not only on install: an extension loaded while disabled may never get that event.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.alarms.get('recalcular').then((a) => a || chrome.alarms.create('recalcular', { periodInMinutes: 60 }));

chrome.runtime.onInstalled.addListener(() => recalcular());
chrome.runtime.onStartup.addListener(() => recalcular());
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'recalcular') recalcular(); });

onMudanca(() => recalcular(true));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.processos) recalcular();
});

const sessao = async (k) => (await chrome.storage.session.get(k))[k];
const lerVistos = async () => await lerItem('vistos') || vistosVazio();

async function contagem() {
  const [db, vistos, processos = []] = await Promise.all([carregar(), lerVistos(), sessao('processos')]);
  return {
    pendencias: listarPendencias(db).length,
    novos: processos.filter((p) => p.relacionado && ehNovo(p, vistos)).length,
  };
}

// `reler` asks the open SEI page to refresh its marks; only when contracts or settings change, never for page reads.
async function recalcular(reler = false) {
  if (atualizarStatusAutomatico(await carregar())) await atualizar((db) => atualizarStatusAutomatico(db));
  const n = await contagem();
  const total = n.pendencias + n.novos;
  await chrome.action.setBadgeBackgroundColor({ color: '#c62828' });
  await chrome.action.setBadgeText({ text: total ? String(total) : '' });
  // Tabs without the extension's script just refuse the message.
  for (const aba of await chrome.tabs.query({})) chrome.tabs.sendMessage(aba.id, { tipo: 'CONTAGEM', reler, ...n }).catch(() => {});
}

const texto = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const idSei = (v) => (/^\d{1,20}$/.test(v) ? String(v) : '');

// Zero setup: the first SEI address seen becomes the trusted one. Any other needs the user's OK in the panel.
async function origemConfiavel(sender) {
  const { protocol, host } = new URL(sender.url || 'about:blank');
  if (protocol !== 'https:' || !sender.tab) return false;
  const sei = await lerItem('sei');
  if (!sei) await gravarItem('sei', { host });
  else if (sei.host !== host) {
    await chrome.storage.session.set({ hostNovo: host });
    return false;
  }
  return true;
}

async function marcarAberto(id) {
  await navigator.locks.request('acdc-vistos', async () => {
    const vistos = await lerVistos();
    vistos.ids[id] = { em: Date.now() };
    await gravarItem('vistos', vistos);
    const processos = await sessao('processos');
    if (processos) await chrome.storage.session.set({ processos: processos.map((p) => (p.id === id ? { ...p, vermelho: false } : p)) });
  });
}

// What the page should do now to finish a navigation the user asked for in the panel.
async function proximaAcao(idProc, tabId) {
  const a = await sessao('acaoPendente');
  if (!a) return null;
  if (Date.now() - a.em > PRAZO_ACAO) {
    await chrome.storage.session.remove('acaoPendente');
    return null;
  }
  if (a.tabId && a.tabId !== tabId) return null;
  if (!a.pesquisado) {
    if (['processo', 'documento'].includes(a.destino)) await chrome.storage.session.remove('acaoPendente');
    else await chrome.storage.session.set({ acaoPendente: { ...a, pesquisado: true, tabId } });
    return { destino: 'pesquisar', numero: a.numero };
  }
  if (!idProc) return null;
  await chrome.storage.session.remove('acaoPendente');
  return a;
}

const daPagina = {
  async SEI_LOGIN() {
    return { ok: true, ...(await contagem()) };
  },

  async SEI_PAGINA(msg, sender) {
    const idProc = idSei(msg.idProc);
    await chrome.storage.session.set({
      abaSei: sender.tab.id,
      sessaoSei: { usuario: texto(msg.sessao?.usuario, 200), unidade: texto(msg.sessao?.unidade, 200) },
    });
    if (idProc) {
      await marcarAberto(idProc);
      recalcular();
    }
    // The login screen has no quick search, so the pending action waits for the next page.
    const acao = msg.temPesquisa || idProc ? await proximaAcao(idProc, sender.tab.id) : null;
    return { ok: true, ...(await contagem()), acao };
  },

  // RF04.1 / RF02.3 — passive reading of "Controle de Processos".
  async LISTA_PROCESSOS(msg) {
    const { contratos } = await carregar();
    const lidos = (Array.isArray(msg.itens) ? msg.itens : []).slice(0, 1000)
      .map((x) => ({ ...(parseTooltip(texto(x?.dica, 4000)) || { tipo: '', especificacao: '' }), id: idSei(x?.id), numero: texto(x?.numero, 60), vermelho: x?.vermelho === true }))
      .filter((p) => p.id && p.numero).map(descrever);
    const vistos = await navigator.locks.request('acdc-vistos', async () => {
      const v = registrarLista(lidos, await lerVistos());
      await gravarItem('vistos', v);
      await chrome.storage.session.set({ processos: juntarListas(await sessao('processos'), lidos) });
      return v;
    });
    const porSei = new Map(contratos.map((c) => [onlyDigits(c.sei), c]));
    return {
      ok: true,
      marcas: lidos.map((p) => {
        const c = porSei.get(onlyDigits(p.numero));
        const a = c && calcAlerta(c);
        return { id: p.id, novo: p.relacionado && ehNovo(p, vistos), semaforo: a?.semaforo, dica: a && [c.numero_contrato, a.codigo].filter(Boolean).join(' · ') };
      }),
    };
  },

  // RF04.5 — documents of an open process, compared with the monitored contract.
  async ARVORE(msg) {
    const numero = onlyDigits(texto(msg.numero, 60));
    if (!numero) return { ok: true };
    const docs = (Array.isArray(msg.docs) ? msg.docs : []).slice(0, 5000)
      .map((d) => ({ id: idSei(d?.id), nome: texto(d?.nome, 300) })).filter((d) => d.id && d.nome);
    await atualizar((db) => {
      const c = db.contratos.find((x) => onlyDigits(x.sei) === numero);
      return c ? registrarArvore(c, docs) : false;
    });
    recalcular();
    return { ok: true };
  },
};

// Requests from the panel.
const doPainel = {
  // RF03 — goes to a SEI screen through SEI's own quick search (saved SEI links expire with the session).
  async NAVEGAR(msg) {
    const sei = await lerItem('sei');
    if (!sei) return { ok: false, erro: 'Abra o SEI uma vez e faça login para a extensão reconhecer o endereço.' };
    const ultima = await sessao('ultimaNavegacao') || 0;
    if (Date.now() - ultima < 2500) return { ok: false, erro: 'Aguarde 3 segundos entre uma navegação e outra.' };
    await chrome.storage.session.set({ ultimaNavegacao: Date.now() });

    const acao = {
      destino: msg.destino, numero: msg.numero, em: Date.now(), pesquisado: false,
      termos: CFG.termos.documento_contrato, ignorar: CFG.termos.ignorar,
    };
    const aba = await sessao('abaSei');
    if (aba) {
      try {
        await chrome.storage.session.set({ acaoPendente: { ...acao, pesquisado: true, tabId: aba } });
        const r = await chrome.tabs.sendMessage(aba, { tipo: 'NAVEGAR', acao });
        if (r?.concluido) await chrome.storage.session.remove('acaoPendente');
        if (r?.ok) {
          await chrome.tabs.update(aba, { active: true });
          return r;
        }
        if (r?.erro) {
          await chrome.storage.session.remove('acaoPendente');
          return r;
        }
      } catch { /* the tab was closed or left SEI: open a new one */ }
    }
    await chrome.storage.session.set({ acaoPendente: acao });
    await chrome.tabs.create({ url: `https://${sei.host}/sei/` });
    return { ok: true, aviso: 'Abrindo o SEI. Se pedir login, entre e a navegação continua sozinha.' };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || typeof msg?.tipo !== 'string') return false;
  const daExtensao = sender.url?.startsWith(chrome.runtime.getURL(''));
  // sidePanel.open must run inside the click that sent the message, before any await.
  if (sender.tab && ['ABRIR_PAINEL', 'PEDIR_EXTRACAO'].includes(msg.tipo)) {
    const abrir = chrome.sidePanel.open({ tabId: sender.tab.id });
    (async () => {
      await abrir;
      if (msg.tipo === 'PEDIR_EXTRACAO' && await origemConfiavel(sender)) {
        await chrome.storage.session.set({ pedidoExtracao: { tabId: sender.tab.id, em: Date.now() } });
      }
      return { ok: true };
    })().then(sendResponse, (e) => sendResponse({ ok: false, erro: e.message }));
    return true;
  }
  const mapa = daExtensao ? doPainel : daPagina;
  if (!Object.hasOwn(mapa, msg.tipo)) return false;
  (async () => {
    if (!daExtensao && !(await origemConfiavel(sender))) return { ok: false };
    return mapa[msg.tipo](msg, sender);
  })().then(sendResponse, (e) => sendResponse({ ok: false, erro: e.message }));
  return true;
});
