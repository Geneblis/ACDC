// Side panel UI for AC/DC (Cooper!). Plain ES modules, no build step.

import {
  carregar, atualizar, apagarTudo, gravarItem, lerItem, onMudanca,
} from '../lib/storage.js';
import { sanearBanco, mesclarBanco } from '../lib/banco.js';
import { CFG, lerSetor, sanearAjustes } from '../lib/config.js';
import {
  STATUS, DOC_STATUS, CAMPOS_INVENTARIO, PAPEIS_CONTATO, tiposVigencia, rotulo,
} from '../lib/constants.js';
import {
  calcAlerta, listarPendencias, avaliarRenovacao, podeMarcarPasso, podeConcluirEtapa, docVencido, cicloAtual, vigenciaAcumulada,
} from '../lib/rulesEngine.js';
import {
  novoContrato, validarContrato, salvarContrato, aplicarAditivo, camposFaltantes, novaFilaA, novaFilaB, filaADoContrato,
  promoverFilaA, podeConcluirRenovacao, progresso, tratarDocumento, lerNaturezas, textoNaturezas, textoAditados, textoContatos,
} from '../lib/contratos.js';
import {
  linhasInventario, linhasFilaA, linhasFilaB, paraCSV, baixar, montarEmail, mailtoUrl,
} from '../lib/exportar.js';
import { gerarXlsx } from '../lib/xlsx.js';
import { formatBR, todayISO } from '../lib/dates.js';
import { formatCNPJ, isValidCNPJ, onlyDigits } from '../lib/cnpj.js';
import { extrairCamposContrato, extrairValidade, textoRecebimento } from '../lib/extractors.js';
import { textoDoPdf } from '../lib/pdf.js';
import { descrever, ehNovo, vistosVazio } from '../lib/novos.js';
import { reconhecerSetor, semAcento, textoDoSetor } from '../lib/setores.js';
import {
  h, botao, campo, selectEl, sugestao, secao, escolherArquivo,
} from './ui.js';

const conteudo = document.getElementById('conteudo');
const filtros = { busca: '', status: '', setor: '', gestor: '', alerta: '', modalidade: '' };
let abaAtual = 'alertas';
let editando = null; // null = list, 'novo' = new, id = edit
let rascunho = {}; // typed or extracted values not saved yet
let extracao = null; // { campos: { chave: { valor, trecho } } }
let expandido = null; // open queue record
let mostrarTodos = false;
let sujo = false; // the user is typing: do not redraw because of background changes

const sessao = async (k) => (await chrome.storage.session.get(k))[k];
const usuarioSei = async () => (await sessao('sessaoSei'))?.usuario || 'desconhecido';
const comNorma = (r) => [r.motivo, r.norma].filter(Boolean).join(' ');

let timerAviso;
function avisar(tipo, texto) {
  const caixa = document.getElementById('aviso');
  caixa.replaceChildren(h('div', { className: `msg ${tipo}` }, texto));
  clearTimeout(timerAviso);
  if (tipo === 'ok') timerAviso = setTimeout(() => caixa.replaceChildren(), 6000);
}

// Runs an action and shows any failure instead of losing it.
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
  extracao = null;
}

function abrirContrato(id) {
  fecharForm();
  editando = id;
  return trocarAba('inventario');
}

// ---- SEI: navigation (RF03) and reading of the open screen (RF03.6) --------------------------------

const irPara = tentar(async (destino, numero) => {
  const processos = await sessao('processos') || [];
  const naoLido = processos.find((p) => p.vermelho && onlyDigits(p.numero) === onlyDigits(numero));
  if (naoLido && !confirm('Este processo ainda não foi aberto pela unidade. Abrir registra o recebimento no SEI em seu nome. Abrir agora?')) return;
  const r = await chrome.runtime.sendMessage({ tipo: 'NAVEGAR', destino, numero });
  if (!r?.ok) avisar('erro', r?.erro || 'Não foi possível navegar no SEI.');
  else if (r.aviso) avisar('aviso', r.aviso);
});

function botoesSei(numero) {
  const props = numero ? {} : { disabled: true, title: 'Informe o nº SEI no cadastro para habilitar.' };
  return h('div', { className: 'card-acoes' },
    botao('Abrir processo', () => irPara('processo', numero), 'mini', props),
    botao('Andamentos', () => irPara('andamentos', numero), 'mini', props),
    botao('Dados do processo', () => irPara('dados', numero), 'mini', props),
    botao('Contrato / último aditivo', () => irPara('contrato', numero), 'mini', props));
}

// Document reference: SEI number (always works) or an address of the recognized SEI.
const abrirDocumento = tentar(async (ref) => {
  const valor = String(ref || '').trim();
  if (/^https:/i.test(valor)) {
    const sei = await lerItem('sei');
    if (!URL.canParse(valor) || new URL(valor).host !== sei?.host) throw new Error('O link não é do SEI reconhecido. Use o nº do documento.');
    await chrome.tabs.create({ url: valor });
    return;
  }
  const numero = /\((\d{4,})\)\s*$/.exec(valor)?.[1] || /^[\d.\-/]{4,}$/.exec(valor)?.[0];
  if (!numero) throw new Error('Informe o nº do documento no SEI.');
  await irPara('documento', numero);
});

const botaoDocumento = (ref) => botao('Abrir no SEI', () => abrirDocumento(ref), 'mini', { disabled: !ref });

async function lerTelaSei(tabId) {
  const [ativa] = await chrome.tabs.query({ active: true, currentWindow: true });
  for (const id of new Set([tabId, ativa?.id, await sessao('abaSei')])) {
    if (!id) continue;
    const r = await chrome.tabs.sendMessage(id, { tipo: 'LER_TELA' }).catch(() => null);
    if (!r?.ok) continue;
    if (r.erroPdf) throw new Error(r.erroPdf);
    if (!r.pdf) return r;
    avisar('aviso', 'Lendo o PDF...');
    const texto = await textoDoPdf(r.pdf).catch(() => { throw new Error('Não foi possível ler este PDF.'); });
    if (texto.length < 20) throw new Error('Este PDF é uma imagem digitalizada, sem texto para ler. Preencha os campos manualmente.');
    return { ...r, texto };
  }
  throw new Error('Abra no SEI a tela que deseja ler e tente de novo.');
}

const extrairDaTela = tentar(async (tabId) => {
  const tela = await lerTelaSei(tabId);
  const campos = extrairCamposContrato(tela.texto);
  if (tela.numero) campos.sei = { valor: tela.numero, trecho: 'Número do processo aberto no SEI.' };
  const setor = reconhecerSetor(tela.texto);
  if (setor) campos.setor_responsavel = { valor: setor.sigla, trecho: `"${setor.sigla}" ou um termo desse setor aparece no texto.` };
  if (!Object.keys(campos).length) throw new Error('Nenhum campo de contrato foi encontrado nesta tela.');
  if (!editando) {
    const db = await carregar();
    const existente = tela.numero && db.contratos.find((c) => onlyDigits(c.sei) === onlyDigits(tela.numero));
    editando = existente?.id || 'novo';
  } else {
    const aberto = editando !== 'novo' && (await carregar()).contratos.find((c) => c.id === editando);
    if (aberto?.sei && tela.numero && onlyDigits(aberto.sei) !== onlyDigits(tela.numero)) {
      throw new Error(`A tela do SEI é de outro processo (${tela.numero}). Feche este contrato ou abra o processo certo.`);
    }
    guardarRascunho();
  }
  extracao = { campos };
  avisar('ok', 'Confira os valores encontrados antes de usar.');
  await trocarAba('inventario');
  scrollTo(0, 0);
});

// ---- Alerts (RF02.2) -------------------------------------------------------------------------------

const NOMES_ALERTA = { DOC_VENCIDO: 'DOCUMENTO VENCIDO', DOC_PENDENTE: 'DOCUMENTOS PENDENTES', NOVO_DOC: 'NOVO DOCUMENTO' };

async function telaAlertas(db) {
  const itens = listarPendencias(db);
  const processos = await listarNovos();
  const novos = processos.filter((p) => p.relacionado).length;
  return [
    novos > 0 && h('div', { className: 'card g0' },
      h('strong', {}, `${novos} processo(s) de contrato que você ainda não abriu`),
      h('div', { className: 'card-acoes' }, botao('Ver novos', () => trocarAba('novos')))),
    h('p', { className: itens.length ? 'meta' : 'vazio' }, itens.length ? `${itens.length} pendência(s), da mais grave para a menos grave.` : 'Nenhuma pendência no momento.'),
    ...itens.map((i) => {
      const c = db.contratos.find((x) => x.id === i.contrato_id) || {};
      const email = montarEmail(i, c);
      const prazo = i.dias == null ? '' : i.dias < 0 ? `${-i.dias}d em atraso` : `${i.dias}d restante(s)`;
      return h('div', { className: `card g${i.gravidade}` },
        h('div', { className: 'card-topo' },
          h('strong', {}, `${NOMES_ALERTA[i.tipo] || i.tipo} · ${i.numero_contrato || c.sei || '—'}`),
          h('span', { className: 'meta' }, prazo)),
        h('div', {}, i.fornecedor),
        i.doc_nome && h('div', { className: 'meta' }, i.doc_nome),
        i.ultimoCiclo && h('div', { className: 'meta' }, CFG.normas.RN04),
        h('div', { className: 'card-acoes' },
          botao('Abrir contrato', () => abrirContrato(c.id)),
          i.fila_id && botao('Abrir renovação', () => { expandido = i.fila_id; trocarAba('filaB'); }),
          i.ultimoCiclo && botao('Planejar nova contratação', () => planejarNova(c)),
          i.tipo === 'NOVO_DOC' && botaoDocumento(i.doc_nome),
          i.tipo === 'NOVO_DOC' && botao('Já registrei', tentar(async () => {
            await atualizar((d) => { tratarDocumento(d.contratos.find((x) => x.id === c.id), i.doc_id); });
            render();
          })),
          i.doc_link && botaoDocumento(i.doc_link),
          h('a', { className: 'btn mini', href: mailtoUrl(email), target: '_blank' }, 'Gerar e-mail'),
          botao('Copiar texto', tentar(async () => {
            await navigator.clipboard.writeText(`Para: ${email.para.join('; ')}\nAssunto: ${email.assunto}\n\n${email.corpo}`);
            avisar('ok', 'Texto do alerta copiado.');
          }))),
        botoesSei(c.sei));
    }),
  ];
}

// ---- New processes ---------------------------------------------------------------------------------

async function listarNovos() {
  const vistos = await lerItem('vistos') || vistosVazio();
  return (await sessao('processos') || []).filter((p) => ehNovo(p, vistos)).map(descrever);
}

async function telaNovos(db) {
  const todos = await listarNovos();
  const lista = todos.filter((p) => mostrarTodos || p.relacionado).sort((a, b) => b.vermelho - a.vermelho);
  const leu = (await sessao('processos'))?.length;
  return [
    h('p', { className: 'meta' }, 'Processos do "Controle de Processos" que você ainda não abriu. A lista é lida quando você visita essa tela no SEI.'),
    h('label', { className: 'check-row' },
      h('input', { type: 'checkbox', checked: mostrarTodos, onchange: (e) => { mostrarTodos = e.target.checked; render(); } }),
      h('span', {}, `Mostrar também os que não parecem de contrato (${todos.filter((p) => !p.relacionado).length})`)),
    !lista.length && h('p', { className: 'vazio' }, leu ? 'Nenhum processo novo.' : 'Abra o "Controle de Processos" no SEI para começar.'),
    ...lista.map((p) => h('div', { className: `card ${p.vermelho ? 'g0' : 'g4'}` },
      h('div', { className: 'card-topo' },
        h('strong', {}, p.numero),
        h('span', { className: 'meta' }, p.vermelho ? 'Ninguém da unidade abriu' : 'Você ainda não abriu')),
      h('div', {}, p.especificacao || 'Sem especificação'),
      h('div', { className: 'meta' }, [p.tipo, p.setor && `Setor: ${p.setor}`].filter(Boolean).join(' · ')),
      h('div', { className: 'card-acoes' },
        botao('Abrir no SEI', () => irPara('processo', p.numero), 'prim mini'),
        !db.filaA.some((r) => onlyDigits(r.sei) === onlyDigits(p.numero)) && botao('Pôr na Fila A', tentar(async () => {
          const reg = novaFilaA({ sei: p.numero, objeto: p.especificacao, setor_responsavel: p.setor });
          await atualizar((d) => { d.filaA.push(reg); });
          expandido = reg.id;
          await trocarAba('filaA');
        })),
        botao('Marcar como analisado', tentar(async () => {
          await navigator.locks.request('acdc-vistos', async () => {
            const vistos = await lerItem('vistos') || vistosVazio();
            vistos.ids[p.id] = { em: Date.now(), analisado: true };
            await gravarItem('vistos', vistos);
          });
          render();
        }))))),
  ];
}

// ---- Inventory (RF05) ------------------------------------------------------------------------------

const unicos = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
const setoresSugeridos = (db) => unicos([
  ...CFG.setores.map((s) => s.sigla),
  ...db.contratos.map((c) => c.setor_responsavel), ...db.filaA.map((r) => r.setor_responsavel)]);

const planejarNova = tentar(async (c) => {
  const db = await carregar();
  const aberto = db.filaA.find((r) => r.origem_contrato_id === c.id && !r.promovido_contrato_id);
  const reg = aberto || filaADoContrato(c);
  if (!aberto) await atualizar((d) => { d.filaA.push(reg); });
  expandido = reg.id;
  avisar('ok', aberto ? 'O planejamento já estava na Fila A.' : 'Planejamento de nova contratação aberto na Fila A.');
  await trocarAba('filaA');
});

const iniciarRenovacao = tentar(async (c) => {
  const db = await carregar();
  const existente = db.filaB.find((r) => r.contrato_id === c.id && r.status === 'Em andamento');
  const reg = existente || novaFilaB(c.id);
  if (!existente) await atualizar((d) => { d.filaB.push(reg); });
  expandido = reg.id;
  await trocarAba('filaB');
});

function passaNosFiltros(c, codigo) {
  if (filtros.status && c.status !== filtros.status) return false;
  if (filtros.setor && c.setor_responsavel !== filtros.setor) return false;
  if (filtros.gestor && c.gestor !== filtros.gestor) return false;
  if (filtros.modalidade && !semAcento(c.modalidade).startsWith(semAcento(filtros.modalidade))) return false;
  if (filtros.alerta && codigo !== filtros.alerta) return false;
  const texto = semAcento([
    c.numero_contrato, c.numero_processo, c.sei, onlyDigits(c.sei), c.fornecedor, c.cnpj, onlyDigits(c.cnpj), c.objeto, c.gestor, c.fiscal,
    c.observacoes, c.modalidade, c.status, textoDoSetor(c.setor_responsavel), textoNaturezas(c.naturezas_despesa),
  ].join(' '));
  return semAcento(filtros.busca).split(/\s+/).every((p) => texto.includes(p));
}

function cartaoContrato(c) {
  const al = calcAlerta(c);
  const av = avaliarRenovacao(c);
  const faltam = camposFaltantes(c);
  const semRenovacao = ['RN01', 'RN04'].includes(av.regra);
  return h('div', { className: `card sem-${al.semaforo}` },
    h('div', { className: 'card-topo' },
      h('strong', {}, c.numero_contrato || c.sei),
      al.codigo && h('span', { className: `badge ${al.semaforo}` }, al.codigo)),
    h('div', {}, c.fornecedor || 'Fornecedor não informado'),
    h('div', { className: 'meta' }, [c.status, c.termino_vigencia && `Término: ${formatBR(c.termino_vigencia)}`, c.setor_responsavel].filter(Boolean).join(' · ')),
    faltam.length > 0 && h('div', { className: 'meta', title: faltam.join(', ') }, `Cadastro incompleto: ${faltam.length} campo(s) obrigatório(s).`),
    h('div', { className: 'card-acoes' },
      botao('Editar', () => abrirContrato(c.id)),
      botao('Novo aditivo ordinário', () => iniciarRenovacao(c), 'mini', av.ok ? { title: 'Abre a renovação na Fila B' } : { disabled: true, title: comNorma(av) }),
      semRenovacao && botao('Planejar nova contratação', () => planejarNova(c), 'mini', { title: CFG.normas.RN04 })),
    semRenovacao && h('div', { className: 'meta' }, `${av.regra}: ${av.motivo}`),
    botoesSei(c.sei));
}

async function telaInventario(db) {
  if (editando) return telaContrato(db);
  const alertas = new Map(db.contratos.map((c) => [c.id, calcAlerta(c).codigo]));
  const lista = h('div');
  const desenhar = () => {
    const achados = db.contratos.filter((c) => passaNosFiltros(c, alertas.get(c.id)));
    lista.replaceChildren(
      h('p', { className: 'meta' }, `${achados.length} de ${db.contratos.length} contrato(s).`),
      ...achados.map(cartaoContrato));
  };
  const filtro = (k, nome, opcoes) => selectEl(opcoes, filtros[k], {
    onchange: (e) => { filtros[k] = e.target.value; desenhar(); }, attrs: { 'aria-label': nome },
  }, nome);
  desenhar();
  return [
    h('div', { className: 'filtros' },
      h('input', {
        type: 'search', placeholder: 'Buscar contrato, SEI, fornecedor, setor...', value: filtros.busca,
        oninput: (e) => { filtros.busca = e.target.value; desenhar(); }, attrs: { 'aria-label': 'Buscar' },
      }),
      filtro('status', 'Status', STATUS),
      filtro('setor', 'Setor', unicos(db.contratos.map((c) => c.setor_responsavel))),
      filtro('gestor', 'Gestor', unicos(db.contratos.map((c) => c.gestor))),
      filtro('alerta', 'Alerta', unicos([...alertas.values()])),
      filtro('modalidade', 'Modalidade', CFG.modalidades)),
    h('div', { className: 'barra' },
      botao('+ Novo contrato', () => { fecharForm(); editando = 'novo'; render(); }, 'prim mini'),
      botao('Extrair da tela do SEI', () => extrairDaTela(), 'mini')),
    lista,
  ];
}

const DATAS = ['data_celebracao', 'inicio_vigencia', 'termino_vigencia', 'data_publicacao'];

function lerFormulario(form) {
  const fd = new FormData(form);
  const v = (k) => String(fd.get(k) ?? '').trim();
  const dados = {};
  for (const { key } of CAMPOS_INVENTARIO) if (!['alerta', 'objeto_aditado'].includes(key)) dados[key] = v(key);
  for (const k of ['valor', 'vigencia_meses']) if (dados[k] !== '') dados[k] = Number(dados[k]);
  if (isValidCNPJ(dados.cnpj)) dados.cnpj = formatCNPJ(dados.cnpj);
  dados.naturezas_despesa = lerNaturezas(dados.naturezas_despesa);
  dados.contatos = { outros: v('contato_outros') };
  for (const [p] of PAPEIS_CONTATO) dados.contatos[p] = { email: v(`contato_${p}_email`), telefone: v(`contato_${p}_telefone`) };
  return dados;
}

function guardarRascunho() {
  const form = document.getElementById('form-contrato');
  if (form) rascunho = { ...rascunho, ...lerFormulario(form) };
}

const mostrarValor = (k, v) => {
  if (k === 'naturezas_despesa') return textoNaturezas(v, '; ');
  if (k === 'ultimo_recebimento_sei') return textoRecebimento(v);
  if (k === 'contatos') return typeof v === 'string' ? v : textoContatos(v, '; ');
  if (k === 'valor' && v !== '') return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  return DATAS.includes(k) ? formatBR(v) : String(v ?? '');
};

// RF04.4 — nothing is used without the user checking the value and the excerpt it came from.
function cartaoExtracao(c) {
  const linhas = Object.entries(extracao.campos)
    .map(([k, r]) => ({ k, r, atual: mostrarValor(k, c[k]) }))
    .filter(({ k, r, atual }) => mostrarValor(k, r.valor) !== atual);
  const nomes = { ultimo_recebimento_sei: 'ÚLTIMO RECEBIMENTO NO SEI' };
  const caixas = new Map();
  return h('div', { className: 'card' },
    h('strong', {}, 'Valores encontrados na tela do SEI'),
    h('p', { className: 'meta' }, linhas.length ? 'Marque o que deseja usar. Nada é salvo antes de você clicar em Salvar.' : 'Os valores encontrados já estão no cadastro.'),
    ...linhas.map(({ k, r, atual }) => {
      const preenchido = atual && !(editando === 'novo' && ['vigencia_meses'].includes(k));
      const cx = h('input', { type: 'checkbox', checked: !preenchido });
      caixas.set(k, cx);
      return h('label', { className: 'extraido' }, cx, h('span', {},
        h('strong', {}, `${nomes[k] || rotulo(k)}: `), mostrarValor(k, r.valor),
        atual && h('span', { className: 'meta' }, ` (atual: ${atual})`),
        h('q', {}, r.trecho)));
    }),
    h('div', { className: 'card-acoes' },
      linhas.length > 0 && botao('Usar os marcados', () => {
        guardarRascunho();
        for (const [k, cx] of caixas) {
          if (!cx.checked) continue;
          const { valor } = extracao.campos[k];
          if (k === 'contatos') {
            const outros = rascunho.contatos?.outros ?? c.contatos?.outros;
            rascunho.contatos = { ...c.contatos, ...rascunho.contatos, outros: [outros, valor].filter(Boolean).join('; ') };
          } else rascunho[k] = valor;
        }
        // A new period without an explicit end date recalculates it.
        if (caixas.get('vigencia_meses')?.checked && !caixas.get('termino_vigencia')?.checked && editando === 'novo') rascunho.termino_vigencia = '';
        extracao = null;
        avisar('aviso', 'Valores copiados para o formulário. Confira e clique em Salvar.');
        render();
      }, 'prim mini'),
      botao('Descartar', () => { guardarRascunho(); extracao = null; render(); })));
}

function telaContrato(db) {
  const existente = editando === 'novo' ? null : db.contratos.find((x) => x.id === editando);
  if (editando !== 'novo' && !existente) { fecharForm(); return telaInventario(db); }
  const c = { ...(existente || novoContrato()), ...rascunho };

  const form = h('form', {
    id: 'form-contrato',
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const dados = { ...rascunho, ...lerFormulario(form), id: existente?.id || c.id };
      const { erros, avisos } = validarContrato({ ...c, ...dados }, db.contratos);
      if (erros.length) { avisar('erro', erros.join(' ')); return; }
      const fd = new FormData(form);
      const ctx = { usuario: await usuarioSei(), doc: String(fd.get('_doc') || '').trim(), motivo: String(fd.get('_motivo') || '') };
      await atualizar((d) => salvarContrato(d, dados, ctx));
      fecharForm();
      avisar(avisos.length ? 'aviso' : 'ok', avisos.length ? `Salvo. ${avisos.join(' ')}` : 'Contrato salvo.');
      await render();
    }),
  });

  const controle = (k) => {
    const base = { name: k };
    if (k === 'status') return selectEl(STATUS, c[k], base, null);
    if (k === 'tipo_vigencia') return selectEl(tiposVigencia(), c[k], base, null);
    if (k === 'setor_responsavel') return sugestao(setoresSugeridos(db), c[k], base);
    if (k === 'modalidade') return sugestao(CFG.modalidades, c[k], { ...base, placeholder: 'ex.: Pregão Eletrônico 12/2026' });
    if (k === 'naturezas_despesa') return h('textarea', { ...base, value: textoNaturezas(c[k]), placeholder: 'Uma por linha: 3.3.90.39 - Serviços de terceiros' });
    if (['objeto', 'observacoes'].includes(k)) return h('textarea', { ...base, value: c[k] || '' });
    if (DATAS.includes(k)) return h('input', { ...base, type: 'date', value: c[k] || '' });
    if (k === 'valor') return h('input', { ...base, type: 'number', step: '0.01', min: 0, value: c[k] ?? '' });
    if (k === 'vigencia_meses') return h('input', { ...base, type: 'number', min: 1, max: 600, value: c[k] ?? '' });
    return h('input', { ...base, type: 'text', value: c[k] || '' });
  };

  const secoes = unicosNaOrdem(CAMPOS_INVENTARIO.map((f) => f.secao));
  for (const s of secoes) {
    form.append(h('h3', { className: 'secao' }, s));
    for (const f of CAMPOS_INVENTARIO.filter((x) => x.secao === s)) {
      if (f.key === 'alerta') {
        const a = calcAlerta(c);
        form.append(h('p', { className: 'meta' }, `${rotulo('alerta')}: ${a.codigo || '—'} · Ciclo ${cicloAtual(c)} · ${vigenciaAcumulada(c)} de ${CFG.vigencia.limite_meses} meses acumulados`));
      } else if (f.key === 'objeto_aditado') {
        form.append(h('p', { className: 'meta' }, `${rotulo(f.key)}: ${textoAditados(c.objeto_aditado, ' | ') || 'nenhum registro'}`));
      } else if (f.key === 'contatos') {
        form.append(h('p', { className: 'meta' }, `${rotulo(f.key)} *`),
          ...PAPEIS_CONTATO.map(([p, nome]) => h('div', { className: 'dupla' },
            campo(`E-mail (${nome})`, h('input', { type: 'email', name: `contato_${p}_email`, value: c.contatos?.[p]?.email || '' })),
            campo(`Telefone (${nome})`, h('input', { type: 'tel', name: `contato_${p}_telefone`, value: c.contatos?.[p]?.telefone || '' })))),
          campo('Outros contatos', h('input', { name: 'contato_outros', value: c.contatos?.outros || '' })));
      } else {
        form.append(campo(`${rotulo(f.key)}${f.obrigatorio ? ' *' : ''}`, controle(f.key)));
      }
    }
  }
  if (c.ultimo_recebimento_sei) form.append(h('p', { className: 'meta' }, `Último recebimento no SEI: ${textoRecebimento(c.ultimo_recebimento_sei)}`));
  if (existente) {
    form.append(h('h3', { className: 'secao' }, 'Justificativa da alteração'),
      campo('Nº do documento SEI que autoriza (vai para a trilha de auditoria)', h('input', { name: '_doc' })),
      campo('Se o valor ou o CNPJ mudou, qual o motivo?', selectEl(['Reajuste', 'Repactuação', 'Correção de cadastro', 'Alteração ou cisão da empresa', 'Outro'], '', { name: '_motivo' })));
  }
  form.append(h('div', { className: 'card-acoes' },
    h('button', { className: 'btn prim', type: 'submit' }, 'Salvar'),
    botao('Cancelar', () => { fecharForm(); render(); }, ''),
    // Records with an audit log can only leave with "Apagar tudo" (RF08).
    existente && !existente.log_auditoria.length && botao('Excluir', tentar(async () => {
      if (!confirm('Excluir este contrato e as renovações dele? Não há como desfazer.')) return;
      await atualizar((d) => {
        d.contratos = d.contratos.filter((x) => x.id !== existente.id);
        d.filaB = d.filaB.filter((r) => r.contrato_id !== existente.id);
      });
      fecharForm();
      await render();
    }), 'perigo')));

  return [
    h('div', { className: 'card-topo' },
      h('strong', {}, existente ? `Editar ${c.numero_contrato || 'contrato'}` : 'Novo contrato'),
      botao('Extrair da tela do SEI', () => extrairDaTela())),
    existente && botoesSei(existente.sei),
    extracao && cartaoExtracao(c),
    form,
    existente && blocoHistorico(existente),
  ];
}

const unicosNaOrdem = (xs) => [...new Set(xs)];

function blocoHistorico(c) {
  const itens = (titulo, linhas) => linhas.length > 0 && secao(titulo, h('ul', { className: 'lista' }, ...linhas.map((l) => h('li', {}, l))));
  const mudanca = (k) => (x) => `${formatBR(x.em)}: ${mostrarValor(k, x.de)} → ${mostrarValor(k, x.para)}${x.motivo ? ` (${x.motivo})` : ''}${x.doc_sei ? ` · Doc ${x.doc_sei}` : ''}`;
  const formTa = h('form', {
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const fd = new FormData(formTa);
      const reg = Object.fromEntries(['ta', 'data', 'resumo', 'doc'].map((k) => [k, String(fd.get(k)).trim()]));
      if (!reg.resumo) { avisar('erro', 'Descreva o que mudou no objeto.'); return; }
      guardarRascunho();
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
  campo('Nº do documento SEI', h('input', { name: 'doc' })),
  h('button', { className: 'btn mini', type: 'submit' }, 'Registrar'));

  return h('div', {},
    secao('Alterações de objeto (sem prorrogação)',
      h('ul', { className: 'lista' }, ...(c.objeto_aditado || []).map((a) => h('li', {}, textoAditados([a]), ' ', a.doc && botaoDocumento(a.doc)))),
      h('details', {}, h('summary', {}, 'Registrar alteração de objeto'), formTa)),
    itens('Ciclos de vigência', (c.ciclos || []).map((x) => `Ciclo ${x.ciclo}: ${formatBR(x.inicio)} a ${formatBR(x.termino)} (${x.meses} meses)${x.ta ? ` · TA ${x.ta}` : ''}`)),
    itens('Histórico de valor', (c.historico_valor || []).map(mudanca('valor'))),
    itens('Histórico de CNPJ', (c.historico_cnpj || []).map(mudanca('cnpj'))),
    c.log_auditoria.length > 0 && secao('Trilha de auditoria (não editável)',
      ...c.log_auditoria.toReversed().map((l) => h('div', { className: 'audit-row' },
        h('strong', {}, rotulo(l.campo)), ` · ${l.anterior || '—'} → ${l.novo || '—'}`,
        h('div', { className: 'meta' }, `${l.usuario} · ${new Date(l.em).toLocaleString('pt-BR')}${l.doc_sei ? ` · Doc ${l.doc_sei}` : ''}`)))));
}

// ---- Queues (RF06 / RF07) --------------------------------------------------------------------------

function blocoEtapas(fila, reg, mutar) {
  const defs = fila === 'A' ? CFG.etapas_nova : CFG.etapas_renovacao;
  return h('div', {}, h('h4', { className: 'sub' }, 'Etapas'), ...defs.map((et) => {
    const e = reg.etapas?.[et.id] || {};
    const gravar = (dados) => mutar((x) => { x.etapas[et.id] = { ...x.etapas[et.id], ...dados }; });
    const texto = (k, nome, props = {}) => campo(nome, h('input', { value: e[k] || '', onchange: (ev) => gravar({ [k]: ev.target.value.trim() }), ...props }));
    return h('div', { className: 'etapa' },
      h('label', {}, h('input', {
        type: 'checkbox',
        checked: !!e.concluida,
        onchange: (ev) => {
          const r = ev.target.checked ? podeConcluirEtapa(fila, reg, et.id) : { ok: true };
          if (!r.ok) { ev.target.checked = false; avisar('erro', comNorma(r)); return; }
          gravar({ concluida: ev.target.checked, conclusao: ev.target.checked ? e.conclusao || todayISO() : '' });
        },
      }), h('strong', {}, et.nome)),
      h('details', { className: 'meta', open: false }, h('summary', {}, [
        e.responsavel || et.responsavel, e.inicio && `início ${formatBR(e.inicio)}`, e.conclusao && `conclusão ${formatBR(e.conclusao)}`, e.doc && `doc ${e.doc}`,
      ].filter(Boolean).join(' · ') || 'Datas, responsável e documento'),
      h('div', { className: 'dupla' },
        texto('inicio', 'Início', { type: 'date' }), texto('conclusao', 'Conclusão', { type: 'date' }),
        texto('responsavel', 'Responsável', { value: e.responsavel || et.responsavel || '' }), texto('doc', 'Nº do documento SEI')),
      e.doc && botaoDocumento(e.doc)));
  }));
}

// RN06 — signatures in the mandatory order.
function blocoAssinaturas(fila, reg, mutar) {
  const seq = CFG.assinaturas[fila === 'A' ? 'nova' : 'renovacao'];
  return h('div', {}, h('h4', { className: 'sub', title: CFG.normas.RN06 }, 'Ordem de assinatura da autorização (RN06)'), ...seq.flatMap((passo) => {
    const p = reg.pad?.[passo.id] || {};
    const nomes = passo.assinantes && h('input', {
      type: 'text', value: (p.nomes || []).join(', '), disabled: !!p.concluido,
      placeholder: `Nomes dos ${passo.assinantes} assinantes, separados por vírgula`, attrs: { 'aria-label': 'Assinantes' },
    });
    const lerNomes = () => (nomes ? nomes.value.split(',').map((s) => s.trim()).filter(Boolean) : []);
    const livre = podeMarcarPasso(fila, reg.pad, passo.id, { nomes: Array.from({ length: 10 }, (_, i) => `x${i}`), concluir: !p.concluido });
    return [
      h('label', { className: 'check-row', title: livre.ok ? '' : comNorma(livre) },
        h('input', {
          type: 'checkbox', checked: !!p.concluido, disabled: !livre.ok,
          onchange: (e) => {
            const concluir = e.target.checked;
            const r = podeMarcarPasso(fila, reg.pad, passo.id, { nomes: lerNomes(), concluir });
            if (!r.ok) { e.target.checked = !concluir; avisar('erro', comNorma(r)); return; }
            mutar((x) => { x.pad[passo.id] = { concluido: concluir, em: concluir ? todayISO() : '', ...(nomes ? { nomes: lerNomes() } : {}) }; });
          },
        }),
        h('span', {}, passo.nome, p.em && h('span', { className: 'meta' }, ` · ${formatBR(p.em)}`), !livre.ok && h('span', { className: 'meta' }, ` · ${livre.motivo}`))),
      nomes && h('div', { className: 'campo' }, nomes)];
  }));
}

function cartaoFila(chave, r, titulo, resumo, texto, detalhes) {
  const aberto = expandido === r.id;
  const card = h('div', { className: 'card' },
    h('div', { className: 'card-topo' }, h('strong', {}, titulo), h('span', { className: 'meta' }, resumo)),
    h('div', {}, texto),
    h('div', { className: 'card-acoes' },
      botao(aberto ? 'Fechar' : 'Detalhes', () => { expandido = aberto ? null : r.id; render(); }, 'mini', { attrs: { 'aria-expanded': aberto } }),
      botao('Excluir', tentar(async () => {
        if (!confirm('Excluir este registro da fila? Não há como desfazer.')) return;
        await atualizar((d) => { d[chave] = d[chave].filter((x) => x.id !== r.id); });
        await render();
      }), 'mini perigo')));
  if (aberto) {
    const mutar = tentar(async (fn) => {
      await atualizar((d) => { fn(d[chave].find((x) => x.id === r.id)); });
      await render();
    });
    card.append(...detalhes(mutar).filter(Boolean));
  }
  return card;
}

async function telaFilaA(db) {
  const novo = h('form', {
    className: 'card form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const fd = new FormData(novo);
      const reg = novaFilaA(Object.fromEntries(['sei', 'objeto'].map((k) => [k, fd.get(k).trim()])));
      if (!reg.sei && !reg.objeto) { avisar('erro', 'Informe ao menos o nº SEI ou o objeto.'); return; }
      await atualizar((d) => { d.filaA.push(reg); });
      expandido = reg.id;
      await render();
    }),
  },
  h('div', { className: 'dupla' }, campo('Nº SEI', h('input', { name: 'sei' })), campo('Objeto resumido', h('input', { name: 'objeto' }))),
  h('button', { className: 'btn prim mini', type: 'submit' }, '+ Nova contratação'));

  const CAMPOS = [
    ['sei', 'Nº SEI'], ['numero_processo', rotulo('numero_processo')], ['numero_contrato', rotulo('numero_contrato')], ['modalidade', rotulo('modalidade')],
    ['fornecedor', rotulo('fornecedor')], ['cnpj', rotulo('cnpj')], ['data_celebracao', rotulo('data_celebracao')], ['data_publicacao', rotulo('data_publicacao')],
    ['setor_responsavel', rotulo('setor_responsavel')], ['objeto', rotulo('objeto')],
  ];
  return [
    h('p', { className: 'meta' }, 'Novas contratações, da abertura do processo até a publicação.'),
    novo,
    !db.filaA.length && h('p', { className: 'vazio' }, 'Nenhuma contratação em andamento.'),
    ...db.filaA.map((r) => {
      const [feitas, total] = progresso(CFG.etapas_nova, r.etapas);
      return cartaoFila('filaA', r, r.sei || r.numero_contrato || 'Novo processo', `${feitas}/${total} etapas`, r.objeto || r.fornecedor, (mutar) => {
        const dados = h('form', {
          className: 'form-grid',
          onsubmit: (e) => {
            e.preventDefault();
            const fd = new FormData(dados);
            const v = Object.fromEntries(CAMPOS.map(([k]) => [k, fd.get(k).trim()]));
            if (v.cnpj && !isValidCNPJ(v.cnpj)) { avisar('erro', 'CNPJ inválido (dígito verificador).'); return; }
            mutar((x) => Object.assign(x, v));
            avisar('ok', 'Dados salvos.');
          },
        }, h('div', { className: 'dupla' }, ...CAMPOS.map(([k, nome]) => campo(nome,
          k === 'setor_responsavel' ? sugestao(setoresSugeridos(db), r[k], { name: k })
            : k === 'modalidade' ? sugestao(CFG.modalidades, r[k], { name: k })
              : h('input', { name: k, type: k.startsWith('data_') ? 'date' : 'text', value: r[k] || '' })))),
        h('button', { className: 'btn mini', type: 'submit' }, 'Salvar dados'));
        const doc = CFG.documento_exclusivo_nova;
        return [
          r.observacao && h('p', { className: 'meta' }, r.observacao),
          botoesSei(r.sei),
          dados,
          blocoEtapas('A', r, mutar),
          h('h4', { className: 'sub', title: CFG.normas.RN05 }, 'Documento exclusivo da nova contratação (RN05)'),
          linhaDocumento({ ...r.atestado, nome: doc.nome }, (fn) => mutar((x) => fn(x.atestado))),
          blocoAssinaturas('A', r, mutar),
          r.promovido_contrato_id ? h('p', { className: 'meta' }, 'Já está no Inventário.') : botao('Promover para o Inventário', tentar(async () => {
            const res = promoverFilaA(r);
            if (!res.ok) throw new Error(res.motivo);
            const { erros } = validarContrato(res.contrato, db.contratos);
            if (erros.length) throw new Error(erros.join(' '));
            await atualizar((d) => {
              d.contratos.push(res.contrato);
              Object.assign(d.filaA.find((x) => x.id === r.id), { status: 'Concluída', promovido_contrato_id: res.contrato.id });
            });
            avisar('ok', 'Contrato vigente criado no Inventário (Ciclo 0). Complete os campos que faltam.');
            await abrirContrato(res.contrato.id);
          }), 'prim mini'),
        ];
      });
    }),
  ];
}

function linhaDocumento(doc, mutarDoc) {
  const gravar = (k) => (e) => mutarDoc((d) => { d[k] = e.target.value.trim(); });
  const vencido = docVencido(doc);
  return h('div', { className: 'doc-row' },
    h('div', {}, doc.nome, vencido && doc.status !== 'Vencido' && h('span', { className: 'badge vermelho' }, 'VENCIDO')),
    h('div', { className: 'doc-controles' },
      selectEl(DOC_STATUS, doc.status, { onchange: gravar('status'), attrs: { 'aria-label': `Status: ${doc.nome}` } }, null),
      h('input', { type: 'date', value: doc.data_validade || '', title: 'Data de validade', onchange: gravar('data_validade'), attrs: { 'aria-label': `Validade: ${doc.nome}` } }),
      h('input', { type: 'text', value: doc.link || '', placeholder: 'Nº doc SEI', size: 12, onchange: gravar('link'), attrs: { 'aria-label': `Documento SEI: ${doc.nome}` } }),
      botaoDocumento(doc.link),
      botao('Ler validade da tela', tentar(async () => {
        const r = extrairValidade((await lerTelaSei()).texto);
        if (!r) throw new Error('Não encontrei data de validade no documento aberto.');
        if (!confirm(`${doc.nome}\n\nValidade encontrada: ${formatBR(r.valor)}\nTrecho: "${r.trecho}"\n\nUsar esta data?`)) return;
        mutarDoc((d) => { d.data_validade = r.valor; });
      }))));
}

async function telaFilaB(db) {
  return [
    h('p', { className: 'meta' }, 'Renovações por termo aditivo. Para começar, use "Novo aditivo ordinário" no Inventário.'),
    !db.filaB.length && h('p', { className: 'vazio' }, 'Nenhuma renovação em andamento.'),
    ...db.filaB.map((r) => {
      const c = db.contratos.find((x) => x.id === r.contrato_id);
      const [feitas, total] = progresso(CFG.etapas_renovacao, r.etapas);
      const validos = r.checklist.filter((d) => d.status === 'Válido' && !docVencido(d)).length;
      return cartaoFila('filaB', r, c?.numero_contrato || c?.sei || 'Contrato removido', `${validos}/${r.checklist.length} docs · ${feitas}/${total} etapas`, c?.fornecedor, (mutar) => [
        c && botoesSei(c.sei),
        h('h4', { className: 'sub' }, `Documentos da contratada (${r.checklist.length})`),
        h('p', { className: 'meta' }, CFG.normas.RN05),
        ...r.checklist.map((doc) => linhaDocumento(doc, (fn) => mutar((x) => fn(x.checklist.find((d) => d.id === doc.id))))),
        blocoEtapas('B', r, mutar),
        blocoAssinaturas('B', r, mutar),
        r.status === 'Concluída' ? h('p', { className: 'meta' }, 'Renovação concluída.') : c && formAditivo(r, c, validos),
      ]);
    }),
  ];
}

function formAditivo(r, c, validos) {
  const form = h('form', {
    className: 'form-grid',
    onsubmit: tentar(async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const v = (k) => String(fd.get(k)).trim();
      const pronto = podeConcluirRenovacao(r);
      if (!pronto.ok) { avisar('erro', comNorma(pronto)); return; }
      const res = aplicarAditivo(c, { numero: v('numero'), data: v('data'), meses: v('meses'), valor: v('valor'), resumo: v('resumo'), doc: v('doc') });
      if (!res.ok) { avisar('erro', comNorma(res)); return; }
      const faltam = r.checklist.length - validos;
      if (faltam && !confirm(`${faltam} documento(s) da contratada não estão válidos. Concluir a renovação mesmo assim?`)) return;
      const ctx = { usuario: await usuarioSei(), doc: v('doc'), motivo: 'Termo aditivo' };
      await atualizar((d) => {
        salvarContrato(d, res.contrato, ctx);
        d.filaB.find((x) => x.id === r.id).status = 'Concluída';
      });
      avisar('ok', `Renovação concluída (${res.contrato.tipo_vigencia}). Novo término: ${formatBR(res.contrato.termino_vigencia)}.`);
      await render();
    }),
  },
  h('h4', { className: 'sub' }, 'Aplicar o termo aditivo'),
  h('div', { className: 'dupla' },
    campo('Nº do TA', h('input', { name: 'numero', required: true })),
    campo('Data de assinatura', h('input', { name: 'data', type: 'date', required: true })),
    campo('Meses', h('input', { name: 'meses', type: 'number', min: 1, max: 600, value: CFG.vigencia.ciclo_meses, required: true })),
    campo('Novo valor (se mudou)', h('input', { name: 'valor', type: 'number', step: '0.01', min: 0 }))),
  campo('Resumo', h('input', { name: 'resumo' })),
  campo('Nº do documento SEI', h('input', { name: 'doc' })),
  h('button', { className: 'btn prim mini', type: 'submit' }, 'Concluir renovação'));
  return form;
}

// ---- Settings: sectors and contract limits ------------------------------------------------

let setorEditado = null; // sigla being edited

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
  campo('Sigla ou nome curto *', h('input', { id: 'setor-sigla', name: 'sigla', value: s?.sigla || '', maxLength: 60, required: true, placeholder: 'ex.: COMPRAS' })),
  !s && unidade && !CFG.setores.some((x) => semAcento(x.sigla) === semAcento(unidade))
    && botao(`Usar minha unidade no SEI: ${unidade}`, () => { form.elements.sigla.value = unidade; }),
  campo('Nome completo', h('input', { name: 'nome', value: s?.nome || '', maxLength: 200, placeholder: 'ex.: Gerência de Compras' })),
  campo('Outros termos que indicam este setor (separe por vírgula)', h('input', { name: 'termos', value: s?.termos.join(', ') || '', placeholder: 'ex.: licitações, suprimentos' })),
  campo('E-mail', h('input', { name: 'email', type: 'email', value: s?.email || '' })),
  h('label', { className: 'check-row' }, h('input', { type: 'checkbox', name: 'avisos', checked: !!s?.avisos }), h('span', {}, 'Incluir este e-mail em todos os alertas de contrato')),
  h('div', { className: 'card-acoes' },
    h('button', { className: 'btn prim mini', type: 'submit' }, s ? 'Salvar setor' : 'Adicionar'),
    s && botao('Cancelar', () => { setorEditado = null; render(); })));
  return form;
}

async function telaAjustes(db) {
  const unidade = (await sessao('sessaoSei'))?.unidade || '';
  const { setores, vigencia: v } = CFG;
  const numero = (k, nome, min, max) => campo(nome, h('input', { name: k, type: 'number', min, max, value: v[k], required: true }));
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
  h('div', { className: 'dupla' },
    numero('limite_meses', 'Limite total (meses)', 1, 600), numero('ciclo_meses', 'Cada ciclo (meses)', 1, 600),
    numero('max_aditivos', 'Máximo de renovações', 0, 50)),
  h('div', { className: 'card-acoes' }, h('button', { className: 'btn mini', type: 'submit' }, 'Salvar limites')));

  return [
    secao('Setores',
      h('p', { className: 'meta' }, 'Cadastre os setores com que você trabalha. A extensão usa a sigla, o nome e os termos para reconhecer o setor nos processos do SEI, sugerir no cadastro e encontrar na busca. Fica salvo só no banco de dados deste navegador.'),
      ...setores.map((s) => (s.sigla === setorEditado ? formSetor(s) : h('div', { className: 'card' },
        h('strong', {}, s.sigla), s.nome && ` · ${s.nome}`,
        s.termos.length > 0 && h('div', { className: 'meta' }, `Termos: ${s.termos.join(', ')}`),
        s.email && h('div', { className: 'meta' }, `${s.email}${s.avisos ? ' · recebe todos os alertas' : ''}`),
        h('div', { className: 'card-acoes' },
          botao('Editar', () => { setorEditado = s.sigla; render(); }),
          botao('Remover', tentar(async () => {
            const usos = db.contratos.filter((c) => c.setor_responsavel === s.sigla).length;
            if (!confirm(`Remover o setor ${s.sigla}?${usos ? ` ${usos} contrato(s) continuam com esse nome no cadastro.` : ''}`)) return;
            await gravarSetor(s.sigla, null);
            await render();
          }), 'mini perigo'))))),
      !setorEditado && formSetor(null, unidade)),
    secao('Limites de vigência',
      h('p', { className: 'meta' }, 'O padrão é 60 meses, em 1 ciclo inicial de 12 e até 4 renovações. Mude se a regra da sua instituição for outra.'),
      limites),
  ];
}

// First-use notice: shown on every screen until there is a sector. Nothing is blocked meanwhile.
const conviteSetores = () => h('div', { className: 'msg aviso' },
  h('strong', {}, 'Você ainda não configurou seus setores.'),
  h('p', { className: 'meta' }, 'Com eles, a extensão reconhece de qual setor é cada processo e contrato. Leva um minuto.'),
  botao('Configurar setores', () => trocarAba('ajustes'), 'prim mini'));

// ---- Data and privacy (RF09 / LGPD) --------------------------------------------------

async function telaDados(db) {
  const hoje = todayISO();
  const planilhas = [
    { nome: 'Inventário', arquivo: 'inventario', linhas: linhasInventario(db.contratos) },
    { nome: 'Fila A', arquivo: 'fila-a', linhas: linhasFilaA(db.filaA) },
    { nome: 'Fila B', arquivo: 'fila-b', linhas: linhasFilaB(db.filaB, db.contratos) },
  ];
  const baixarBackup = () => baixar(`acdc-backup-${hoje}.json`, JSON.stringify(db, null, 2), 'application/json');

  const importarBackup = escolherArquivo(50e6, tentar(async (erro, dados) => {
    if (erro) throw erro;
    const novo = sanearBanco(dados);
    if (!confirm(`O backup tem ${novo.contratos.length} contrato(s), ${novo.filaA.length} na Fila A e ${novo.filaB.length} na Fila B.\n\nRegistros iguais serão trocados pelos do backup; os demais e a trilha de auditoria ficam. Os setores do backup são somados aos seus. Importar?`)) return;
    await atualizar((d) => mesclarBanco(d, novo));
    avisar('ok', 'Backup importado.');
    await render();
  }));

  return [
    secao('Planilhas',
      h('p', { className: 'meta' }, `${db.contratos.length} contrato(s) · ${db.filaA.length} na Fila A · ${db.filaB.length} na Fila B.`),
      h('div', { className: 'card-acoes' },
        botao('Baixar Excel (.xlsx)', () => baixar(`acdc-${hoje}.xlsx`, gerarXlsx(planilhas)), 'prim'),
        ...planilhas.map((p) => botao(`${p.nome} (.csv)`, () => baixar(`acdc-${p.arquivo}-${hoje}.csv`, paraCSV(p.linhas)), '')))),
    secao('Backup',
      h('p', { className: 'meta' }, 'Inclui os setores configurados: um colega pode importar o arquivo e já começar pronto. Contém dados pessoais (nomes, e-mails, telefones); guarde em local seguro.'),
      h('div', { className: 'card-acoes' },
        botao('Baixar backup', baixarBackup, ''), botao('Importar backup', () => importarBackup.click(), ''), importarBackup)),
    secao('Privacidade',
      h('ul', { className: 'lista' },
        h('li', {}, 'Tudo fica no banco de dados deste navegador (IndexedDB). A extensão não tem servidor e não envia dados a ninguém.'),
        h('li', {}, 'São guardados: setores, contratos e contatos que você salvar, usuário e unidade do SEI na trilha de auditoria, e o código dos processos que você abriu.'),
        h('li', {}, 'Textos de documentos e PDFs são lidos na memória e descartados. Senhas nunca são lidas.'),
        h('li', {}, 'E-mails, planilhas e backups só saem daqui quando você clica.'),
        h('li', {}, 'Os dados não são criptografados no disco: proteja o acesso ao computador.')),
      botao('Apagar todos os dados', tentar(async () => {
        if (!confirm('Apagar TUDO: contratos, filas, trilha de auditoria, setores e endereço do SEI?\n\nNão há como desfazer. Se precisar guardar algo, cancele e use "Baixar backup" antes.')) return;
        await apagarTudo();
        location.reload();
      }), 'perigo')),
  ];
}

// ---- Rendering ---------------------------------------------------------------------------------------

const telas = { alertas: telaAlertas, novos: telaNovos, inventario: telaInventario, filaA: telaFilaA, filaB: telaFilaB, dados: telaDados, ajustes: telaAjustes };

let desenho = 0;
async function render() {
  const vez = ++desenho;
  const aba = abaAtual;
  const els = [await telas[aba](await carregar())].flat().filter(Boolean);
  if (!CFG.setores.length && !editando && aba !== 'ajustes') els.unshift(conviteSetores());
  if (vez !== desenho) return; // a newer render started meanwhile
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
}

async function mostrarSessao() {
  const { sessaoSei: s, hostNovo } = await chrome.storage.session.get(['sessaoSei', 'hostNovo']);
  document.getElementById('sessao').textContent = s?.usuario ? [s.usuario, s.unidade].filter(Boolean).join(' · ') : 'Abra o SEI para começar';
  if (!hostNovo) return;
  document.getElementById('aviso').replaceChildren(h('div', { className: 'msg aviso' },
    `Outro endereço parece ser um SEI: ${hostNovo}. Só aceite se for o da sua instituição.`,
    h('div', { className: 'card-acoes' },
      botao('Usar este endereço', tentar(async () => {
        await chrome.storage.session.clear();
        await gravarItem('sei', { host: hostNovo });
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
  if (Date.now() - p.em < 30_000) await extrairDaTela(p.tabId);
}

document.getElementById('abas').addEventListener('click', (e) => {
  const { aba } = e.target.dataset;
  if (!aba) return;
  if (editando && sujo && !confirm('Há alterações não salvas neste contrato. Sair sem salvar?')) return;
  fecharForm();
  trocarAba(aba);
});
conteudo.addEventListener('input', () => { sujo = true; });

// Background changes never redraw a form being filled in.
const atualizarTela = () => { if (!sujo && !editando && !['dados', 'ajustes'].includes(abaAtual)) render(); };
onMudanca(atualizarTela);
chrome.storage.onChanged.addListener((m, area) => {
  if (area === 'session') {
    if (m.sessaoSei || m.hostNovo) mostrarSessao();
    if (m.pedidoExtracao?.newValue) atenderPedidoExtracao();
    if (m.processos) atualizarTela();
  }
});

(async () => {
  await render();
  await mostrarSessao();
  await atenderPedidoExtracao();
})();
