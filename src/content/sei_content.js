// Content script for SEI pages (classic script, no imports, no access to stored data).
// Safety premise: it never opens a process by itself. It only reads what is on screen, and navigates
// only when the user clicked a button in the panel.

(() => {
  if (window.top !== window) return;

  const $ = (sel, doc = document) => doc.querySelector(sel);
  const temPesquisa = !!$('#txtPesquisaRapida');
  // SEI's login lives in /sip/. There the script only shows the button: it never reads that page.
  const noLogin = location.pathname.startsWith('/sip/');
  if (noLogin && new URL(location.href).searchParams.get('sigla_sistema') !== 'SEI') return;
  // The address pattern is generic, so confirm that the page really is SEI before doing anything.
  if (!noLogin && !temPesquisa && !$('#lnkInfraUnidade, #selInfraUnidades, #divInfraBarraSistema, #ifrArvore')) return;

  const url = new URL(location.href);
  const acao = url.searchParams.get('acao') || '';
  const noProcesso = acao === 'procedimento_trabalhar' || !!$('#ifrArvore');
  const idProc = noProcesso ? url.searchParams.get('id_procedimento') || '' : '';
  const digitos = (s) => String(s || '').replace(/\D/g, '');
  const RE_PROCESSO = /\d[\d.-]{4,30}\/\d{4}(?:-\d{1,2})?/;
  const MAX_TEXTO = 400_000;
  const MAX_PDF = 25 * 1024 * 1024;
  let confiavel = false;

  const enviar = (tipo, dados = {}) => chrome.runtime.sendMessage({ tipo, ...dados }).catch(() => null);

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

  // RF01.3 — logged user and active unit.
  function lerSessao() {
    const u = $('#lnkUsuarioSistema');
    const un = $('#lnkInfraUnidade');
    return {
      usuario: u?.getAttribute('title')?.trim() || u?.textContent.trim() || '',
      unidade: un?.textContent.trim() || un?.getAttribute('title')?.trim() || $('#selInfraUnidades option:checked')?.textContent.trim() || '',
    };
  }

  function lerArvore() {
    const doc = arvore();
    if (!doc?.body) return null;
    const nos = [...doc.querySelectorAll('a[id^="anchor"]')]
      .filter((a) => /^anchor\d+$/.test(a.id))
      .map((a) => ({ id: a.id.slice(6), nome: a.textContent.trim() || a.title, elemento: a }))
      .filter((n) => n.nome);
    if (!nos.length) return null;
    const raiz = nos.find((n) => n.id === idProc) || nos.find((n) => RE_PROCESSO.test(n.nome));
    return { numero: RE_PROCESSO.exec(raiz?.nome || '')?.[0] || '', raiz, docs: nos.filter((n) => n !== raiz) };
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
    const links = new Map();
    for (const a of document.querySelectorAll('a[href*="acao=procedimento_trabalhar"]')) {
      const id = new URL(a.href, location.href).searchParams.get('id_procedimento');
      const numero = a.textContent.trim();
      if (id && RE_PROCESSO.test(numero)) links.set(id, a);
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
    marcando = false;
  }

  async function enviarArvore() {
    const a = await aguardar(lerArvore);
    if (a) enviar('ARVORE', { numero: a.numero, docs: a.docs.map(({ id, nome }) => ({ id, nome })) });
  }

  // ---- Reading the current screen (RF03.6 / RF04.2 / RF04.3) ---------------------------------------

  // "Label: value" lines for form screens, whose values are not part of the visible text.
  function lerFormularios(doc) {
    const linhas = [];
    for (const el of doc.querySelectorAll('input[type="text"], textarea, select')) {
      if (/pesquisa|infra/i.test(el.id)) continue;
      const rotulo = (doc.querySelector(`label[for="${CSS.escape(el.id)}"]`) || doc.getElementById(`lbl${el.id.slice(3)}`))
        ?.textContent.trim().replace(/:$/, '');
      const valor = el.tagName === 'SELECT'
        ? [...(el.multiple || el.size > 1 ? el.options : el.selectedOptions)].map((o) => o.textContent.trim()).filter(Boolean).join('; ')
        : el.value.trim();
      if (rotulo && valor) linhas.push(`${rotulo}: ${valor}`);
    }
    return linhas;
  }

  function enderecoDoPdf() {
    for (const { elemento, doc } of quadros().reverse()) {
      const embed = doc?.querySelector('embed[type="application/pdf"], object[type="application/pdf"]');
      const candidato = embed?.src || embed?.data
        || ((doc?.contentType === 'application/pdf' || /acao=documento_download_anexo|\.pdf(?:$|\?)/i.test(elemento.src)) && elemento.src);
      if (candidato && candidato !== 'about:blank') return new URL(candidato, location.href);
    }
    return null;
  }

  // Same document that is already on screen, from the same address, using the open session.
  async function lerPdf() {
    const endereco = enderecoDoPdf();
    if (!endereco || endereco.origin !== location.origin) return {};
    const resp = await fetch(endereco, { credentials: 'same-origin', redirect: 'error' });
    const blob = await resp.blob();
    if (!resp.ok) return { erroPdf: 'O SEI não devolveu o arquivo.' };
    if (blob.size > MAX_PDF) return { erroPdf: 'O PDF passa de 25 MB.' };
    if (await blob.slice(0, 5).text() !== '%PDF-') return {};
    const dataUrl = await new Promise((ok, falha) => {
      const l = new FileReader();
      l.onload = () => ok(l.result);
      l.onerror = () => falha(l.error);
      l.readAsDataURL(blob);
    });
    return { pdf: dataUrl.slice(dataUrl.indexOf(',') + 1) };
  }

  async function lerTela() {
    const tree = arvore();
    const docs = documentos().filter((d) => d !== tree && d.body);
    // On a process screen the top page only has SEI's menus.
    const uteis = noProcesso && docs.length > 1 ? docs.slice(1) : docs;
    const texto = uteis.flatMap((d) => [...lerFormularios(d), d.body.innerText]).join('\n').slice(0, MAX_TEXTO);
    let pdf = {};
    try { pdf = await lerPdf(); } catch { pdf = { erroPdf: 'Não foi possível ler o PDF aberto.' }; }
    return { ok: true, texto, numero: lerArvore()?.numero || '', ...pdf };
  }

  // ---- Assisted navigation (RF03) --------------------------------------------------------------------

  function pesquisar(numero) {
    const campo = $('#txtPesquisaRapida');
    if (!campo?.form) return { ok: false, erro: 'Não encontrei a pesquisa rápida nesta tela do SEI.' };
    campo.value = numero;
    // Submit after answering, or leaving the page would drop the reply.
    setTimeout(() => campo.form.requestSubmit(), 50);
    return { ok: true };
  }

  const LINKS = {
    andamentos: ['#divConsultarAndamento a', 'a[href*="consultar_historico"]'],
    dados: ['a[href*="acao=procedimento_alterar&"]', 'a[href*="acao=procedimento_consultar&"]'],
  };

  const semAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function ultimoContrato(a) {
    const contem = (nome, termos = []) => termos.some((t) => semAcento(nome).includes(semAcento(t)));
    return lerArvore()?.docs.filter((d) => contem(d.nome, a.termos) && !contem(d.nome, a.ignorar)).at(-1)?.elemento;
  }

  const acharLink = (destino) => documentos().flatMap((d) => (LINKS[destino] || []).map((s) => d.querySelector(s))).find(Boolean);

  async function executarNoProcesso(a) {
    // SEI shows the process buttons only while the process itself, not a document, is selected in the tree.
    if (a.destino === 'dados' && !acharLink('dados')) (await aguardar(() => lerArvore()?.raiz))?.elemento.click();
    const alvo = await aguardar(() => (a.destino === 'contrato' ? ultimoContrato(a) : acharLink(a.destino)));
    if (alvo) {
      alvo.click();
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
    setTimeout(() => p.remove(), 10_000);
  }

  async function navegar(a) {
    if (a.destino === 'pesquisar' || a.destino === 'processo' || a.destino === 'documento') {
      return { ...pesquisar(a.numero), concluido: true };
    }
    if (noProcesso && digitos(lerArvore()?.numero) === digitos(a.numero)) return executarNoProcesso(a);
    return pesquisar(a.numero);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, responder) => {
    if (!confiavel) return false;
    if (msg.tipo === 'CONTAGEM') {
      mostrarContagem(msg);
      if (msg.reler && acao === 'procedimento_controlar') lerControleProcessos();
      return false;
    }
    if (noLogin) return false;
    const tarefa = msg.tipo === 'LER_TELA' ? lerTela() : msg.tipo === 'NAVEGAR' ? navegar(msg.acao) : null;
    if (!tarefa) return false;
    tarefa.then(responder, (e) => responder({ ok: false, erro: e.message }));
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
    if (!r?.ok) return; // another address: the panel asks the user before trusting it
    confiavel = true;
    mostrarContagem(r);
    if (acao === 'procedimento_controlar') lerControleProcessos();
    if (noProcesso) {
      criarBotao('acdc-extrair', 'Extrair desta tela', 'Ler somente o conteúdo já aberto nesta tela do SEI', () => enviar('PEDIR_EXTRACAO'));
      enviarArvore();
      $('#ifrArvore')?.addEventListener('load', enviarArvore);
    }
    if (r.acao) {
      const res = r.acao.destino === 'pesquisar' ? pesquisar(r.acao.numero) : await executarNoProcesso(r.acao);
      if (!res.ok) avisar(res.erro);
    }
  })();
})();
