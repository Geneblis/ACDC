// Content script for SEI pages (classic script, no imports, no access to stored data).
// Strictly non-intrusive & read-only:
// - Never opens unread (red) processes by itself.
// - Never reads document contents or saves data automatically when entering a process.
// - Walks documents only on explicit user action, strictly locked to idProcEsperado.

(() => {
  if (window.top !== window) return;

  const $ = (sel, doc = document) => doc.querySelector(sel);
  const temPesquisa = !!$('#txtPesquisaRapida');
  // SEI's login lives in /sip/. There the script only shows the button: it never reads that page.
  const noLogin = location.pathname.startsWith('/sip/');
  if (noLogin && new URL(location.href).searchParams.get('sigla_sistema') !== 'SEI') return;
  if (!noLogin && !temPesquisa && !$('#lnkInfraUnidade, #selInfraUnidades, #divInfraBarraSistema, #ifrArvore')) return;

  const url = new URL(location.href);
  const acao = url.searchParams.get('acao') || '';
  const noProcesso = acao === 'procedimento_trabalhar' || !!$('#ifrArvore');
  const idProc = noProcesso ? url.searchParams.get('id_procedimento') || '' : '';
  const digitos = (s) => String(s || '').replace(/\D/g, '');
  const RE_PROCESSO = /\d[\d.-]{4,30}\/\d{4}(?:-\d{1,2})?/;
  const RE_PROCESSO_TEXTO = /\b\d{4,12}\.\d{5,8}\/\d{4}-\d{2}\b/;
  const MAX_TEXTO = 400_000;
  const MAX_PDF = 25 * 1024 * 1024;
  const MAX_PASTAS = 60;
  let confiavel = false;

  const enviar = (tipo, dados = {}) => chrome.runtime.sendMessage({ tipo, ...dados }).catch(() => null);

  const extrairNumeroSei = (nome) => {
    const s = String(nome || '').trim();
    const paren = /\((\d{4,12})\)\s*$/.exec(s);
    if (paren) return paren[1];
    const fim = /\b(\d{6,12})\s*$/.exec(s);
    return fim ? fim[1] : '';
  };

  // Same-origin frames, at any depth (SEI 3 and 4 nest them differently).
  function quadros(doc = document, nivel = 0) {
    if (nivel > 5) return [];
    return [...doc.querySelectorAll('iframe, frame')].flatMap((f) => {
      let d = null;
      try { d = f.contentDocument; } catch { /* another origin */ }
      return [{ elemento: f, doc: d }, ...(d ? quadros(d, nivel + 1) : [])];
    });
  }
  const documentos = () => [document, ...quadros().map((q) => q.doc).filter(Boolean)];
  const arvore = () => quadros().find((q) => q.elemento.id === 'ifrArvore')?.doc || null;

  function lerSessao() {
    const u = $('#lnkUsuarioSistema');
    const un = $('#lnkInfraUnidade');
    return {
      usuario: u?.getAttribute('title')?.trim() || u?.textContent.trim() || '',
      unidade: un?.textContent.trim() || un?.getAttribute('title')?.trim() || $('#selInfraUnidades option:checked')?.textContent.trim() || '',
    };
  }

  function listarPastasFechadas() {
    const doc = arvore();
    if (!doc?.body) return [];
    const alvos = [...doc.querySelectorAll('a[id^="anchorPASTA"], a[onclick*="abrirPasta"], img[src*="mais"], img[id^="joinPASTA"], a[title*="Abrir Pasta"]')];
    const vistos = new Set();
    return alvos.filter((el) => {
      const id = el.id || el.getAttribute('onclick') || el.outerHTML?.slice(0, 80);
      if (vistos.has(id)) return false;
      vistos.add(id);
      const title = `${el.title || ''} ${el.alt || ''} ${el.getAttribute('onclick') || ''}`;
      if (/fechar|menos/i.test(title) || /menos/i.test(el.getAttribute('src') || '')) return false;
      return true;
    });
  }

  function lerArvore() {
    const doc = arvore();
    if (!doc?.body) return null;
    const nos = [...doc.querySelectorAll('a[id^="anchor"]')]
      .filter((a) => /^anchor\d+$/.test(a.id))
      .map((a) => {
        const nome = a.textContent.trim() || a.title;
        return { id: a.id.slice(6), nome, numero_sei: extrairNumeroSei(nome), elemento: a };
      })
      .filter((n) => n.nome);
    if (!nos.length) return null;
    const raiz = nos.find((n) => n.id === idProc) || nos.find((n) => RE_PROCESSO.test(n.nome)) || nos[0];
    return {
      numero: RE_PROCESSO.exec(raiz?.nome || '')?.[0] || raiz?.nome?.trim().slice(0, 60) || '',
      raiz,
      docs: nos.filter((n) => n !== raiz),
      pastasFechadas: listarPastasFechadas().length,
    };
  }

  function docAtivoNaArvore() {
    const doc = arvore();
    if (!doc) return { id: '', numero_sei: '', nome: 'Tela atual' };
    const ativo = doc.querySelector('a.infraArvoreNoSelecionado, span.infraArvoreNoSelecionado a, a[id^="anchor"].infraArvoreNoSelecionado');
    if (ativo) {
      const nome = ativo.textContent.trim() || ativo.title || '';
      return { id: /^anchor(\d+)$/.exec(ativo.id || '')?.[1] || '', numero_sei: extrairNumeroSei(nome), nome };
    }
    return { id: '', numero_sei: '', nome: 'Tela atual' };
  }

  const esperar = (ms) => new Promise((r) => { setTimeout(r, ms); });
  async function aguardar(fn, tentativas = 20) {
    for (let i = 0; i < tentativas; i++) {
      const r = fn();
      if (r) return r;
      await esperar(400);
    }
    return null;
  }

  function esperarLoadIframe(timeoutMs = 5000) {
    const ifr = $('#ifrVisualizacao');
    if (!ifr) return esperar(600);
    return new Promise((ok) => {
      let feito = false;
      const finalizar = () => {
        if (feito) return;
        feito = true;
        clearTimeout(t);
        ifr.removeEventListener?.('load', finalizar);
        setTimeout(ok, 350);
      };
      const t = setTimeout(finalizar, timeoutMs);
      ifr.addEventListener?.('load', finalizar);
    });
  }

  function clicarSeguro(el) {
    if (!el?.click) return;
    const link = el.closest?.('a[href]') || (el.tagName === 'A' ? el : null);
    const href = link?.getAttribute?.('href') || '';
    const impedir = /^\s*javascript:/i.test(href) ? (ev) => { ev.preventDefault(); } : null;
    if (impedir) link.addEventListener?.('click', impedir);
    try {
      el.click();
    } finally {
      if (impedir) link.removeEventListener?.('click', impedir);
    }
  }

  async function expandirPastasFechadas() {
    let abertas = 0;
    const clicadas = new Set();
    for (let rodada = 0; rodada < 5 && abertas < MAX_PASTAS; rodada++) {
      const pastas = listarPastasFechadas();
      const novas = pastas.filter((el) => {
        const chave = el.id || el.getAttribute('onclick') || '';
        return chave && !clicadas.has(chave);
      });
      if (!novas.length) break;
      for (const el of novas) {
        if (abertas >= MAX_PASTAS) break;
        const chave = el.id || el.getAttribute('onclick') || '';
        clicadas.add(chave);
        try { clicarSeguro(el); abertas++; } catch { /* ignore */ }
        await esperar(250);
      }
      await esperar(700);
    }
    return abertas;
  }

  // ---- Buttons and marks on the page -------------------------------------------------------------

  function criarBotao(classe, texto, dica, aoClicar) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = classe;
    b.textContent = texto;
    b.title = dica;
    b.addEventListener('click', aoClicar);
    document.body.append(b);
    return b;
  }

  let botaoAlerta = null;
  function mostrarContagem({ pendencias = 0, novos = 0 }) {
    botaoAlerta ||= criarBotao('acdc-alerta-global', '', 'Abrir o painel do AC/DC', () => enviar('ABRIR_PAINEL'));
    const partes = [];
    if (pendencias) partes.push(`⚠ ${pendencias} Fora do Prazo / Críticos`);
    if (novos) partes.push(`${novos} ${novos === 1 ? 'novo' : 'novos'}`);
    botaoAlerta.textContent = partes.join(' · ') || '✓ AC/DC: nenhuma pendência';
    botaoAlerta.classList.toggle('acdc-ok', !partes.length);
    botaoAlerta.classList.toggle('acdc-pulsar', pendencias > 0);
  }

  let marcando = false;
  async function lerControleProcessos() {
    if (marcando) return;
    marcando = true;
    try {
      const links = new Map();
      for (const a of document.querySelectorAll('a[href*="acao=procedimento_trabalhar"]')) {
        let id = null;
        try { id = new URL(a.href, location.href).searchParams.get('id_procedimento'); } catch { continue; }
        const numero = a.textContent.trim();
        if (id && numero && numero.length <= 60 && /\d/.test(numero)) links.set(id, a);
      }
      const r = await enviar('LISTA_PROCESSOS', {
        itens: [...links].map(([id, a]) => ({
          id, numero: a.textContent.trim(), dica: a.getAttribute('onmouseover') || '', vermelho: /NaoVisualizado/i.test(a.className),
        })),
      });
      for (const m of r?.marcas || []) {
        const a = links.get(m.id);
        const tr = a?.closest('tr');
        if (!tr) continue;
        tr.classList.remove('acdc-sem-verde', 'acdc-sem-amarelo', 'acdc-sem-vermelho', 'acdc-sem-roxo');
        if (m.semaforo) tr.classList.add(`acdc-sem-${m.semaforo}`);
        const rotulo = [m.novo && 'NOVO', m.dica].filter(Boolean).join(' · ');
        let selo = tr.querySelector('.acdc-selo');
        if (!rotulo) { selo?.remove(); continue; }
        if (!selo) {
          selo = document.createElement('span');
          a.after(selo);
        }
        selo.className = `acdc-selo${m.novo ? ' acdc-novo' : ''}`;
        selo.textContent = rotulo;
      }
    } finally {
      marcando = false;
    }
  }

  // Passive notification only: never reads document contents or saves anything.
  async function informarProcessoAberto() {
    const a = await aguardar(lerArvore);
    if (!a) return;
    enviar('PROCESSO_ABERTO', {
      idProc,
      numero: a.numero,
      totalDocs: a.docs.length,
      totalPastasFechadas: a.pastasFechadas,
    });
  }

  // ---- Reading the current screen -----------------------------------------------------------------

  const RE_CAMPO_SENSIVEL = /senha|password|token|cpf|chave|cvv|cart[aã]o/i;

  function lerFormularios(doc) {
    const linhas = [];
    for (const el of doc.querySelectorAll('input[type="text"], textarea, select')) {
      if (/pesquisa|infra/i.test(el.id)) continue;
      if (RE_CAMPO_SENSIVEL.test(`${el.id || ''} ${el.name || ''} ${el.getAttribute('autocomplete') || ''}`)) continue;
      const rotulo = (doc.querySelector(`label[for="${CSS.escape(el.id)}"]`) || doc.getElementById(`lbl${el.id.slice(3)}`))
        ?.textContent.trim().replace(/:$/, '');
      if (rotulo && RE_CAMPO_SENSIVEL.test(rotulo)) continue;
      const valor = el.tagName === 'SELECT'
        ? [...(el.multiple || el.size > 1 ? el.options : el.selectedOptions)].map((o) => o.textContent.trim()).filter(Boolean).join('; ')
        : el.value.trim();
      if (rotulo && valor) linhas.push(`${rotulo}: ${valor}`);
    }
    return linhas;
  }

  function enderecoDoPdf() {
    for (const { elemento, doc } of quadros().reverse()) {
      const embed = doc?.querySelector('embed[type="application/pdf"], object[type="application/pdf"], iframe[src*="documento_download_anexo"], iframe[src*=".pdf"]');
      const candidato = embed?.src || embed?.data
        || ((doc?.contentType === 'application/pdf' || /acao=documento_download_anexo|acao=documento_visualizar_anexo|\.pdf(?:$|\?)/i.test(elemento.src)) && elemento.src);
      if (candidato && candidato !== 'about:blank') {
        try { return new URL(candidato, location.href); } catch { continue; }
      }
    }
    return null;
  }

  async function lerBytesComLimite(resp) {
    if (!resp.body?.getReader) {
      const blob = await resp.blob();
      if (blob.size > MAX_PDF) return null;
      return new Uint8Array(await blob.arrayBuffer());
    }
    const reader = resp.body.getReader();
    const partes = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_PDF) {
          await reader.cancel();
          return null;
        }
        partes.push(value);
      }
    } finally {
      reader.releaseLock?.();
    }
    const bytes = new Uint8Array(total);
    let pos = 0;
    for (const p of partes) { bytes.set(p, pos); pos += p.byteLength; }
    return bytes;
  }

  async function lerPdf() {
    const endereco = enderecoDoPdf();
    if (!endereco || endereco.protocol !== 'https:' || endereco.origin !== location.origin) return {};
    const resp = await fetch(endereco, { credentials: 'same-origin', redirect: 'follow' });
    if (resp.url) {
      const finalUrl = new URL(resp.url);
      if (finalUrl.protocol !== 'https:' || finalUrl.origin !== location.origin) {
        await resp.body?.cancel?.();
        return { erroPdf: 'PDF redirecionado para outro domínio; leitura bloqueada por segurança.' };
      }
    }
    if (!resp.ok) return { erroPdf: `O SEI respondeu HTTP ${resp.status} ao ler o PDF.` };
    const cl = Number(resp.headers?.get?.('content-length'));
    if (Number.isFinite(cl) && cl > MAX_PDF) {
      await resp.body?.cancel?.();
      return { erroPdf: 'PDF acima de 25 MB (limite de segurança local).' };
    }
    const bytes = await lerBytesComLimite(resp);
    if (!bytes) return { erroPdf: 'PDF acima de 25 MB (limite de segurança local).' };
    if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) return {};
    const dataUrl = await new Promise((ok, falha) => {
      const l = new FileReader();
      l.onload = () => ok(l.result);
      l.onerror = () => falha(l.error);
      l.readAsDataURL(new Blob([bytes], { type: 'application/pdf' }));
    });
    return { pdf: dataUrl.slice(dataUrl.indexOf(',') + 1) };
  }

  async function lerTela() {
    const tree = arvore();
    const docs = documentos().filter((d) => d !== tree && d.body);
    const uteis = noProcesso && docs.length > 1 ? docs.slice(1) : docs;
    const texto = uteis.flatMap((d) => [...lerFormularios(d), d.body.innerText]).join('\n').slice(0, MAX_TEXTO);
    const numero = lerArvore()?.numero || RE_PROCESSO.exec(document.title || '')?.[0] || RE_PROCESSO_TEXTO.exec(texto)?.[0] || '';
    let pdf = {};
    try { pdf = await lerPdf(); } catch { pdf = { erroPdf: 'Não foi possível ler o PDF aberto.' }; }
    return { ok: true, idProc, texto, numero, doc: docAtivoNaArvore(), ...pdf };
  }

  // ---- Strict single-process step handlers -------------------------------------------------------

  const LINKS = {
    andamentos: ['#divConsultarAndamento a', 'a[href*="consultar_historico"]'],
    dados: ['a[href*="acao=procedimento_alterar&"]', 'a[href*="acao=procedimento_consultar&"]'],
  };
  const acharLink = (destino) => documentos().flatMap((d) => (LINKS[destino] || []).map((s) => d.querySelector(s))).find(Boolean);

  function checarMesmoProcesso(idProcEsperado) {
    if (!noProcesso) return 'Abra um processo no SEI.';
    if (idProcEsperado && idProc && idProc !== idProcEsperado) return 'Você saiu do processo em análise. Operação interrompida.';
    return null;
  }

  async function listarArvoreMsg(msg) {
    const erro = checarMesmoProcesso(msg.idProcEsperado);
    if (erro) return { ok: false, erro };
    let pastasAbertas = 0;
    if (msg.expandirPastas) pastasAbertas = await expandirPastasFechadas();
    const a = await aguardar(lerArvore);
    if (!a) return { ok: false, erro: 'Não encontrei a árvore do processo.' };
    return {
      ok: true,
      idProc,
      numero: a.numero,
      pastasAbertas,
      pastasFechadasRestantes: a.pastasFechadas,
      docs: a.docs.map(({ id, nome, numero_sei }) => ({ id, nome, numero_sei })),
    };
  }

  async function lerPassoProcesso(msg) {
    const erro = checarMesmoProcesso(msg.idProcEsperado);
    if (erro) return { ok: false, erro };
    const passo = msg.passo || {};
    const a = await aguardar(lerArvore);
    if (!a) return { ok: false, erro: 'Árvore do processo indisponível.' };

    if (passo.tipo === 'dados') {
      if (!acharLink('dados')) clicarSeguro(a.raiz?.elemento);
      const link = await aguardar(() => acharLink('dados'), 8);
      if (!link) return { ok: true, pulado: true, motivo: 'Botão de dados não disponível.' };
      const pLoad = esperarLoadIframe();
      clicarSeguro(link);
      await pLoad;
    } else if (passo.tipo === 'andamentos') {
      const link = await aguardar(() => acharLink('andamentos'), 8);
      if (!link) return { ok: true, pulado: true, motivo: 'Botão de andamentos não disponível.' };
      const pLoad = esperarLoadIframe();
      clicarSeguro(link);
      await pLoad;
    } else if (passo.tipo === 'doc') {
      const alvo = a.docs.find((d) => d.id === String(passo.id));
      if (!alvo?.elemento) return { ok: true, pulado: true, motivo: 'Documento não encontrado na árvore.' };
      const pLoad = esperarLoadIframe();
      clicarSeguro(alvo.elemento);
      await pLoad;
    } else {
      return { ok: false, erro: 'Passo inválido.' };
    }

    const erroApos = checarMesmoProcesso(msg.idProcEsperado);
    if (erroApos) return { ok: false, erro: erroApos };
    const tela = await lerTela();
    return {
      ...tela,
      doc: passo.tipo === 'doc'
        ? { id: String(passo.id), numero_sei: passo.numero_sei || '', nome: passo.nome || '' }
        : { id: passo.tipo, numero_sei: '', nome: passo.tipo === 'dados' ? 'Dados do Processo' : 'Consultar Andamento' },
    };
  }

  // ---- Assisted navigation ------------------------------------------------------------------------

  function pesquisar(numero) {
    const campo = $('#txtPesquisaRapida');
    if (!campo?.form) return { ok: false, erro: 'Não encontrei a pesquisa rápida nesta tela do SEI.' };
    campo.value = numero;
    setTimeout(() => campo.form.requestSubmit(), 50);
    return { ok: true };
  }

  const semAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function ultimoContrato(a) {
    const contem = (nome, termos = []) => termos.some((t) => semAcento(nome).includes(semAcento(t)));
    return lerArvore()?.docs.filter((d) => contem(d.nome, a.termos) && !contem(d.nome, a.ignorar)).at(-1)?.elemento;
  }

  async function executarNoProcesso(a) {
    if (a.destino === 'dados' && !acharLink('dados')) clicarSeguro((await aguardar(() => lerArvore()?.raiz))?.elemento);
    const alvo = await aguardar(() => (a.destino === 'contrato' ? ultimoContrato(a) : acharLink(a.destino)));
    if (alvo) {
      clicarSeguro(alvo);
      return { ok: true, concluido: true };
    }
    return {
      ok: false,
      erro: a.destino === 'contrato'
        ? 'Não encontrei contrato ou aditivo na árvore. Abra as pastas do processo e tente de novo.'
        : 'O SEI não mostrou esse botão para o seu usuário neste processo.',
    };
  }

  function avisar(texto) {
    const p = criarBotao('acdc-aviso', texto, 'Fechar aviso', () => p.remove());
    p.setAttribute('role', 'alert');
    setTimeout(() => p.remove(), 8000);
  }

  async function navegar(a) {
    if (a.destino === 'pesquisar' || a.destino === 'processo' || a.destino === 'documento') {
      return { ...pesquisar(a.numero), concluido: true };
    }
    const atual = lerArvore()?.numero || '';
    const mesmo = atual && a.numero && (atual.trim().toLowerCase() === String(a.numero).trim().toLowerCase()
      || (digitos(atual) && digitos(atual) === digitos(a.numero)));
    if (noProcesso && mesmo) return executarNoProcesso(a);
    return pesquisar(a.numero);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
    if (!chrome.runtime.id || _sender?.id !== chrome.runtime.id) return false;
    if (msg?.tipo === 'DESVINCULAR') {
      confiavel = false;
      for (const el of document.querySelectorAll('.acdc-alerta-global, .acdc-extrair, .acdc-extrair-tela')) el.remove?.();
      botaoAlerta = null;
      return false;
    }
    if (!confiavel) return false;
    if (msg.tipo === 'CONTAGEM') {
      mostrarContagem(msg);
      if (msg.reler && acao === 'procedimento_controlar') lerControleProcessos();
      return false;
    }
    if (noLogin) return false;
    const tarefa = msg.tipo === 'LER_TELA'
      ? lerTela()
      : msg.tipo === 'LISTAR_ARVORE'
        ? listarArvoreMsg(msg)
        : msg.tipo === 'LER_PASSO_PROCESSO'
          ? lerPassoProcesso(msg)
          : msg.tipo === 'NAVEGAR'
            ? (msg.acao && typeof msg.acao === 'object' ? navegar(msg.acao) : Promise.resolve({ ok: false, erro: 'Ação de navegação inválida.' }))
            : null;
    if (!tarefa) return false;
    tarefa.then(responder, () => responder({ ok: false, erro: 'Não foi possível concluir a leitura nesta tela.' }));
    return true;
  });

  (async () => {
    if (noLogin) {
      const n = await enviar('SEI_LOGIN');
      confiavel = !!n?.ok;
      if (confiavel) mostrarContagem(n);
      return;
    }
    const r = await enviar('SEI_PAGINA', { sessao: lerSessao(), idProc, temPesquisa });
    if (!r?.ok) return;
    confiavel = true;
    mostrarContagem(r);
    if (acao === 'procedimento_controlar') lerControleProcessos();
    if (noProcesso) {
      criarBotao('acdc-extrair-tela', 'Extrair desta tela', 'Ler somente o documento aberto agora (com confirmação linha por linha)', () => enviar('PEDIR_EXTRACAO', { modo: 'tela' }));
      criarBotao('acdc-extrair', 'Analisar processo', 'Analisar contratos e aditivos deste processo aberto (com confirmação linha por linha)', () => enviar('PEDIR_EXTRACAO', { modo: 'processo' }));
      informarProcessoAberto();
      $('#ifrArvore')?.addEventListener?.('load', informarProcessoAberto);
    }
    if (r.acao) {
      const res = r.acao.destino === 'pesquisar' ? pesquisar(r.acao.numero) : await executarNoProcesso(r.acao);
      if (!res.ok) avisar(res.erro);
    }
  })();
})();
