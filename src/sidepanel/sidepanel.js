// Side panel UI for AC/DC. Plain ES modules, no build step.
// 4 tabs: Alertas, Inventário, Dados, Ajustes.
// Strictly read-only in SEI; nothing is saved to IndexedDB without line-by-line user confirmation.

import {
  carregar, atualizar, apagarTudo, excluirContrato, gravarItem, lerItem, onMudanca,
} from '../lib/storage.js';
import { sanearBanco, mesclarBanco } from '../lib/banco.js';
import {
  CFG, lerSetor, sanearAjustes, hostSeiValido,
} from '../lib/config.js';
import {
  STATUS, CAMPOS_INVENTARIO, tiposVigencia, rotulo,
} from '../lib/constants.js';
import {
  calcAlerta, listarPendencias, avaliarRenovacao, cicloAtual, vigenciaAcumulada, terminoEfetivo,
} from '../lib/rulesEngine.js';
import {
  novoContrato, validarContrato, salvarContrato, aplicarAditivo, camposFaltantes,
  aplicarRevisaoConfirmada, tratarDocumento, textoAditados,
  classificarVigenciaItem, ordenarCiclos, escolherVigenciaAtual,
} from '../lib/contratos.js';
import {
  linhasInventario, paraCSV, baixar, montarEmail, mailtoUrl,
} from '../lib/exportar.js';
import { gerarXlsx } from '../lib/xlsx.js';
import { calcTermino, formatBR, parseISO, todayISO } from '../lib/dates.js';
import { formatCNPJ, isValidCNPJ, onlyDigits } from '../lib/cnpj.js';
import {
  CATEGORIAS_DOC, extrairCandidatosDocumento, extrairNumeroSeiDoc, textoRecebimento,
} from '../lib/extractors.js';
import { textoDoPdfPaginas } from '../lib/pdf.js';
import { descrever, ehNovo, vistosVazio } from '../lib/novos.js';
import { contemTermo, reconhecerSetor, semAcento, textoDoSetor } from '../lib/setores.js';
import {
  h, botao, campo, selectEl, sugestao, secao, escolherArquivo, pilula, barraProgresso, kpiCard,
} from './ui.js';

const conteudo = document.getElementById('conteudo');
const filtros = { busca: '', status: '', setor: '', gestor: '', alerta: '', modalidade: '' };
let abaAtual = 'alertas';
let editando = null; // null = list, 'novo' = new, id = edit
let rascunho = {};
let sujo = false;
let setorEditado = null;

// Transient in-memory state (never persisted to IndexedDB / storage).
let revisao = null; // { numero, idProc, targetId, documentos: [], prorrogacoes: [], campos: [], avisos: [], stats: {} }
let progressoVarredura = null; // { atual, total, label, numero }
let cancelarVarredura = false;
let varrendo = false;
let escopoAnalise = 'relevantes';
let expandirPastasOpt = true;

const sessao = async (k) => (await chrome.storage.session.get(k))[k];
const usuarioSei = async () => (await sessao('sessaoSei'))?.usuario || 'desconhecido';
const comNorma = (r) => [r.motivo, r.norma].filter(Boolean).join(' ');
const fmtBRL = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? '' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const unicos = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
const unicosNaOrdem = (xs) => [...new Set(xs)];

let timerAviso;
function avisar(tipo, texto) {
  const caixa = document.getElementById('aviso');
  if (!caixa) return;
  caixa.replaceChildren(h('div', { className: `msg ${tipo}` }, texto));
  clearTimeout(timerAviso);
  if (tipo === 'ok') timerAviso = setTimeout(() => caixa.replaceChildren(), 5000);
}

const tentar = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) { avisar('erro', e.message); }
};

function trocarAba(aba) {
  abaAtual = aba;
  return render();
}

function fecharForm() {
  editando = null;
  rascunho = {};
}

function abrirContrato(id) {
  fecharForm();
  revisao = null;
  editando = id;
  return trocarAba('inventario');
}

// ---- SEI: navigation & strict single-process tab targeting ----------------------------------------

const irPara = tentar(async (destino, numero) => {
  const processos = await sessao('processos') || [];
  const naoLido = processos.find((p) => p.vermelho && onlyDigits(p.numero) === onlyDigits(numero));
  if (naoLido && !confirm('Este processo ainda não foi aberto pela unidade. Abrir registra o recebimento no SEI em seu nome. Abrir agora?')) return;
  const r = await chrome.runtime.sendMessage({ tipo: 'NAVEGAR', destino, numero });
  if (!r?.ok) avisar('erro', r?.erro || 'Não foi possível navegar no SEI.');
  else if (r.aviso) avisar('aviso', r.aviso);
});

function botoesSei(numero) {
  const props = numero ? {} : { disabled: true, title: 'Informe o nº SEI' };
  return h('div', { className: 'card-acoes' },
    botao('Abrir processo', () => irPara('processo', numero), 'mini', props),
    botao('Andamentos', () => irPara('andamentos', numero), 'mini', props),
    botao('Dados do processo', () => irPara('dados', numero), 'mini', props),
    botao('Contrato / aditivo', () => irPara('contrato', numero), 'mini', props));
}

const abrirDocumento = tentar(async (ref) => {
  const valor = String(ref || '').trim();
  if (/^https:/i.test(valor)) {
    const sei = await lerItem('sei');
    if (!sei?.host || !hostSeiValido(sei.host) || !URL.canParse(valor)) {
      throw new Error('O link não é do SEI reconhecido. Use o nº do documento.');
    }
    const u = new URL(valor);
    if (u.protocol !== 'https:' || u.username || u.password || u.host !== sei.host || !u.pathname.startsWith('/sei/')) {
      throw new Error('O link não é do SEI reconhecido. Use o nº do documento.');
    }
    await chrome.tabs.create({ url: valor });
    return;
  }
  const numero = /\((\d{4,})\)\s*$/.exec(valor)?.[1] || /^[\d.\-/]{4,}$/.exec(valor)?.[0];
  if (!numero) throw new Error('Informe o nº SEI do documento.');
  await irPara('documento', numero);
});

const botaoDocumento = (ref) => botao('Abrir no SEI', () => abrirDocumento(ref), 'mini', { disabled: !ref });

const pillSei = (numeroSei, nome = '') => {
  if (!numeroSei) return null;
  return h('button', {
    type: 'button',
    className: 'sei-pill',
    title: nome ? `Abrir ${nome} (N° SEI ${numeroSei})` : `Abrir N° SEI ${numeroSei}`,
    onclick: () => abrirDocumento(numeroSei),
  }, `N° SEI ${numeroSei}`);
};

async function acharAbaSei(tabIdPref) {
  const [ativa] = await chrome.tabs.query({ active: true, currentWindow: true });
  const proc = await sessao('processoAberto');
  const ids = [...new Set([tabIdPref, proc?.tabId, ativa?.id, await sessao('abaSei')].filter(Boolean))];
  return ids;
}

async function enviarAbaSei(msg, tabIdPref) {
  const sei = await lerItem('sei');
  if (!sei?.host) return null;
  const ids = await acharAbaSei(tabIdPref);
  for (const id of ids) {
    const r = await chrome.tabs.sendMessage(id, msg).catch(() => null);
    if (r) return { ...r, tabId: id };
  }
  return null;
}

// ---- Transient extraction & candidate collection (RAM only) ---------------------------------------

function renderProgresso() {
  const caixa = document.getElementById('extracao-status');
  if (!caixa) return;
  if (!progressoVarredura) { caixa.replaceChildren(); return; }
  const { atual, total, label, numero } = progressoVarredura;
  caixa.replaceChildren(
    h('div', { className: 'extracao-banner' },
      h('div', { className: 'card-topo' },
        h('strong', {}, `Lendo ${atual}/${total}`),
        botao('Parar', () => { cancelarVarredura = true; }, 'mini perigo')),
      h('div', { className: 'meta' }, [numero, label].filter(Boolean).join(' · ')),
      barraProgresso(atual, total, 'azul')));
}

async function criarRevisaoBase(numero, idProc, db) {
  const numDig = onlyDigits(numero);
  const existente = (editando && editando !== 'novo' && db.contratos.find((c) => c.id === editando))
    || (numDig && db.contratos.find((c) => onlyDigits(c.sei) === numDig))
    || null;
  return {
    numero: numero || '',
    idProc: idProc || '',
    targetId: existente ? existente.id : 'novo',
    documentos: [],
    prorrogacoes: [],
    campos: [],
    avisos: [],
    stats: { docsLidos: 0, pdfsLidos: 0, ignorados: 0 },
  };
}

function adicionarCandidatoCampo(rev, cand, contratoAlvo) {
  const valNorm = typeof cand.valor === 'object' ? JSON.stringify(cand.valor) : String(cand.valor ?? '').trim();
  if (!valNorm) return;
  const dup = rev.campos.some((x) => x.key === cand.key && (typeof x.valor === 'object' ? JSON.stringify(x.valor) : String(x.valor ?? '').trim()) === valNorm);
  if (dup) return;
  const primeiroDesseCampo = !rev.campos.some((x) => x.key === cand.key);
  const editadoManual = contratoAlvo?.campos_editados?.includes(cand.key);
  rev.campos.push({
    ...cand,
    id: `${cand.key}-${rev.campos.length}`,
    // Scalar fields auto-check only the first distinct candidate if not previously manually edited.
    selecionado: primeiroDesseCampo && !editadoManual,
  });
}

function adicionarProrrogacao(rev, p) {
  const chave = `${p.inicio}|${p.termino}|${p.meses}|${p.ta}|${p.numero_sei}`;
  if (rev.prorrogacoes.some((x) => `${x.inicio}|${x.termino}|${x.meses}|${x.ta}|${x.numero_sei}` === chave)) return;
  rev.prorrogacoes.push({
    ...p,
    id: `prorr-${rev.prorrogacoes.length}`,
    selecionado: true,
    usarComoAtual: false,
    resumo: p.nome_doc || p.tipo || 'Vigência / Prorrogação',
  });
}

const RE_PROC_SEI_TEXTO = /\b\d{4,12}\.\d{5,8}\/\d{4}-\d{2}\b/;

function garantirCampoSeiRevisao(rev, contratoAlvo) {
  const existentes = rev.campos.filter((x) => x.key === 'sei');
  if (rev.numero && !existentes.some((x) => String(x.valor ?? '').trim() === rev.numero)) {
    const manualVazio = rev.campos.find((x) => x.id === 'sei-manual' && !String(x.valor ?? '').trim());
    if (manualVazio) {
      manualVazio.valor = rev.numero;
      manualVazio.selecionado = true;
    } else {
      const editadoManual = contratoAlvo?.campos_editados?.includes('sei');
      rev.campos.unshift({
        id: `sei-${rev.campos.length}`,
        key: 'sei',
        valor: rev.numero,
        numero_sei: '',
        nome_doc: 'Processo SEI',
        pagina: null,
        trecho: 'Número do processo aberto no SEI.',
        selecionado: !editadoManual && !existentes.some((x) => x.selecionado),
      });
    }
  } else if (rev.targetId === 'novo' && !existentes.length) {
    rev.campos.unshift({
      id: 'sei-manual',
      key: 'sei',
      valor: rev.numero || '',
      numero_sei: '',
      nome_doc: 'Processo SEI',
      pagina: null,
      trecho: 'Informe ou confirme o nº do processo SEI.',
      selecionado: true,
    });
  }
  const seiRows = rev.campos.filter((x) => x.key === 'sei');
  if (rev.targetId === 'novo' && seiRows.length && !seiRows.some((x) => x.selecionado)) {
    seiRows[0].selecionado = true;
  }
}

async function processarRespostaDocumento(rev, resp, contratoAlvo) {
  const doc = resp.doc || {};
  const numeroSei = doc.numero_sei || extrairNumeroSeiDoc(doc.nome || '');
  const nomeDoc = doc.nome || 'Documento SEI';
  const metaBase = { numero_sei: numeroSei, nome_doc: nomeDoc, pagina: null };
  let categoria = 'Outro';

  const processarTexto = (txt, pagina = null) => {
    const ext = extrairCandidatosDocumento(txt, { ...metaBase, pagina });
    if (categoria === 'Outro' && ext.categoria_sugerida) categoria = ext.categoria_sugerida;
    if (!rev.numero) {
      const achadoSei = RE_PROC_SEI_TEXTO.exec(txt)?.[0];
      if (achadoSei) rev.numero = achadoSei;
    }
    const setor = reconhecerSetor(txt);
    if (setor) {
      adicionarCandidatoCampo(rev, { key: 'setor_responsavel', valor: setor.sigla, numero_sei: numeroSei, nome_doc: nomeDoc, pagina, trecho: `"${setor.sigla}" encontrado no documento.` }, contratoAlvo);
    }
    for (const cand of ext.campos) adicionarCandidatoCampo(rev, cand, contratoAlvo);
    for (const p of ext.prorrogacoes) adicionarProrrogacao(rev, p);
  };

  if (resp.texto && resp.texto.trim().length > 10) {
    processarTexto(resp.texto, null);
  }
  if (resp.erroPdf) {
    rev.avisos.push(`${numeroSei ? `N° SEI ${numeroSei} — ` : ''}${nomeDoc}: ${resp.erroPdf}`);
  }
  if (resp.pdf) {
    try {
      const { paginas, totalPaginas, truncado } = await textoDoPdfPaginas(resp.pdf);
      const comTexto = paginas.filter((p) => p.texto && p.texto.trim().length >= 15);
      if (!comTexto.length) {
        rev.avisos.push(`${numeroSei ? `N° SEI ${numeroSei} — ` : ''}${nomeDoc}: PDF digitalizado (imagem sem texto). Preencha manualmente.`);
      } else {
        rev.stats.pdfsLidos++;
        for (const p of comTexto) processarTexto(p.texto, p.pagina);
        if (truncado) rev.avisos.push(`${numeroSei ? `N° SEI ${numeroSei} — ` : ''}${nomeDoc}: lidas 200 de ${totalPaginas} páginas.`);
      }
    } catch {
      rev.avisos.push(`${numeroSei ? `N° SEI ${numeroSei} — ` : ''}${nomeDoc}: falha ao decodificar PDF localmente.`);
    }
  }
  garantirCampoSeiRevisao(rev, contratoAlvo);

  rev.stats.docsLidos++;
  if (doc.id !== 'dados' && doc.id !== 'andamentos') {
    const ch = doc.id || numeroSei || nomeDoc;
    if (!rev.documentos.some((d) => (d.id || d.numero_sei || d.nome) === ch)) {
      rev.documentos.push({ id: doc.id || '', numero_sei: numeroSei, nome: nomeDoc, categoria });
    }
  }
}

function sugerirVigenciaAtual(rev) {
  if (!rev.prorrogacoes.length) return;
  rev.prorrogacoes = ordenarCiclos(rev.prorrogacoes);
  if (rev.prorrogacoes.some((p) => p.usarComoAtual)) return;
  const escolhido = escolherVigenciaAtual(rev.prorrogacoes);
  if (escolhido) escolhido.usarComoAtual = true;
}

const extrairTelaIndividual = tentar(async (tabId) => {
  if (varrendo) return;
  avisar('aviso', 'Lendo apenas a tela aberta no SEI...');
  const resp = await enviarAbaSei({ tipo: 'LER_TELA' }, tabId);
  if (!resp?.ok) throw new Error(resp?.erro || 'Abra um documento ou PDF no SEI e tente de novo.');
  const db = await carregar();
  const rev = await criarRevisaoBase(resp.numero, resp.idProc, db);
  const contratoAlvo = rev.targetId !== 'novo' ? db.contratos.find((c) => c.id === rev.targetId) : null;
  await processarRespostaDocumento(rev, resp, contratoAlvo);
  sugerirVigenciaAtual(rev);
  revisao = rev;
  avisar('ok', 'Confira cada linha antes de salvar no Inventário.');
  await trocarAba('inventario');
  scrollTo?.(0, 0);
});

const analisarProcessoAberto = tentar(async (tabIdPref) => {
  if (varrendo) return;
  const proc = await sessao('processoAberto');
  const db = await carregar();
  const intervalo = Math.max(800, Number(CFG.extracao?.intervalo_ms) || 1500);
  varrendo = true;
  cancelarVarredura = false;
  try {
    progressoVarredura = { atual: 0, total: 1, label: 'Mapeando árvore do processo...', numero: proc?.numero || '' };
    renderProgresso();

    const lista = await enviarAbaSei({
      tipo: 'LISTAR_ARVORE',
      idProcEsperado: proc?.idProc || '',
      expandirPastas: expandirPastasOpt,
    }, tabIdPref);
    if (!lista?.ok) throw new Error(lista?.erro || 'Abra um processo no SEI para analisar.');

    const rev = await criarRevisaoBase(lista.numero, lista.idProc, db);
    const contratoAlvo = rev.targetId !== 'novo' ? db.contratos.find((c) => c.id === rev.targetId) : null;
    if (lista.pastasFechadasRestantes > 0) {
      rev.avisos.push(`${lista.pastasFechadasRestantes} pasta(s) fechada(s) ainda não foram expandidas.`);
    }

    const docsFiltrados = escopoAnalise === 'todos'
      ? lista.docs
      : lista.docs.filter((d) => contemTermo(d.nome, CFG.termos.docs_relevantes) && !contemTermo(d.nome, ['minuta']));
    rev.stats.ignorados = lista.docs.length - docsFiltrados.length;

    const passos = [
      { tipo: 'dados', nome: 'Dados do Processo', numero_sei: '' },
      { tipo: 'andamentos', nome: 'Consultar Andamento', numero_sei: '' },
      ...docsFiltrados.map((d) => ({ tipo: 'doc', id: d.id, nome: d.nome, numero_sei: d.numero_sei })),
    ];

    for (let i = 0; i < passos.length; i++) {
      if (cancelarVarredura) {
        rev.avisos.push(`Análise interrompida pelo usuário (${i}/${passos.length}).`);
        break;
      }
      const passo = passos[i];
      progressoVarredura = {
        atual: i + 1,
        total: passos.length,
        label: passo.numero_sei ? `N° SEI ${passo.numero_sei} — ${passo.nome}` : passo.nome,
        numero: lista.numero,
      };
      renderProgresso();

      const resp = await enviarAbaSei({ tipo: 'LER_PASSO_PROCESSO', idProcEsperado: lista.idProc, passo }, lista.tabId);
      if (!resp?.ok) {
        rev.avisos.push(resp?.erro || 'Falha de comunicação com o SEI.');
        break;
      }
      if (!resp.pulado) await processarRespostaDocumento(rev, resp, contratoAlvo);
      if (i < passos.length - 1 && !cancelarVarredura) {
        await new Promise((ok) => { setTimeout(ok, intervalo); });
      }
    }

    sugerirVigenciaAtual(rev);
    revisao = rev;
    avisar(rev.avisos.length ? 'aviso' : 'ok', `Análise pronta: ${rev.stats.docsLidos} doc(s) lido(s), ${rev.stats.pdfsLidos} PDF(s). Revise linha por linha.`);
    await trocarAba('inventario');
    scrollTo?.(0, 0);
  } finally {
    varrendo = false;
    cancelarVarredura = false;
    progressoVarredura = null;
    renderProgresso();
  }
});

// ---- Passive open-process bar ---------------------------------------------------------------------

async function cardProcessoAberto() {
  const proc = await sessao('processoAberto');
  if (!proc?.numero) return null;
  const selEscopo = h('select', {
    onchange: (e) => { escopoAnalise = e.target.value; },
    attrs: { 'aria-label': 'Escopo da análise' },
  },
  h('option', { value: 'relevantes', selected: escopoAnalise === 'relevantes' }, 'Contratos, Aditivos, Vigência e DDO'),
  h('option', { value: 'todos', selected: escopoAnalise === 'todos' }, 'Todos os documentos do processo'));

  return h('div', { className: 'proc-card' },
    h('div', { className: 'card-topo' },
      h('strong', {}, 'Processo aberto no SEI'),
      pillSei(proc.numero, 'Processo SEI')),
    h('div', { className: 'meta-pills' },
      pilula(`${proc.totalDocs} doc(s) visíveis`, 'azul'),
      proc.totalPastasFechadas > 0 && pilula(`${proc.totalPastasFechadas} pasta(s) fechada(s)`, 'amarelo')),
    h('div', { className: 'proc-controles' },
      selEscopo,
      h('label', { className: 'check-row' },
        h('input', { type: 'checkbox', checked: expandirPastasOpt, onchange: (e) => { expandirPastasOpt = e.target.checked; } }),
        h('span', { className: 'meta' }, 'Expandir pastas fechadas deste processo'))),
    h('div', { className: 'card-acoes' },
      botao('Analisar este processo', () => analisarProcessoAberto(proc.tabId), 'prim mini', { disabled: varrendo }),
      botao('Extrair desta tela', () => extrairTelaIndividual(proc.tabId), 'mini', { disabled: varrendo })));
}

// ---- Line-by-line confirmation screen -------------------------------------------------------------

const DATAS = ['data_celebracao', 'inicio_vigencia', 'termino_vigencia', 'data_publicacao'];
const fmtValorRevisao = (k, v) => {
  if (k === 'ultimo_recebimento_sei') return textoRecebimento(v);
  if (k === 'valor' && v !== '') return fmtBRL(v);
  return DATAS.includes(k) ? formatBR(v) : String(v ?? '');
};

function telaRevisao(db) {
  const r = revisao;
  const mesmoSei = db.contratos.filter((c) => onlyDigits(c.sei) === onlyDigits(r.numero) && onlyDigits(r.numero));
  const contratoAlvo = r.targetId !== 'novo' ? db.contratos.find((c) => c.id === r.targetId) : null;
  garantirCampoSeiRevisao(r, contratoAlvo);

  const selAlvo = h('select', {
    onchange: (e) => { r.targetId = e.target.value; render(); },
    attrs: { 'aria-label': 'Contrato de destino no Inventário' },
  },
  h('option', { value: 'novo', selected: r.targetId === 'novo' }, `+ Criar UM novo contrato (${r.numero || 'sem nº SEI'})`),
  ...db.contratos.map((c) => h('option', { value: c.id, selected: r.targetId === c.id },
    `${c.sei || c.numero_contrato || 'Sem nº'} — ${c.fornecedor || 'Fornecedor não informado'}`)));

  const confirmar = tentar(async () => {
    const base = r.targetId === 'novo' ? null : db.contratos.find((c) => c.id === r.targetId);
    const selecao = {
      campos: r.campos.filter((x) => x.selecionado),
      prorrogacoes: r.prorrogacoes.filter((x) => x.selecionado),
      documentos: r.documentos,
    };
    if (!selecao.campos.length && !selecao.prorrogacoes.length && !selecao.documentos.some((d) => d.categoria !== 'Ignorar')) {
      avisar('aviso', 'Marque ao menos uma linha antes de salvar.');
      return;
    }
    const usuario = await usuarioSei();
    let salvoId = '';
    await atualizar((d) => {
      const idx = base ? d.contratos.findIndex((x) => x.id === base.id) : -1;
      const atual = idx >= 0 ? d.contratos[idx] : null;
      const novo = aplicarRevisaoConfirmada(atual, selecao, { usuario, motivo: 'Revisão extração SEI' });
      const { erros } = validarContrato(novo, d.contratos);
      if (erros.length) throw new Error(erros.join(' '));
      salvoId = novo.id;
      if (idx >= 0) d.contratos[idx] = novo;
      else d.contratos.push(novo);
      return d;
    });
    revisao = null;
    editando = null;
    avisar('ok', 'Dados confirmados salvos em um único contrato no Inventário.');
    await abrirContrato(salvoId);
  });

  const descartar = () => {
    revisao = null;
    avisar('ok', 'Extração descartada da memória.');
    render();
  };

  const blocoDestino = secao('1. Destino (apenas 1 contrato)',
    mesmoSei.length > 1 && h('div', { className: 'msg aviso' }, `Existem ${mesmoSei.length} contratos com este mesmo N° SEI. Escolha qual atualizar abaixo.`),
    campo('Agrupar tudo neste contrato:', selAlvo));

  const blocoDocs = r.documentos.length > 0 && secao(`2. Categorização dos documentos (${r.documentos.length})`,
    ...r.documentos.map((d) => h('div', { className: 'rev-row' },
      h('div', { className: 'rev-topo' },
        d.numero_sei ? pillSei(d.numero_sei, d.nome) : pilula('Tela SEI', 'neutro'),
        h('span', { className: 'doc-nome' }, d.nome)),
      h('div', { className: 'rev-ctrl' },
        selectEl(CATEGORIAS_DOC, d.categoria, {
          onchange: (e) => { d.categoria = e.target.value; },
          attrs: { 'aria-label': `Categoria: ${d.nome}` },
        }, null)))));

  const hojeRev = todayISO();
  const prorrOrdenadas = ordenarCiclos(r.prorrogacoes);
  const escolhida = prorrOrdenadas.find((p) => p.selecionado && p.usarComoAtual) || escolherVigenciaAtual(prorrOrdenadas.filter((p) => p.selecionado), hojeRev);
  const rotuloSituacao = (sit) => ({
    vigente: ['Vigente', 'verde'],
    nova: ['Nova / Futura', 'azul'],
    anterior: ['Anterior / Vencida', 'vermelho'],
    sem_data: ['Sem data', 'neutro'],
  }[sit] || ['Sem data', 'neutro']);

  const blocoProrrogacoes = secao(`3. Histórico de Termos Aditivos, Vigências e Valores (${prorrOrdenadas.length})`,
    !prorrOrdenadas.length && h('p', { className: 'meta' }, 'Nenhuma vigência ou aditivo detectado automaticamente.'),
    escolhida?.termino && h('div', { className: 'msg ok' },
      `Vencimento definido automaticamente: ${formatBR(escolhida.termino)}${escolhida.ta ? ` · ${escolhida.ta}` : ''}${escolhida.valor !== '' && escolhida.valor != null ? ` · ${fmtBRL(escolhida.valor)}` : ''}`),
    ...prorrOrdenadas.map((p) => {
      const { situacao } = classificarVigenciaItem(p, hojeRev);
      const [sitTxt, sitCor] = rotuloSituacao(situacao);
      return h('div', { className: `rev-row${p.usarComoAtual ? ' rev-atual' : ''}` },
        h('div', { className: 'rev-topo' },
          h('label', { className: 'check-inline' },
            h('input', { type: 'checkbox', checked: p.selecionado, onchange: (e) => { p.selecionado = e.target.checked; render(); } }),
            pilula(p.tipo || 'Vigência', /aditivo|prorroga/i.test(p.tipo) ? 'roxo' : 'azul'),
            pilula(sitTxt, sitCor),
            p.ta && h('strong', {}, p.ta)),
          h('label', { className: 'check-inline meta' },
            h('input', {
              type: 'radio',
              name: 'vigencia_atual',
              checked: p.usarComoAtual,
              onchange: () => {
                r.prorrogacoes.forEach((x) => { x.usarComoAtual = x.id === p.id; });
                p.selecionado = true;
                render();
              },
            }),
            'Vencimento atual')),
        h('div', { className: 'dupla' },
          campo('TA / Ciclo', h('input', { type: 'text', value: p.ta || '', oninput: (e) => { p.ta = e.target.value.trim(); }, onchange: (e) => { p.ta = e.target.value.trim(); } })),
          campo('Meses', h('input', { type: 'number', value: p.meses ?? '', oninput: (e) => { p.meses = e.target.value; }, onchange: (e) => { p.meses = e.target.value; } })),
          campo('Início', h('input', { type: 'date', value: p.inicio || '', oninput: (e) => { p.inicio = e.target.value; }, onchange: (e) => { p.inicio = e.target.value; } })),
          campo('Término', h('input', { type: 'date', value: p.termino || '', oninput: (e) => { p.termino = e.target.value; }, onchange: (e) => { p.termino = e.target.value; } })),
          campo('Valor (R$)', h('input', { type: 'number', step: '0.01', min: 0, value: p.valor ?? '', oninput: (e) => { p.valor = e.target.value; }, onchange: (e) => { p.valor = e.target.value; } }))),
        h('div', { className: 'meta-pills' },
          p.numero_sei && pillSei(p.numero_sei, p.nome_doc),
          p.pagina && pilula(`pág. ${p.pagina}`, 'neutro'),
          p.data_assinatura && pilula(`Assinado: ${formatBR(p.data_assinatura)}`, 'neutro'),
          p.valor !== '' && p.valor != null && pilula(fmtBRL(p.valor), 'neutro')),
        p.trecho && h('q', { className: 'rev-trecho' }, p.trecho));
    }));

  const blocoCampos = secao(`4. Campos do Inventário (${r.campos.length})`,
    !r.campos.length && h('p', { className: 'meta' }, 'Nenhum campo encontrado.'),
    ...r.campos.map((item) => {
      const atualVal = contratoAlvo ? fmtValorRevisao(item.key, contratoAlvo[item.key]) : '';
      const editManual = contratoAlvo?.campos_editados?.includes(item.key);
      const valInput = item.key === 'ultimo_recebimento_sei'
        ? h('div', { className: 'meta' }, fmtValorRevisao(item.key, item.valor))
        : h('input', {
          type: DATAS.includes(item.key) ? 'date' : item.key === 'valor' || item.key === 'vigencia_meses' ? 'number' : 'text',
          step: item.key === 'valor' ? '0.01' : undefined,
          placeholder: item.key === 'sei' ? 'Ex.: 0001.000123/2026-11' : undefined,
          value: item.valor ?? '',
          oninput: (e) => { item.valor = e.target.value.trim(); },
          onchange: (e) => { item.valor = e.target.value.trim(); },
        });
      return h('div', { className: 'rev-row' },
        h('div', { className: 'rev-topo' },
          h('label', { className: 'check-inline' },
            h('input', {
              type: 'checkbox',
              checked: item.selecionado,
              onchange: (e) => {
                item.selecionado = e.target.checked;
                if (e.target.checked) {
                  r.campos.forEach((other) => { if (other.key === item.key && other.id !== item.id) other.selecionado = false; });
                  render();
                }
              },
            }),
            h('strong', {}, rotulo(item.key))),
          editManual && pilula('Já editado', 'amarelo')),
        valInput,
        atualVal && h('div', { className: 'meta' }, `Atual no Inventário: ${atualVal}`),
        h('div', { className: 'meta-pills' },
          item.numero_sei && pillSei(item.numero_sei, item.nome_doc),
          item.pagina && pilula(`pág. ${item.pagina}`, 'neutro'),
          item.nome_doc && h('span', { className: 'meta' }, item.nome_doc)),
        item.trecho && h('q', { className: 'rev-trecho' }, item.trecho));
    }));

  const blocoAvisos = r.avisos.length > 0 && secao(`Avisos de leitura (${r.avisos.length})`,
    h('ul', { className: 'lista' }, ...r.avisos.map((a) => h('li', {}, a))));

  return [
    h('div', { className: 'card-topo form-topo' },
      h('div', {},
        h('strong', {}, 'Revisão linha por linha'),
        h('div', { className: 'meta' }, `${r.stats.docsLidos} doc(s) · ${r.stats.pdfsLidos} PDF(s)${r.stats.ignorados ? ` · ${r.stats.ignorados} fora do escopo` : ''}`)),
      botao('Descartar', descartar, 'mini perigo')),
    blocoDestino,
    blocoDocs,
    blocoProrrogacoes,
    blocoCampos,
    blocoAvisos,
    h('div', { className: 'card-acoes form-rodape' },
      botao('Confirmar e salvar no Inventário', confirmar, 'prim'),
      botao('Descartar tudo', descartar, 'perigo')),
  ];
}

// ---- Alerts ----------------------------------------------------------------------------------------

async function listarNovos() {
  const vistos = await lerItem('vistos') || vistosVazio();
  return (await sessao('processos') || []).filter((p) => ehNovo(p, vistos)).map(descrever);
}

const NOMES_ALERTA = { NOVO_DOC: 'NOVO DOCUMENTO' };

const confirmarExcluirContrato = tentar(async (c) => {
  if (!c?.id) return;
  if ((c.log_auditoria || []).length > 0) {
    if (!confirm('Este contrato possui trilha de auditoria imutável. Deseja realmente excluir este registro individual (eliminação LGPD)?')) return;
    if (!confirm('Confirmação final: excluir definitivamente este contrato e sua trilha local? Não há como desfazer.')) return;
  } else if (!confirm('Excluir este contrato? Não há como desfazer.')) {
    return;
  }
  await excluirContrato(c.id);
  if (editando === c.id) fecharForm();
  avisar('ok', 'Contrato excluído localmente.');
  await render();
});

const apagarNovoProcesso = tentar(async (p) => {
  if (!p?.id || !confirm(`Apagar o processo ${p.numero} da lista de novos?`)) return;
  await navigator.locks.request('acdc-vistos', async () => {
    const vistos = await lerItem('vistos') || vistosVazio();
    vistos.ids[p.id] = { em: Date.now(), analisado: true };
    await gravarItem('vistos', vistos);
    const processos = await sessao('processos') || [];
    await chrome.storage.session.set({ processos: processos.filter((x) => x.id !== p.id) });
  });
  avisar('ok', 'Processo removido de novos.');
  await render();
});

const apagarTodosNovos = tentar(async () => {
  const novos = (await listarNovos()).filter((p) => p.relacionado);
  if (!novos.length || !confirm(`Apagar todos os ${novos.length} processo(s) da lista de novos?`)) return;
  const ids = new Set(novos.map((p) => p.id));
  await navigator.locks.request('acdc-vistos', async () => {
    const vistos = await lerItem('vistos') || vistosVazio();
    const agora = Date.now();
    for (const id of ids) vistos.ids[id] = { em: agora, analisado: true };
    await gravarItem('vistos', vistos);
    const processos = await sessao('processos') || [];
    await chrome.storage.session.set({ processos: processos.filter((x) => !ids.has(x.id)) });
  });
  avisar('ok', 'Processos novos removidos.');
  await render();
});

async function telaAlertas(db) {
  const itens = listarPendencias(db);
  const novos = (await listarNovos()).filter((p) => p.relacionado);
  const criticos = itens.filter((i) => ['VENCIDO', 'D-3', 'D-30'].includes(i.tipo)).length;
  const atencao = itens.filter((i) => ['D-60', 'D-90'].includes(i.tipo)).length;
  const novosDocs = itens.filter((i) => i.tipo === 'NOVO_DOC').length + novos.length;
  const badgeTipo = (i) => (i.ultimoCiclo && i.dias >= 0 ? 'roxo' : i.gravidade <= 1 ? 'vermelho' : i.gravidade <= 2 ? 'laranja' : i.gravidade <= 5 ? 'amarelo' : 'azul');
  const procCard = await cardProcessoAberto();

  return [
    procCard,
    h('div', { className: 'kpi-grid' },
      kpiCard(criticos, 'Críticos / Venc.', criticos ? 'vermelho' : 'verde'),
      kpiCard(atencao, 'D-90 / D-60', atencao ? 'amarelo' : 'neutro'),
      kpiCard(novosDocs, 'Novos / SEI', novosDocs ? 'azul' : 'neutro')),
    !itens.length && h('div', { className: 'empty-state' },
      h('strong', {}, 'Nenhuma pendência'),
      h('p', { className: 'meta' }, 'Sem contratos vencidos ou próximos ao prazo.')),
    ...itens.map((i) => {
      const c = db.contratos.find((x) => x.id === i.contrato_id) || {};
      const email = montarEmail(i, c);
      const prazo = i.dias == null ? '' : i.dias < 0 ? `${-i.dias}d em atraso` : i.dias === 0 ? 'vence hoje' : `${i.dias}d restante(s)`;
      return h('div', { className: `card g${i.gravidade}` },
        h('div', { className: 'card-topo' },
          h('div', { className: 'card-titulo-wrap' },
            pilula(NOMES_ALERTA[i.tipo] || i.tipo, badgeTipo(i)),
            h('strong', {}, c.sei || i.numero_contrato || '—')),
          prazo && h('span', { className: 'prazo-tag' }, prazo)),
        h('div', { className: 'card-sub' }, i.fornecedor || 'Fornecedor não informado'),
        h('div', { className: 'meta-pills' },
          c.sei && pillSei(c.sei, 'Processo SEI'),
          i.numero_contrato && pilula(`Contrato ${i.numero_contrato}`, 'neutro')),
        i.doc_nome && h('div', { className: 'meta' }, i.doc_nome),
        i.ultimoCiclo && h('div', { className: 'meta' }, CFG.normas.RN04),
        h('div', { className: 'card-acoes' },
          botao('Abrir contrato', () => abrirContrato(c.id), 'prim mini'),
          i.tipo === 'NOVO_DOC' && botaoDocumento(i.doc_nome),
          i.tipo === 'NOVO_DOC' && botao('Já registrei', tentar(async () => {
            await atualizar((d) => { tratarDocumento(d.contratos.find((x) => x.id === c.id), i.doc_id); });
            render();
          })),
          h('a', { className: 'btn mini', href: mailtoUrl(email), target: '_blank' }, 'Gerar e-mail'),
          botao('Copiar texto', tentar(async () => {
            await navigator.clipboard.writeText(`Para: ${email.para.join('; ')}\nAssunto: ${email.assunto}\n\n${email.corpo}`);
            avisar('ok', 'Texto do alerta copiado.');
          }))),
        botoesSei(c.sei));
    }),
    novos.length > 0 && h('details', { className: 'bloco' },
      h('summary', { className: 'resumo-click' }, `Processos não abertos no SEI (${novos.length})`),
      h('div', { className: 'card-acoes' },
        botao('Apagar todos os novos', apagarTodosNovos, 'mini perigo')),
      ...novos.map((p) => h('div', { className: `card ${p.vermelho ? 'g0' : 'g4'}` },
        h('div', { className: 'card-topo' },
          h('strong', {}, p.numero),
          pilula(p.vermelho ? 'Não lido' : 'Não aberto', p.vermelho ? 'vermelho' : 'amarelo')),
        h('div', { className: 'card-sub' }, p.especificacao || 'Sem especificação'),
        h('div', { className: 'card-acoes' },
          botao('Abrir no SEI', () => irPara('processo', p.numero), 'prim mini'),
          botao('Marcar como analisado', tentar(async () => {
            await navigator.locks.request('acdc-vistos', async () => {
              const vistos = await lerItem('vistos') || vistosVazio();
              vistos.ids[p.id] = { em: Date.now(), analisado: true };
              await gravarItem('vistos', vistos);
            });
            render();
          })),
          botao('Apagar', () => apagarNovoProcesso(p), 'mini perigo'))))),
  ];
}

// ---- Inventory -------------------------------------------------------------------------------------

const setoresSugeridos = (db) => unicos([
  ...CFG.setores.map((s) => s.sigla),
  ...db.contratos.map((c) => c.setor_responsavel)]);

function passaNosFiltros(c, codigo) {
  if (filtros.status && c.status !== filtros.status) return false;
  if (filtros.setor && c.setor_responsavel !== filtros.setor) return false;
  if (filtros.gestor && c.gestor !== filtros.gestor) return false;
  if (filtros.modalidade && !semAcento(c.modalidade).startsWith(semAcento(filtros.modalidade))) return false;
  if (filtros.alerta && codigo !== filtros.alerta) return false;
  const texto = semAcento([
    c.numero_contrato, c.numero_processo, c.sei, onlyDigits(c.sei), c.fornecedor, c.cnpj, onlyDigits(c.cnpj), c.objeto, c.gestor, c.fiscal,
    c.observacoes, c.modalidade, c.status, textoDoSetor(c.setor_responsavel),
    ...(c.documentos_sei || []).map((d) => `${d.numero_sei} ${d.nome} ${d.categoria || ''}`),
  ].join(' '));
  return semAcento(filtros.busca).split(/\s+/).every((p) => texto.includes(p));
}

function cartaoContrato(c) {
  const al = calcAlerta(c);
  const av = avaliarRenovacao(c);
  const faltam = camposFaltantes(c);
  const semRenovacao = ['RN01', 'RN04'].includes(av.regra);
  const ciclo = cicloAtual(c);
  const acum = vigenciaAcumulada(c);
  const limite = CFG.vigencia.limite_meses;
  const maxAdit = CFG.vigencia.max_aditivos;
  const barraCor = semRenovacao ? 'roxo' : acum >= limite * 0.8 ? 'amarelo' : 'azul';
  const prazoTxt = al.dias == null ? '' : al.dias < 0 ? `${-al.dias}d vencido` : `${al.dias}d`;
  const docsCount = (c.documentos_sei || []).length;
  const termEf = terminoEfetivo(c);
  const usaAditivo = Boolean(termEf && c.termino_vigencia && termEf !== c.termino_vigencia);

  return h('div', { className: `card sem-${al.semaforo}` },
    h('div', { className: 'card-topo' },
      h('strong', {}, c.sei || c.numero_contrato || 'Sem número'),
      h('div', { className: 'topo-badges' },
        semRenovacao && pilula('5º Ano', 'roxo'),
        al.codigo && h('span', { className: `badge ${al.semaforo}` }, al.codigo))),
    h('div', { className: 'card-sub' }, c.fornecedor || 'Fornecedor não informado'),
    h('div', { className: 'meta-pills' },
      c.sei && pillSei(c.sei, 'Processo SEI'),
      c.numero_contrato && pilula(`Contrato ${c.numero_contrato}`, 'neutro'),
      pilula(c.status, c.status === 'Em renovação' ? 'amarelo' : c.status === 'Vigente' ? 'verde' : 'neutro'),
      c.setor_responsavel && pilula(c.setor_responsavel, 'azul'),
      c.valor !== '' && c.valor != null && pilula(fmtBRL(c.valor), 'neutro'),
      docsCount > 0 && pilula(`${docsCount} doc(s) SEI`, 'neutro'),
      (c.ciclos || []).length > 1 && pilula(`${c.ciclos.length} vigência(s) / TA`, 'roxo'),
      termEf && h('span', { className: 'meta' }, `${usaAditivo ? 'Término (aditivo)' : 'Término'}: ${formatBR(termEf)}${prazoTxt ? ` (${prazoTxt})` : ''}`)),
    c.data_celebracao && termEf && barraProgresso(
      Math.min(acum, limite),
      limite,
      barraCor,
      `Ciclo ${ciclo}/${maxAdit} · ${acum}/${limite} meses`,
    ),
    faltam.length > 0 && h('div', { className: 'meta aviso-inline', title: faltam.join(', ') }, `Faltam ${faltam.length} campo(s) obrigatório(s)`),
    h('div', { className: 'card-acoes' },
      botao('Editar', () => abrirContrato(c.id), 'prim mini'),
      botao('Excluir', () => confirmarExcluirContrato(c), 'mini perigo')),
    botoesSei(c.sei));
}

async function telaInventario(db) {
  if (revisao) return telaRevisao(db);
  if (editando) return telaContrato(db);
  const procCard = await cardProcessoAberto();
  const alertas = new Map(db.contratos.map((c) => [c.id, calcAlerta(c)]));
  const total = db.contratos.length;
  const vigentes = db.contratos.filter((c) => c.status === 'Vigente').length;
  const emRenov = db.contratos.filter((c) => c.status === 'Em renovação').length;
  const criticos = db.contratos.filter((c) => ['VENCIDO', 'D-3', 'D-30'].includes(alertas.get(c.id)?.codigo)).length;
  const ultimoCiclo = db.contratos.filter((c) => alertas.get(c.id)?.ultimoCiclo).length;

  const lista = h('div');
  const desenhar = () => {
    const achados = db.contratos.filter((c) => passaNosFiltros(c, alertas.get(c.id)?.codigo));
    lista.replaceChildren(...[
      h('p', { className: 'meta' }, `${achados.length} de ${total} contrato(s)`),
      !achados.length && h('div', { className: 'empty-state' },
        h('strong', {}, total ? 'Nenhum resultado' : 'Inventário vazio'),
        h('p', { className: 'meta' }, total ? 'Ajuste a busca ou filtros.' : 'Abra um processo no SEI e clique em "Analisar este processo" ou "Extrair desta tela".')),
      ...achados.map(cartaoContrato),
    ].filter(Boolean));
  };
  const filtro = (k, nome, opcoes) => selectEl(opcoes, filtros[k], {
    onchange: (e) => { filtros[k] = e.target.value; desenhar(); }, attrs: { 'aria-label': nome },
  }, nome);
  const buscaInput = h('input', {
    type: 'search', placeholder: 'Buscar N° SEI, contrato, fornecedor, setor, doc...', value: filtros.busca,
    oninput: (e) => { filtros.busca = e.target.value; desenhar(); }, attrs: { 'aria-label': 'Buscar' },
  });
  const irParaProcessoDaBusca = () => {
    const q = filtros.busca.trim();
    const numDireto = /\d[\d.-]{4,30}\/\d{4}(?:-\d{1,2})?/.exec(q)?.[0];
    if (numDireto) return irPara('processo', numDireto);
    const achados = db.contratos.filter((c) => passaNosFiltros(c, alertas.get(c.id)?.codigo));
    const temFiltro = Boolean(q) || Object.entries(filtros).some(([k, v]) => k !== 'busca' && v) || achados.length === 1;
    const alvo = temFiltro && achados.find((c) => c.sei);
    if (alvo) return irPara('processo', alvo.sei);
    if (q.length >= 3 && q.length <= 60 && /\d/.test(q) && !/\s/.test(q)) return irPara('processo', q);
    avisar('aviso', 'Digite o nº SEI ou filtre um processo na busca para abrir no SEI.');
    buscaInput.focus?.();
    return undefined;
  };
  desenhar();
  return [
    procCard,
    h('div', { className: 'kpi-grid kpi-5' },
      kpiCard(total, 'Total', 'neutro', () => { filtros.status = ''; filtros.alerta = ''; render(); }),
      kpiCard(vigentes, 'Vigentes', 'verde', () => { filtros.status = 'Vigente'; filtros.alerta = ''; render(); }),
      kpiCard(emRenov, 'Renovação', 'amarelo', () => { filtros.status = 'Em renovação'; filtros.alerta = ''; render(); }),
      kpiCard(criticos, 'Críticos', criticos ? 'vermelho' : 'neutro', () => { filtros.status = ''; filtros.alerta = criticos ? 'D-30' : ''; render(); }),
      kpiCard(ultimoCiclo, '5º Ano', ultimoCiclo ? 'roxo' : 'neutro')),
    h('div', { className: 'filtros' },
      buscaInput,
      filtro('status', 'Status', STATUS),
      filtro('setor', 'Setor', unicos(db.contratos.map((c) => c.setor_responsavel))),
      filtro('gestor', 'Gestor', unicos(db.contratos.map((c) => c.gestor))),
      filtro('alerta', 'Alerta', unicos([...alertas.values()].map((a) => a.codigo))),
      filtro('modalidade', 'Modalidade', CFG.modalidades)),
    h('div', { className: 'barra' },
      botao('Ir ao processo da busca', irParaProcessoDaBusca, 'prim mini'),
      botao('Extrair desta tela', () => extrairTelaIndividual(), 'mini'),
      botao('+ Novo contrato', () => { fecharForm(); editando = 'novo'; render(); }, 'mini')),
    lista,
  ];
}

function lerFormulario(form) {
  const fd = new FormData(form);
  const v = (k) => String(fd.get(k) ?? '').trim();
  const dados = {};
  for (const { key } of CAMPOS_INVENTARIO) if (!['alerta', 'objeto_aditado'].includes(key)) dados[key] = v(key);
  for (const k of ['valor', 'vigencia_meses']) if (dados[k] !== '') dados[k] = Number(dados[k]);
  if (isValidCNPJ(dados.cnpj)) dados.cnpj = formatCNPJ(dados.cnpj);
  return dados;
}

function blocoDocumentosSei(c) {
  const docs = c.documentos_sei || [];
  if (!docs.length) return null;
  return secao(`Documentos do processo (${docs.length})`,
    ...docs.map((d) => h('div', { className: 'doc-sei-row' },
      h('div', { className: 'card-topo' },
        h('div', { className: 'doc-sei-titulo' },
          d.numero_sei ? pillSei(d.numero_sei, d.nome) : pilula('Tela SEI', 'neutro'),
          h('span', { className: 'doc-nome' }, d.nome || 'Documento')),
        d.categoria && pilula(d.categoria, /aditivo|prorroga/i.test(d.categoria) ? 'roxo' : 'azul')),
      d.campos?.length > 0 && h('div', { className: 'meta-pills' },
        ...d.campos.map((k) => pilula(k === 'vigencia' ? 'Vigência' : rotulo(k), 'neutro'))))));
}

function telaContrato(db) {
  const existente = editando === 'novo' ? null : db.contratos.find((x) => x.id === editando);
  if (editando !== 'novo' && !existente) { fecharForm(); return telaInventario(db); }
  const c = { ...(existente || novoContrato()), ...rascunho };
  const editadosSet = new Set(c.campos_editados || []);

  const form = h('form', {
    id: 'form-contrato',
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const dados = { ...rascunho, ...lerFormulario(form), id: existente?.id || c.id };
      const { erros, avisos } = validarContrato({ ...c, ...dados }, db.contratos);
      if (erros.length) { avisar('erro', erros.join(' ')); return; }
      const fd = new FormData(form);
      const ctx = { manual: true, usuario: await usuarioSei(), doc: String(fd.get('_doc') || '').trim(), motivo: String(fd.get('_motivo') || '') };
      await atualizar((d) => salvarContrato(d, dados, ctx));
      fecharForm();
      avisar(avisos.length ? 'aviso' : 'ok', avisos.length ? `Salvo. ${avisos.join(' ')}` : 'Contrato salvo.');
      await render();
    }),
  });

  const medidorVigencia = h('div', { className: 'medidor-vigencia' });
  const atualizarMedidor = () => {
    const lerVal = (nome) => form.elements?.[nome]?.value ?? c[nome] ?? '';
    const temp = {
      ...c,
      data_celebracao: lerVal('data_celebracao'),
      inicio_vigencia: lerVal('inicio_vigencia') || lerVal('data_celebracao'),
      vigencia_meses: Number(lerVal('vigencia_meses')) || CFG.vigencia.ciclo_meses,
      tipo_vigencia: lerVal('tipo_vigencia') || c.tipo_vigencia,
      termino_vigencia: lerVal('termino_vigencia'),
      status: lerVal('status') || c.status,
    };
    if (!temp.termino_vigencia && parseISO(temp.inicio_vigencia) && temp.vigencia_meses > 0) {
      temp.termino_vigencia = calcTermino(temp.inicio_vigencia, temp.vigencia_meses);
    }
    const a = calcAlerta(temp);
    const av = avaliarRenovacao(temp);
    const acum = vigenciaAcumulada(temp);
    const limite = CFG.vigencia.limite_meses;
    const ciclo = cicloAtual(temp);
    const cor = acum > limite ? 'vermelho' : av.regra === 'RN04' || av.regra === 'RN01' ? 'roxo' : acum >= limite * 0.8 ? 'amarelo' : 'verde';
      const termPrev = terminoEfetivo(temp);
      medidorVigencia.replaceChildren(...[
      h('div', { className: 'card-topo' },
        h('strong', {}, `Ciclo ${ciclo}/${CFG.vigencia.max_aditivos} · ${acum}/${limite}m`),
        a.codigo && h('span', { className: `badge ${a.semaforo}` }, a.codigo)),
      termPrev && h('div', { className: 'meta' }, `Término efetivo: ${formatBR(termPrev)}`),
      barraProgresso(Math.min(acum, limite), limite, cor),
      acum > limite && h('div', { className: 'msg erro' }, `${av.motivo || 'Acima do limite.'}`),
    ].filter(Boolean));
  };

  const cnpjPill = h('span', { className: 'pill-inline' });
  const atualizarCnpjPill = (val) => {
    const d = onlyDigits(val);
    if (!d) { cnpjPill.className = 'pill-inline'; cnpjPill.textContent = ''; return; }
    const ok = isValidCNPJ(d);
    cnpjPill.className = `pill pill-${ok ? 'verde' : 'vermelho'}`;
    cnpjPill.textContent = ok ? '✓ válido' : '✗ inválido';
  };
  atualizarCnpjPill(c.cnpj);

  const valorPill = h('span', { className: 'pill-inline meta' });
  const atualizarValorPill = (val) => {
    valorPill.textContent = val !== '' && val != null && Number.isFinite(Number(val)) ? ` ${fmtBRL(val)}` : '';
  };
  atualizarValorPill(c.valor);

  const controle = (k) => {
    const base = { name: k };
    if (k === 'status') return selectEl(STATUS, c[k], { ...base, onchange: atualizarMedidor }, null);
    if (k === 'tipo_vigencia') return selectEl(tiposVigencia(), c[k], { ...base, onchange: atualizarMedidor }, null);
    if (k === 'setor_responsavel') return sugestao(setoresSugeridos(db), c[k], base);
    if (k === 'modalidade') return sugestao(CFG.modalidades, c[k], { ...base, placeholder: 'ex.: Pregão Eletrônico 12/2026' });
    if (['objeto', 'observacoes'].includes(k)) return h('textarea', { ...base, value: c[k] || '' });
    if (DATAS.includes(k)) return h('input', { ...base, type: 'date', value: c[k] || '', oninput: atualizarMedidor, onchange: atualizarMedidor });
    if (k === 'valor') return h('input', { ...base, type: 'number', step: '0.01', min: 0, value: c[k] ?? '', oninput: (e) => atualizarValorPill(e.target.value) });
    if (k === 'vigencia_meses') return h('input', { ...base, type: 'number', min: 1, max: 600, value: c[k] ?? '', oninput: atualizarMedidor, onchange: atualizarMedidor });
    if (k === 'cnpj') return h('input', { ...base, type: 'text', value: c[k] || '', placeholder: '00.000.000/0001-00', oninput: (e) => atualizarCnpjPill(e.target.value) });
    return h('input', { ...base, type: 'text', value: c[k] || '' });
  };

  const extrasCampo = (f) => {
    const orig = c.origens_sei?.[f.key];
    const items = [];
    if (f.auditado) items.push(pilula('Auditado', 'azul'));
    if (editadosSet.has(f.key)) items.push(pilula('Manual', 'amarelo'));
    if (orig?.numero_sei) items.push(pillSei(orig.numero_sei, orig.nome));
    if (f.key === 'cnpj') items.push(cnpjPill);
    if (f.key === 'valor') items.push(valorPill);
    return items.length ? h('span', { className: 'inline-extras' }, ...items) : null;
  };

  const secoes = unicosNaOrdem(CAMPOS_INVENTARIO.map((f) => f.secao));
  for (const s of secoes) {
    form.append(h('h3', { className: 'secao' }, s));
    for (const f of CAMPOS_INVENTARIO.filter((x) => x.secao === s)) {
      if (f.key === 'alerta') {
        form.append(medidorVigencia);
      } else if (f.key === 'objeto_aditado') {
        form.append(h('div', { className: 'campo-readonly' },
          h('span', { className: 'campo-rotulo' }, rotulo(f.key)),
          h('p', { className: 'meta' }, textoAditados(c.objeto_aditado, ' | ') || 'Nenhum registro')));
      } else if (f.key === 'sei' || f.key === 'doc_designacao') {
        const inp = controle(f.key);
        const btn = botao('Abrir no SEI', () => (f.key === 'sei' ? irPara('processo', inp.value.trim()) : abrirDocumento(inp.value.trim())), 'mini');
        form.append(campo(`${rotulo(f.key)}${f.obrigatorio ? ' *' : ''}`, h('div', { className: 'input-acao' }, inp, btn), '', extrasCampo(f)));
      } else {
        form.append(campo(`${rotulo(f.key)}${f.obrigatorio ? ' *' : ''}`, controle(f.key), '', extrasCampo(f)));
      }
    }
  }
  atualizarMedidor();

  if (c.ultimo_recebimento_sei) {
    form.append(h('div', { className: 'passo-dica' }, h('strong', {}, 'Último recebimento SEI: '), textoRecebimento(c.ultimo_recebimento_sei)));
  }
  if (existente) {
    form.append(h('h3', { className: 'secao' }, 'Justificativa da alteração'),
      campo('N° SEI do documento que autoriza', h('input', { name: '_doc', placeholder: 'Ex.: 1234567' })),
      campo('Motivo (valor ou CNPJ)', selectEl(['Reajuste', 'Repactuação', 'Correção de cadastro', 'Alteração ou cisão da empresa', 'Outro'], '', { name: '_motivo' })));
  }
  form.append(h('div', { className: 'card-acoes form-rodape' },
    h('button', { className: 'btn prim', type: 'submit' }, 'Salvar'),
    botao('Cancelar', () => { fecharForm(); render(); }, ''),
    existente && botao('Excluir', () => confirmarExcluirContrato(existente), 'perigo')));

  return [
    h('div', { className: 'card-topo form-topo' },
      h('strong', {}, existente ? `Editar ${c.sei || c.numero_contrato || 'contrato'}` : 'Novo contrato'),
      h('div', { className: 'card-acoes' },
        botao('Extrair desta tela', () => extrairTelaIndividual(), 'mini'),
        botao('Analisar processo', () => analisarProcessoAberto(), 'prim mini'))),
    existente && botoesSei(existente.sei),
    form,
    existente && blocoDocumentosSei(existente),
    existente && blocoHistorico(existente),
  ];
}

function blocoHistorico(c) {
  const itens = (titulo, linhas) => linhas.length > 0 && secao(titulo, h('ul', { className: 'lista' }, ...linhas.map((l) => h('li', {}, l))));
  const mudanca = (k) => (x) => `${formatBR(x.em)}: ${fmtValorRevisao(k, x.de)} → ${fmtValorRevisao(k, x.para)}${x.motivo ? ` (${x.motivo})` : ''}${x.doc_sei ? ` · N° SEI ${x.doc_sei}` : ''}`;

  const formAditivo = (() => {
    const mesesInp = h('input', {
      name: 'meses', type: 'number', min: 1, max: 600, value: CFG.vigencia.ciclo_meses, required: true,
    });
    const f = h('form', {
      className: 'form-grid',
      onsubmit: tentar(async (e) => {
        e.preventDefault();
        const fd = new FormData(f);
        const v = (k) => String(fd.get(k) || '').trim();
        const res = aplicarAditivo(c, { numero: v('numero'), data: v('data'), meses: v('meses'), valor: v('valor'), resumo: v('resumo'), doc: v('doc') });
        if (!res.ok) { avisar('erro', comNorma(res)); return; }
        const ctx = { usuario: await usuarioSei(), doc: v('doc'), motivo: 'Termo aditivo' };
        await atualizar((d) => salvarContrato(d, res.contrato, ctx));
        avisar('ok', `Aditivo aplicado (${res.contrato.tipo_vigencia}). Novo término: ${formatBR(res.contrato.termino_vigencia)}.`);
        await render();
      }),
    },
    h('div', { className: 'dupla' },
      campo('Nº do TA', h('input', { name: 'numero', required: true, placeholder: 'Ex.: 01/2027' })),
      campo('Data de assinatura', h('input', { name: 'data', type: 'date', required: true })),
      campo('Meses', mesesInp),
      campo('Novo valor (opcional)', h('input', { name: 'valor', type: 'number', step: '0.01', min: 0 }))),
    campo('Resumo', h('input', { name: 'resumo' })),
    campo('N° SEI do TA', h('input', { name: 'doc' })),
    h('button', { className: 'btn prim mini', type: 'submit' }, 'Aplicar termo aditivo'));
    return f;
  })();

  const formTa = h('form', {
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const fd = new FormData(formTa);
      const reg = Object.fromEntries(['ta', 'data', 'resumo', 'doc'].map((k) => [k, String(fd.get(k)).trim()]));
      if (!reg.resumo) { avisar('erro', 'Descreva o que mudou no objeto.'); return; }
      await atualizar((d) => {
        const x = d.contratos.find((y) => y.id === c.id);
        x.objeto_aditado = [...(x.objeto_aditado || []), reg];
      });
      avisar('ok', 'Alteração de objeto registrada.');
      await render();
    }),
  },
  h('div', { className: 'dupla' }, campo('Nº do TA', h('input', { name: 'ta' })), campo('Data', h('input', { name: 'data', type: 'date' }))),
  campo('Resumo', h('input', { name: 'resumo' })),
  campo('N° SEI do documento', h('input', { name: 'doc' })),
  h('button', { className: 'btn mini', type: 'submit' }, 'Registrar'));

  return h('div', {},
    secao('Termo Aditivo (prorrogação)',
      h('details', {}, h('summary', { className: 'resumo-click' }, 'Registrar prorrogação (RN01/RN02/RN04)'), formAditivo)),
    secao('Alterações de objeto',
      h('ul', { className: 'lista' }, ...(c.objeto_aditado || []).map((a) => h('li', {}, textoAditados([a]), ' ', a.doc && pillSei(a.doc, a.resumo)))),
      h('details', {}, h('summary', { className: 'resumo-click' }, 'Registrar alteração de objeto'), formTa)),
    c.ciclos?.length > 0 && secao('Histórico de Termos Aditivos e Vigências',
      h('div', { className: 'ciclo-pills' }, ...(() => {
        const hojeHist = todayISO();
        const ordenados = ordenarCiclos(c.ciclos);
        const mapaSit = {
          vigente: ['Vigente', 'verde'],
          nova: ['Nova / Futura', 'azul'],
          anterior: ['Anterior / Vencida', 'vermelho'],
          sem_data: ['Sem data', 'neutro'],
        };
        return ordenados.map((x, idx) => {
          const { situacao, ehAtual } = classificarVigenciaItem(x, hojeHist, c.termino_vigencia);
          const [sitTxt, sitCor] = mapaSit[situacao] || mapaSit.sem_data;
          const prev = idx > 0 ? ordenados[idx - 1] : null;
          const temValor = x.valor !== '' && x.valor != null && Number.isFinite(Number(x.valor));
          const temPrevValor = prev && prev.valor !== '' && prev.valor != null && Number.isFinite(Number(prev.valor));
          const delta = temValor && temPrevValor ? Number(x.valor) - Number(prev.valor) : null;
          const titulo = x.ta || x.tipo || (x.ciclo === 0 ? 'Contrato Inicial' : `${x.ciclo}º Aditivo`);
          return h('div', { className: `card${ehAtual ? ' rev-atual' : ''}` },
            h('div', { className: 'card-topo' },
              h('strong', {}, titulo),
              h('div', { className: 'topo-badges' },
                pilula(sitTxt, sitCor),
                ehAtual && pilula('Vencimento atual', 'roxo'))),
            h('div', { className: 'meta' },
              `${x.inicio ? formatBR(x.inicio) : '?'} a ${x.termino ? formatBR(x.termino) : '?'}${x.meses ? ` (${x.meses}m)` : ''}${x.data_assinatura ? ` · Assinado ${formatBR(x.data_assinatura)}` : ''}`),
            h('div', { className: 'meta-pills' },
              temValor && pilula(fmtBRL(x.valor), 'neutro'),
              delta !== null && delta !== 0 && pilula(`${delta > 0 ? '+' : ''}${fmtBRL(delta)} vs anterior`, delta > 0 ? 'amarelo' : 'verde'),
              x.doc && pillSei(x.doc, x.nome_doc || x.ta || 'Termo Aditivo')),
            x.termino && !ehAtual && h('div', { className: 'card-acoes' },
              botao('Usar como vencimento atual', tentar(async () => {
                const novoDados = {
                  id: c.id,
                  termino_vigencia: x.termino,
                  ...(x.inicio ? { inicio_vigencia: x.inicio } : {}),
                  ...(x.meses ? { vigencia_meses: Number(x.meses) } : {}),
                  ...(temValor ? { valor: Number(x.valor) } : {}),
                };
                const numAd = Number(/^(\d+)/.exec(x.ta || '')?.[1] || x.ciclo || 0);
                if (numAd > 0 && numAd <= CFG.vigencia.max_aditivos) novoDados.tipo_vigencia = tiposVigencia()[numAd];
                else if (/inicial/i.test(x.tipo || '')) novoDados.tipo_vigencia = tiposVigencia()[0];
                const ctx = { manual: true, usuario: await usuarioSei(), doc: x.doc || '', motivo: `Vigência selecionada do histórico (${titulo})` };
                await atualizar((d) => salvarContrato(d, novoDados, ctx));
                avisar('ok', `Vencimento atualizado para ${formatBR(x.termino)}.`);
                await render();
              }), 'mini')));
        });
      })())),
    itens('Histórico de valor', (c.historico_valor || []).map(mudanca('valor'))),
    itens('Histórico de CNPJ', (c.historico_cnpj || []).map(mudanca('cnpj'))),
    c.log_auditoria.length > 0 && secao('Trilha de auditoria (imutável)',
      h('div', { className: 'timeline' },
        ...c.log_auditoria.toReversed().map((l) => h('div', { className: 'audit-row' },
          h('div', { className: 'card-topo' },
            h('strong', {}, rotulo(l.campo)),
            l.doc_sei && pillSei(l.doc_sei, 'Documento autorizador')),
          h('div', {}, `${l.anterior || '—'} → ${l.novo || '—'}`),
          h('div', { className: 'meta' }, `${l.usuario} · ${new Date(l.em).toLocaleString('pt-BR')}`))))));
}

// ---- Settings --------------------------------------------------------------------------------------

const gravarSetor = (sigla, novo) => atualizar((d) => {
  const outros = d.config.setores.filter((s) => s.sigla !== sigla);
  if (novo && outros.some((s) => semAcento(s.sigla) === semAcento(novo.sigla))) throw new Error(`O setor ${novo.sigla} já está cadastrado.`);
  d.config.setores = novo ? [...outros, novo].sort((a, b) => a.sigla.localeCompare(b.sigla, 'pt-BR')) : outros;
});

function formSetor(s, unidade) {
  const form = h('form', {
    className: 'card form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const novo = lerSetor({ ...Object.fromEntries(['sigla', 'nome', 'termos', 'email'].map((k) => [k, fd.get(k)])), avisos: fd.has('avisos') });
      await gravarSetor(s?.sigla, novo);
      setorEditado = null;
      avisar('ok', `Setor ${novo.sigla} salvo.`);
      await render();
      document.getElementById('setor-sigla')?.focus();
    }),
  },
  h('strong', {}, s ? `Editar ${s.sigla}` : 'Adicionar setor'),
  campo('Sigla *', h('input', { id: 'setor-sigla', name: 'sigla', value: s?.sigla || '', maxLength: 60, required: true, placeholder: 'ex.: CONTRATOS' })),
  !s && unidade && !CFG.setores.some((x) => semAcento(x.sigla) === semAcento(unidade))
    && botao(`Usar minha unidade: ${unidade}`, () => { form.elements.sigla.value = unidade; }),
  campo('Nome completo', h('input', { name: 'nome', value: s?.nome || '', maxLength: 200 })),
  campo('Termos de busca (vírgula)', h('input', { name: 'termos', value: s?.termos.join(', ') || '' })),
  campo('E-mail', h('input', { name: 'email', type: 'email', value: s?.email || '' })),
  h('label', { className: 'check-row' }, h('input', { type: 'checkbox', name: 'avisos', checked: !!s?.avisos }), h('span', {}, 'Receber todos os alertas')),
  h('div', { className: 'card-acoes' },
    h('button', { className: 'btn prim mini', type: 'submit' }, s ? 'Salvar setor' : 'Adicionar'),
    s && botao('Cancelar', () => { setorEditado = null; render(); })));
  return form;
}

async function telaAjustes(db) {
  const unidade = (await sessao('sessaoSei'))?.unidade || '';
  const { setores, vigencia: v, extracao = { intervalo_ms: 1500, escopo_padrao: 'relevantes', abrir_pastas: true } } = CFG;

  const formExtracao = h('form', {
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const fd = new FormData(formExtracao);
      const novoEx = {
        auto_entrar: false,
        intervalo_ms: Number(fd.get('intervalo_ms')) || 1500,
        escopo_padrao: String(fd.get('escopo_padrao') || 'relevantes'),
        abrir_pastas: fd.has('abrir_pastas'),
      };
      escopoAnalise = novoEx.escopo_padrao;
      expandirPastasOpt = novoEx.abrir_pastas;
      await atualizar((d) => { d.config = sanearAjustes({ ...d.config, extracao: novoEx }); });
      avisar('ok', 'Configuração de leitura salva.');
      await render();
    }),
  },
  campo('Escopo padrão', h('select', { name: 'escopo_padrao' },
    h('option', { value: 'relevantes', selected: extracao.escopo_padrao !== 'todos' }, 'Contratos, Aditivos, Vigência e DDO'),
    h('option', { value: 'todos', selected: extracao.escopo_padrao === 'todos' }, 'Todos os documentos'))),
  h('label', { className: 'check-row' },
    h('input', { type: 'checkbox', name: 'abrir_pastas', checked: extracao.abrir_pastas !== false }),
    h('span', {}, 'Expandir pastas fechadas do processo aberto')),
  campo('Intervalo entre documentos (ms)', h('input', { name: 'intervalo_ms', type: 'number', min: 800, max: 10000, value: extracao.intervalo_ms, required: true })),
  h('div', { className: 'card-acoes' }, h('button', { className: 'btn prim mini', type: 'submit' }, 'Salvar leitura')));

  const formula = h('div', { className: 'msg info' });
  const atualizarFormula = () => {
    const ciclo = Number(limites.elements?.ciclo_meses?.value ?? v.ciclo_meses);
    const maxAd = Number(limites.elements?.max_aditivos?.value ?? v.max_aditivos);
    const lim = Number(limites.elements?.limite_meses?.value ?? v.limite_meses);
    formula.textContent = `1 ciclo de ${ciclo}m + até ${maxAd} renovação(ões) = até ${Math.min(lim, ciclo * (maxAd + 1))}m (teto: ${lim}m).`;
  };
  const numero = (k, nome, min, max) => campo(nome, h('input', {
    name: k, type: 'number', min, max, value: v[k], required: true,
    oninput: atualizarFormula, onchange: atualizarFormula,
  }));
  const limites = h('form', {
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const vigencia = Object.fromEntries([...new FormData(limites)].map(([k, x]) => [k, Number(x)]));
      await atualizar((d) => { d.config = sanearAjustes({ ...d.config, vigencia }); });
      avisar('ok', 'Limites salvos.');
      await render();
    }),
  },
  formula,
  h('div', { className: 'dupla' },
    numero('limite_meses', 'Limite total (meses)', 1, 600), numero('ciclo_meses', 'Cada ciclo (meses)', 1, 600),
    numero('max_aditivos', 'Máximo de renovações', 0, 50)),
  h('div', { className: 'card-acoes' }, h('button', { className: 'btn prim mini', type: 'submit' }, 'Salvar limites')));
  atualizarFormula();

  const exportarSetores = () => {
    if (setores.some((s) => s.email) && !confirm('O arquivo JSON de setores contém e-mails e não é criptografado. Exportar mesmo assim?')) return;
    baixar(`acdc-setores-${todayISO()}.json`, JSON.stringify({ versao: 1, setores }, null, 2), 'application/json');
  };

  const importarSetores = escolherArquivo(256 * 1024, tentar(async (erro, dados) => {
    if (erro) throw erro;
    const brutos = Array.isArray(dados?.setores) ? dados.setores : Array.isArray(dados?.config?.setores) ? dados.config.setores : null;
    if (!brutos) throw new Error('Arquivo JSON de setores inválido (esperada a lista "setores").');
    const validados = sanearAjustes({ setores: brutos }).setores;
    if (!validados.length) throw new Error('Nenhum setor válido encontrado no arquivo.');
    if (!confirm(`Importar ${validados.length} setor(es)? Siglas já cadastradas serão mantidas.`)) return;
    await atualizar((d) => {
      const lista = [...d.config.setores];
      for (const s of validados) {
        if (!lista.some((x) => semAcento(x.sigla) === semAcento(s.sigla))) lista.push(s);
      }
      d.config = sanearAjustes({ ...d.config, setores: lista.sort((a, b) => a.sigla.localeCompare(b.sigla, 'pt-BR')) });
    });
    avisar('ok', `${validados.length} setor(es) processado(s) localmente.`);
    await render();
  }));

  return [
    secao('Leitura segura (somente no processo aberto)', formExtracao),
    secao('Setores',
      h('p', { className: 'meta' }, 'Nenhum setor vem pré-carregado. Cadastre manualmente, use sua unidade do SEI ou importe um JSON local.'),
      h('div', { className: 'card-acoes' },
        botao('Importar setores (.json)', () => importarSetores.click(), 'mini'),
        botao('Exportar setores (.json)', exportarSetores, 'mini', { disabled: !setores.length }),
        importarSetores),
      ...setores.map((s) => (s.sigla === setorEditado ? formSetor(s) : h('div', { className: 'card' },
        h('div', { className: 'card-topo' },
          h('strong', {}, s.sigla),
          s.avisos && pilula('Todos os alertas', 'azul')),
        s.nome && h('div', { className: 'meta' }, s.nome),
        s.termos.length > 0 && h('div', { className: 'meta' }, `Termos: ${s.termos.join(', ')}`),
        s.email && h('div', { className: 'meta' }, s.email),
        h('div', { className: 'card-acoes' },
          botao('Editar', () => { setorEditado = s.sigla; render(); }),
          botao('Remover', tentar(async () => {
            const usos = db.contratos.filter((c) => c.setor_responsavel === s.sigla).length;
            if (!confirm(`Remover o setor ${s.sigla}?${usos ? ` ${usos} contrato(s) continuam com esse nome no cadastro.` : ''}`)) return;
            await gravarSetor(s.sigla, null);
            await render();
          }), 'mini perigo'))))),
      !setorEditado && formSetor(null, unidade)),
    secao('Limites de vigência (RN01 / RN02)', limites),
  ];
}

// ---- Data and privacy ------------------------------------------------------------------------------

async function telaDados(db) {
  const hoje = todayISO();
  const sei = await lerItem('sei');
  const planilhas = [{ nome: 'Inventário', arquivo: 'inventario', linhas: linhasInventario(db.contratos) }];
  const baixarBackup = () => baixar(`acdc-backup-${hoje}.json`, JSON.stringify(db, null, 2), 'application/json');

  const importarBackup = escolherArquivo(50e6, tentar(async (erro, dados) => {
    if (erro) throw erro;
    const novo = sanearBanco(dados);
    if (!confirm(`O backup tem ${novo.contratos.length} contrato(s). Registros iguais serão atualizados; a trilha de auditoria e setores existentes ficam. Importar?`)) return;
    await atualizar((d) => mesclarBanco(d, novo));
    avisar('ok', 'Backup importado.');
    await render();
  }));

  const desvincularSei = tentar(async () => {
    if (!confirm('Desvincular o endereço do SEI reconhecido e limpar os dados temporários da sessão?')) return;
    const abas = Array.isArray(await sessao('abasSei')) ? await sessao('abasSei') : [];
    await navigator.locks.request('acdc-sei-host', async () => {
      await gravarItem('sei', undefined);
    });
    for (const tabId of abas) chrome.tabs.sendMessage(tabId, { tipo: 'DESVINCULAR' }).catch(() => {});
    await chrome.storage.session.clear();
    avisar('ok', 'Endereço do SEI desvinculado. Recarregue o SEI quando quiser reconectar.');
    await render();
  });

  return [
    secao('Exportar Inventário (22 campos)',
      h('p', { className: 'meta' }, `${db.contratos.length} contrato(s)`),
      h('div', { className: 'msg aviso' }, 'Arquivos .xlsx, .csv e .json exportados não são criptografados e podem conter dados pessoais (gestores, fiscais, fornecedores PF e usuários SEI).'),
      h('div', { className: 'card-acoes' },
        botao('Baixar Excel (.xlsx)', () => baixar(`acdc-${hoje}.xlsx`, gerarXlsx(planilhas)), 'prim'),
        botao('Inventário (.csv)', () => baixar(`acdc-inventario-${hoje}.csv`, paraCSV(planilhas[0].linhas)), ''))),
    secao('Backup JSON',
      h('div', { className: 'card-acoes' },
        botao('Baixar backup', baixarBackup, ''),
        botao('Importar backup', () => importarBackup.click(), ''),
        importarBackup)),
    secao('Privacidade e LGPD',
      h('div', { className: 'meta-pills' },
        pilula('100% Local (IndexedDB)', 'verde'),
        pilula('Zero servidor externo', 'azul'),
        pilula('Zero gravação sem confirmação', 'verde')),
      h('ul', { className: 'lista meta' },
        h('li', {}, 'IndexedDB (local, até você apagar): contratos, gestor, fiscal, fornecedor (PF/PJ), usuário SEI na trilha de auditoria, nomes de documentos SEI e setores. Trechos brutos de documentos não são salvos.'),
        h('li', {}, 'Sessão em RAM (apagada ao fechar o navegador): usuário/unidade atuais do SEI e resumo da lista de processos.'),
        h('li', {}, 'Saídas iniciadas por você: planilhas, backups, e-mails via mailto: e cópia para área de transferência.')),
      h('p', { className: 'meta' }, `Endereço SEI reconhecido: ${sei?.host || 'Nenhum reconhecido'}`),
      sei?.host && h('div', { className: 'card-acoes' },
        botao('Desvincular endereço SEI', desvincularSei, 'mini'))),
    secao('Apagar dados',
      botao('Apagar todos os dados', tentar(async () => {
        if (!confirm('Apagar TUDO: contratos, trilha de auditoria, setores e endereço do SEI?\n\nNão há como desfazer.')) return;
        await apagarTudo();
        location.reload();
      }), 'perigo')),
  ];
}

// ---- Rendering -------------------------------------------------------------------------------------

function atualizarBadgesAbas(db) {
  const contagens = {
    alertas: listarPendencias(db).length,
    inventario: db.contratos.length,
  };
  for (const b of document.querySelectorAll('#abas button')) {
    const badge = b.querySelector?.('.tab-badge');
    if (!badge) continue;
    const n = contagens[b.dataset.aba] || 0;
    badge.hidden = !n;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.className = `tab-badge${b.dataset.aba === 'alertas' && n > 0 ? ' tab-badge-alerta' : ''}`;
  }
}

const telas = { alertas: telaAlertas, inventario: telaInventario, dados: telaDados, ajustes: telaAjustes };

let desenho = 0;
async function render() {
  const vez = ++desenho;
  const aba = abaAtual;
  const db = await carregar();
  if (CFG.extracao?.escopo_padrao && !varrendo && !revisao) escopoAnalise = CFG.extracao.escopo_padrao;
  if (typeof CFG.extracao?.abrir_pastas === 'boolean' && !varrendo && !revisao) expandirPastasOpt = CFG.extracao.abrir_pastas;
  const els = [await telas[aba](db)].flat().filter(Boolean);
  if (vez !== desenho) return;
  const focaveis = () => [...conteudo.querySelectorAll('input, select, textarea, button, summary')];
  const foco = conteudo.dataset.aba === aba ? focaveis().indexOf(document.activeElement) : -1;
  const abertos = conteudo.dataset.aba === aba ? [...conteudo.querySelectorAll('details')].map((d) => d.open) : [];
  sujo = false;
  conteudo.dataset.aba = aba;
  conteudo.replaceChildren(...els);
  conteudo.querySelectorAll('details').forEach((d, i) => { if (abertos[i]) d.open = true; });
  if (foco >= 0) focaveis()[foco]?.focus({ preventScroll: true });
  for (const b of document.querySelectorAll('#abas button')) {
    b.classList.toggle('ativa', b.dataset.aba === aba);
    b.setAttribute('aria-current', b.dataset.aba === aba ? 'page' : 'false');
  }
  atualizarBadgesAbas(db);
  renderProgresso();
}

async function mostrarSessao() {
  const { sessaoSei: s, hostNovo } = await chrome.storage.session.get(['sessaoSei', 'hostNovo']);
  document.getElementById('sessao').textContent = s?.usuario ? [s.usuario, s.unidade].filter(Boolean).join(' · ') : 'Abra o SEI';
  if (!hostNovo) return;
  document.getElementById('aviso').replaceChildren(h('div', { className: 'msg aviso' },
    `Outro endereço parece ser um SEI: ${hostNovo}. Só aceite se for o da sua instituição.`,
    h('div', { className: 'card-acoes' },
      botao('Usar este endereço', tentar(async () => {
        if (!hostSeiValido(hostNovo)) throw new Error('Endereço SEI inválido.');
        await navigator.locks.request('acdc-sei-host', async () => {
          await chrome.storage.session.clear();
          await gravarItem('sei', { host: hostNovo });
        });
        avisar('ok', 'Endereço trocado. Recarregue a página do SEI.');
        await render();
      })),
      botao('Ignorar', async () => {
        await chrome.storage.session.remove('hostNovo');
        document.getElementById('aviso').replaceChildren();
      }))));
}

async function atenderPedidoExtracao() {
  const p = await sessao('pedidoExtracao');
  if (!p) return;
  await chrome.storage.session.remove('pedidoExtracao');
  if (Date.now() - p.em >= 30_000) return;
  if (p.modo === 'tela') await extrairTelaIndividual(p.tabId);
  else await analisarProcessoAberto(p.tabId);
}

document.getElementById('abas').addEventListener('click', (e) => {
  const aba = e.target.closest?.('[data-aba]')?.dataset?.aba || e.target.dataset?.aba;
  if (!aba || !Object.hasOwn(telas, aba)) return;
  if (editando && sujo && !confirm('Há alterações não salvas neste contrato. Sair sem salvar?')) return;
  if (revisao && !confirm('Descartar a revisão da extração atual sem salvar?')) return;
  revisao = null;
  fecharForm();
  trocarAba(aba);
});
conteudo.addEventListener('input', () => { sujo = true; });

const atualizarTela = () => { if (!sujo && !editando && !revisao && !['dados', 'ajustes'].includes(abaAtual)) render(); };
onMudanca(atualizarTela);
chrome.storage.onChanged.addListener((m, area) => {
  if (area === 'session') {
    if (m.sessaoSei || m.hostNovo) mostrarSessao();
    if (m.pedidoExtracao?.newValue) atenderPedidoExtracao();
    if (m.processoAberto) atualizarTela();
    if (m.processos) atualizarTela();
  }
});

(async () => {
  await render();
  await mostrarSessao();
  await atenderPedidoExtracao();
})();
