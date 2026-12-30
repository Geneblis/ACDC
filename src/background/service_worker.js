// Service worker: badge counter, alerts, passive open-process metadata, and safe navigation.
// Never auto-extracts or auto-saves document contents into the inventory.

import { carregar, atualizar, gravarItem, lerItem, onMudanca } from '../lib/storage.js';
import { listarPendencias, atualizarStatusAutomatico, calcAlerta } from '../lib/rulesEngine.js';
import { CFG } from '../lib/config.js';
import { onlyDigits } from '../lib/cnpj.js';
import { parseTooltip } from '../lib/extractors.js';
import { descrever, ehNovo, juntarListas, registrarLista, vistosVazio } from '../lib/novos.js';

const PRAZO_ACAO = 5 * 60_000;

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

async function recalcular(reler = false) {
  if (atualizarStatusAutomatico(await carregar())) await atualizar((db) => atualizarStatusAutomatico(db));
  const n = await contagem();
  const total = n.pendencias + n.novos;
  await chrome.action.setBadgeBackgroundColor({ color: '#c62828' });
  await chrome.action.setBadgeText({ text: total ? String(total) : '' });
  for (const aba of await chrome.tabs.query({})) chrome.tabs.sendMessage(aba.id, { tipo: 'CONTAGEM', reler, ...n }).catch(() => {});
}

const texto = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const idSei = (v) => (/^\d{1,20}$/.test(v) ? String(v) : '');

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
    if (!idProc) await chrome.storage.session.remove('processoAberto');
    if (idProc) {
      await marcarAberto(idProc);
      recalcular();
    }
    const acao = msg.temPesquisa || idProc ? await proximaAcao(idProc, sender.tab.id) : null;
    return { ok: true, ...(await contagem()), acao };
  },

  // Passive metadata only: unlocks the analysis buttons in the sidepanel without reading/saving content.
  async PROCESSO_ABERTO(msg, sender) {
    const numero = texto(msg.numero, 60);
    if (!numero) return { ok: true };
    await chrome.storage.session.set({
      processoAberto: {
        tabId: sender.tab.id,
        idProc: idSei(msg.idProc),
        numero,
        totalDocs: Math.max(0, Number(msg.totalDocs) || 0),
        totalPastasFechadas: Math.max(0, Number(msg.totalPastasFechadas) || 0),
        em: Date.now(),
      },
    });
    return { ok: true };
  },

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
};

const doPainel = {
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
  if (sender.tab && ['ABRIR_PAINEL', 'PEDIR_EXTRACAO'].includes(msg.tipo)) {
    const abrir = chrome.sidePanel.open({ tabId: sender.tab.id });
    (async () => {
      await abrir;
      if (msg.tipo === 'PEDIR_EXTRACAO' && await origemConfiavel(sender)) {
        const modo = msg.modo === 'tela' ? 'tela' : 'processo';
        await chrome.storage.session.set({ pedidoExtracao: { tabId: sender.tab.id, modo, em: Date.now() } });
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
