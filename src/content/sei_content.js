// Content script for SEI-PE pages (classic script; libs loaded via dynamic import).
// Safety premise: NEVER click unread processes (processoNaoVisualizado) automatically.

(async () => {
  if (window.top !== window) return;

  const lib = (p) => import(chrome.runtime.getURL(p));
  const [{ carregar, onMudanca }, rules, { parseTooltip, extrairCamposContrato }, { onlyDigits }] = await Promise.all([
    lib('src/lib/storage.js'),
    lib('src/lib/rulesEngine.js'),
    lib('src/lib/extractors.js'),
    lib('src/lib/cnpj.js'),
  ]);

  const acao = new URL(location.href).searchParams.get('acao');

  // RF01.3 — logged user and active unit (selectors cover SEI 3 and SEI 4).
  function detectarSessao() {
    const usuario = document.querySelector('#lnkUsuarioSistema')?.getAttribute('title')?.trim()
      || document.querySelector('#lnkUsuarioSistema')?.textContent.trim();
    const unidade = document.querySelector('#lnkInfraUnidade')?.textContent.trim()
      || document.querySelector('#selInfraUnidades option:checked')?.textContent.trim();
    if (usuario) chrome.runtime.sendMessage({ type: 'SESSAO_SEI', sessao: { usuario, unidade } });
  }

  // RF02.1 — global alert button.
  const botao = document.createElement('button');
  botao.className = 'acdc-alerta-global';
  botao.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'ABRIR_PAINEL' }));
  document.body.appendChild(botao);

  async function atualizarBotao() {
    const { itens = [] } = (await chrome.runtime.sendMessage({ type: 'GET_PENDENCIAS' })) || {};
    botao.textContent = `⚠ ${itens.length} Fora do Prazo / Críticos`;
    botao.classList.toggle('acdc-pulsar', itens.length > 0);
  }

  // RF02.3 + RF04.1 — traffic light on Controle de Processos (read-only, no clicks).
  async function marcarControleProcessos() {
    const db = await carregar();
    const porSei = new Map(db.contratos.map((c) => [onlyDigits(c.sei), c]));
    document.querySelectorAll('a[href*="acao=procedimento_trabalhar"]').forEach((a) => {
      const c = porSei.get(onlyDigits(a.textContent));
      if (!c) return;
      const alerta = rules.calcAlerta(c);
      a.closest('tr')?.classList.add(`acdc-sem-${alerta.semaforo}`);
      const tip = parseTooltip(a.getAttribute('onmouseover'));
      a.title = [c.numero_contrato, alerta.codigo, tip?.tipo].filter(Boolean).join(' · ');
    });
  }

  function textoDocumentoAtual() {
    const partes = [document.body?.innerText || ''];
    const doc = document.getElementById('ifrVisualizacao')?.contentDocument;
    if (doc?.body?.innerText) partes.push(doc.body.innerText);
    return partes.join('\n');
  }

  function instalarBotaoExtracao() {
    if (acao !== 'procedimento_trabalhar' || document.getElementById('acdc-extrair')) return;
    const extrair = document.createElement('button');
    extrair.id = 'acdc-extrair';
    extrair.className = 'acdc-extrair';
    extrair.type = 'button';
    extrair.textContent = 'Extrair desta tela';
    extrair.title = 'Ler somente o conteúdo já aberto nesta tela do SEI';
    extrair.addEventListener('click', async () => {
      extrair.disabled = true;
      extrair.textContent = 'Lendo tela...';
      try {
        const texto = textoDocumentoAtual();
        const campos = extrairCamposContrato(texto);
        if (!Object.keys(campos).length) {
          extrair.textContent = 'Nenhum campo encontrado';
          setTimeout(() => { extrair.textContent = 'Extrair desta tela'; }, 2500);
          return;
        }
        await chrome.runtime.sendMessage({
          type: 'EXTRACAO_SEI',
          extracao: { campos, origem: location.href, em: new Date().toISOString() },
        });
        extrair.textContent = 'Confira no painel';
      } catch (e) {
        extrair.textContent = 'Falha ao extrair';
        console.error('AC/DC: falha na extração manual do SEI', e);
      } finally {
        setTimeout(() => {
          extrair.disabled = false;
          extrair.textContent = 'Extrair desta tela';
        }, 2500);
      }
    });
    document.body.appendChild(extrair);
  }

  detectarSessao();
  atualizarBotao();
  if (acao === 'procedimento_controlar') marcarControleProcessos();
  instalarBotaoExtracao();
  onMudanca(() => {
    atualizarBotao();
    if (acao === 'procedimento_controlar') marcarControleProcessos();
  });

  // TODO: RF04.5 scan ifrArvore for new Aditivo / Apostilamento / Designação documents.
  // TODO: RF03 handle 'PESQUISA_RAPIDA' message (#txtPesquisaRapida) for deep links.
})();
