// Service worker: badge counter, alerts, passive open-process metadata, and safe navigation.
// Never auto-extracts or auto-saves document contents into the inventory.

import { carregar, atualizar, gravarItem, lerItem, onMudanca } from '../lib/storage.js';
import { listarPendencias, atualizarStatusAutomatico, calcAlerta } from '../lib/rulesEngine.js';
import { CFG, hostSeiValido } from '../lib/config.js';
import { onlyDigits } from '../lib/cnpj.js';
import { parseTooltip } from '../lib/extractors.js';
import { descrever, ehNovo, juntarListas, podarVistos, registrarLista, vistosVazio } from '../lib/novos.js';

const PRAZO_ACAO = 5 * 60_000;
const DESTINOS_PERMITIDOS = new Set(['processo', 'documento', 'andamentos', 'dados', 'contrato']);
const RE_CONTROLE = /[\x00-\x1f\x7f]/;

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

async function registrarAbaSei(tabId) {
  if (tabId == null) return;
  const atuais = Array.isArray(await sessao('abasSei')) ? await sessao('abasSei') : [];
  const proximas = [...new Set([...atuais, tabId])].slice(-50);
  if (proximas.length !== atuais.length) await chrome.storage.session.set({ abasSei: proximas });
}

chrome.tabs.onRemoved?.addListener?.((tabId) => {
  sessao('abasSei').then((atuais) => {
    if (!Array.isArray(atuais) || !atuais.includes(tabId)) return;
    chrome.storage.session.set({ abasSei: atuais.filter((id) => id !== tabId) });
  }).catch(() => {});
});

async function recalcular(reler = false) {
  if (atualizarStatusAutomatico(await carregar())) await atualizar((db) => atualizarStatusAutomatico(db));
  const n = await contagem();
  const total = n.pendencias + n.novos;
  await chrome.action.setBadgeBackgroundColor({ color: '#c62828' });
  await chrome.action.setBadgeText({ text: total ? String(total) : '' });
  const abas = Array.isArray(await sessao('abasSei')) ? await sessao('abasSei') : [];
  const mortas = new Set();
  for (const tabId of abas) {
    try {
      await chrome.tabs.sendMessage(tabId, { tipo: 'CONTAGEM', reler, ...n });
    } catch {
      mortas.add(tabId);
    }
  }
  if (mortas.size) await chrome.storage.session.set({ abasSei: abas.filter((id) => !mortas.has(id)) });
}

const texto = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const idSei = (v) => (/^\d{1,20}$/.test(v) ? String(v) : '');

function urlSeiValida(sender) {
  if (!sender?.tab || sender.tab.id == null) return null;
  if (sender.frameId != null && sender.frameId !== 0) return null;
  if (typeof sender.url !== 'string' || !URL.canParse(sender.url)) return null;
  const u = new URL(sender.url);
  if (u.protocol !== 'https:' || !hostSeiValido(u.host)) return null;
  if (!u.pathname.startsWith('/sei/') && !u.pathname.startsWith('/sip/login.php')) return null;
  return { url: u, host: u.host };
}

async function origemConfiavel(sender, { permitirVincular = false, registrarHostNovo = false } = {}) {
  const info = urlSeiValida(sender);
  if (!info) return false;
  return navigator.locks.request('acdc-sei-host', async () => {
    const sei = await lerItem('sei');
    if (!sei) {
      if (!permitirVincular) return false;
      await gravarItem('sei', { host: info.host });
      return true;
    }
    if (sei.host !== info.host) {
      if (registrarHostNovo) await chrome.storage.session.set({ hostNovo: info.host });
      return false;
    }
    return true;
  });
}

async function marcarAberto(id) {
  await navigator.locks.request('acdc-vistos', async () => {
    const vistos = podarVistos(await lerVistos());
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
  async SEI_LOGIN(_msg, sender) {
    const info = urlSeiValida(sender);
    if (!info || !info.url.pathname.startsWith('/sip/login.php')) return { ok: false };
    const sei = await lerItem('sei');
    if (!sei) return { ok: true, pendencias: 0, novos: 0 };
    if (sei.host !== info.host) return { ok: false };
    await registrarAbaSei(sender.tab.id);
    return { ok: true, ...(await contagem()) };
  },

  async SEI_PAGINA(msg, sender) {
    const idProc = idSei(msg.idProc);
    await registrarAbaSei(sender.tab.id);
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
      .map((x) => {
        const tip = parseTooltip(texto(x?.dica, 4000)) || { tipo: '', especificacao: '' };
        return {
          tipo: texto(tip.tipo, 200),
          especificacao: texto(tip.especificacao, 500),
          id: idSei(x?.id),
          numero: texto(x?.numero, 60),
          vermelho: x?.vermelho === true,
        };
      })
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
    if (!sei || !hostSeiValido(sei.host)) return { ok: false, erro: 'Abra o SEI uma vez e faça login para a extensão reconhecer o endereço.' };
    if (!DESTINOS_PERMITIDOS.has(msg?.destino)) return { ok: false, erro: 'Destino de navegação inválido.' };
    const numero = texto(msg?.numero, 60).trim();
    if (!numero || RE_CONTROLE.test(numero)) return { ok: false, erro: 'Número de processo ou documento inválido.' };
    const ultima = await sessao('ultimaNavegacao') || 0;
    if (Date.now() - ultima < 2500) return { ok: false, erro: 'Aguarde 3 segundos entre uma navegação e outra.' };
    await chrome.storage.session.set({ ultimaNavegacao: Date.now() });

    const acao = {
      destino: msg.destino, numero, em: Date.now(), pesquisado: false,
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
    if (!urlSeiValida(sender)) return false;
    const abrir = chrome.sidePanel.open({ tabId: sender.tab.id });
    (async () => {
      await abrir;
      if (msg.tipo === 'PEDIR_EXTRACAO' && await origemConfiavel(sender, { permitirVincular: false, registrarHostNovo: false })) {
        const modo = msg.modo === 'tela' ? 'tela' : 'processo';
        await chrome.storage.session.set({ pedidoExtracao: { tabId: sender.tab.id, modo, em: Date.now() } });
      }
      return { ok: true };
    })().then(sendResponse, () => sendResponse({ ok: false, erro: 'Falha interna ao processar a solicitação.' }));
    return true;
  }
  const mapa = daExtensao ? doPainel : daPagina;
  if (!Object.hasOwn(mapa, msg.tipo)) return false;
  (async () => {
    if (!daExtensao && msg.tipo !== 'SEI_LOGIN') {
      const ok = await origemConfiavel(sender, {
        permitirVincular: msg.tipo === 'SEI_PAGINA',
        registrarHostNovo: msg.tipo === 'SEI_PAGINA',
      });
      if (!ok) return { ok: false };
    }
    return mapa[msg.tipo](msg, sender);
  })().then(sendResponse, () => sendResponse({ ok: false, erro: 'Falha interna ao processar a solicitação.' }));
  return true;
});
