// Service worker: side panel control, badge counter, messaging hub.

import { carregar } from '../lib/storage.js';
import { listarPendencias } from '../lib/rulesEngine.js';

const SEI_RE = /^https?:\/\/sei\.pe\.gov\.br\//;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  chrome.alarms.create('recalcular', { periodInMinutes: 60 });
  recalcularBadge();
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'recalcular') recalcularBadge();
});

chrome.storage.onChanged.addListener((_, area) => {
  if (area === 'local') recalcularBadge();
});

// RF01 — side panel only on SEI-PE tabs.
chrome.tabs.onUpdated.addListener((tabId, _info, tab) => {
  if (!tab.url) return;
  chrome.sidePanel.setOptions({ tabId, path: 'src/sidepanel/sidepanel.html', enabled: SEI_RE.test(tab.url) });
});

async function recalcularBadge() {
  const db = await carregar();
  const n = listarPendencias(db).length;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#c62828' });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case 'ABRIR_PAINEL':
        await chrome.sidePanel.open({ tabId: sender.tab.id });
        return { ok: true };
      case 'GET_PENDENCIAS':
        return { ok: true, itens: listarPendencias(await carregar()) };
      case 'SESSAO_SEI':
        await chrome.storage.session.set({ sessaoSei: msg.sessao });
        return { ok: true };
      case 'EXTRACAO_SEI': {
        const abrirPainel = chrome.sidePanel.open({ tabId: sender.tab.id });
        await chrome.storage.session.set({ extracaoSei: msg.extracao });
        await abrirPainel;
        return { ok: true };
      }
      // TODO: 'NAVEGAR' (RF03 deep links via pesquisa rápida).
      default:
        return { ok: false, erro: `Mensagem desconhecida: ${msg.type}` };
    }
  })().then(sendResponse, (e) => sendResponse({ ok: false, erro: String(e) }));
  return true;
});
