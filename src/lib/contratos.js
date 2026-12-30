// Contract domain operations. Pure functions (no chrome.* / DOM): easy to unit test.

import { CFG } from './config.js';
import { CAMPOS_INVENTARIO, CAMPOS_AUDITADOS, PAPEIS_CONTATO, tiposVigencia, rotulo } from './constants.js';
import { isValidCNPJ, onlyDigits } from './cnpj.js';
import { calcTermino, todayISO, formatBR, parseISO } from './dates.js';
import { avaliarRenovacao, cicloAtual, vigenciaAcumulada } from './rulesEngine.js';
import { contemTermo } from './setores.js';

export const novoId = () => globalThis.crypto.randomUUID();

const LISTAS = ['naturezas_despesa', 'objeto_aditado', 'ciclos', 'historico_valor', 'historico_cnpj', 'log_auditoria', 'docs_novos', 'docs_tratados', 'documentos_sei', 'campos_editados'];

// New inventory record with every field present.
export function novoContrato(dados = {}) {
  const c = {
    id: novoId(),
    status: 'Vigente',
    vigencia_meses: CFG.vigencia.ciclo_meses,
    tipo_vigencia: tiposVigencia()[0],
    contatos: {},
    origens_sei: {},
    ultimo_recebimento_sei: null,
    ultima_extracao_em: '',
    ...Object.fromEntries(LISTAS.map((k) => [k, []])),
    ...dados,
  };
  for (const f of CAMPOS_INVENTARIO) {
    if (f.key !== 'alerta' && !(f.key in c)) c[f.key] = '';
  }
  return normalizar(c);
}

// Fill derived dates: start defaults to signing date; end = start + term.
export function normalizar(c) {
  const n = { ...c };
  if (!n.inicio_vigencia && n.data_celebracao) n.inicio_vigencia = n.data_celebracao;
  if (!n.termino_vigencia && parseISO(n.inicio_vigencia) && Number(n.vigencia_meses) > 0) {
    n.termino_vigencia = calcTermino(n.inicio_vigencia, Number(n.vigencia_meses));
  }
  return n;
}

// One "code - description" per line <-> list.
export function lerNaturezas(texto) {
  return String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^([\d.]+)\s*(?:[-–:]\s*)?(.*)$/.exec(l);
    return m ? { codigo: m[1], descricao: m[2] } : { codigo: '', descricao: l };
  });
}
export const textoNaturezas = (ns = [], sep = '\n') => ns.map((n) => [n.codigo, n.descricao].filter(Boolean).join(' - ')).join(sep);

export const textoAditados = (as = [], sep = '\n') => as
  .map((a) => `${a.ta ? `TA ${a.ta}` : 'Registro'}${a.data ? ` (${formatBR(a.data)})` : ''}${a.resumo ? `: ${a.resumo}` : ''}`).join(sep);

export function textoContatos(ct = {}, sep = '\n') {
  return [
    ...PAPEIS_CONTATO.map(([k, nome]) => {
      const v = [ct[k]?.email, ct[k]?.telefone].filter(Boolean).join(' / ');
      return v && `${nome}: ${v}`;
    }),
    ct.outros,
  ].filter(Boolean).join(sep);
}

const vazio = (v) => v == null || v === '' || (Array.isArray(v) ? !v.length : typeof v === 'object' && !textoContatos(v));

export function camposFaltantes(c) {
  return CAMPOS_INVENTARIO.filter((f) => f.obrigatorio && vazio(c[f.key])).map((f) => rotulo(f.key));
}

// Returns blocking errors and non-blocking warnings.
export function validarContrato(c, contratos = []) {
  const erros = [];
  const avisos = [];
  const n = normalizar(c);
  const antigo = contratos.find((x) => x.id === c.id);
  if (!n.numero_contrato && !n.sei) erros.push('Informe o nº do contrato ou o nº SEI.');
  if (n.numero_contrato && contratos.some((x) => x.id !== n.id && x.numero_contrato === n.numero_contrato)) {
    erros.push(`Já existe um contrato com o nº ${n.numero_contrato}.`);
  }
  if (n.cnpj && !isValidCNPJ(n.cnpj)) erros.push('CNPJ inválido (dígito verificador).');
  if (n.inicio_vigencia && n.termino_vigencia && n.termino_vigencia < n.inicio_vigencia) {
    erros.push('Término da vigência anterior ao início.');
  }
  const acumulada = vigenciaAcumulada(n);
  if (acumulada > CFG.vigencia.limite_meses) {
    const msg = `Vigência acumulada de ${acumulada} meses excede o limite de ${CFG.vigencia.limite_meses} (RN01). ${CFG.normas.RN01}`;
    // A contract that is already over the limit can be registered, but an edit cannot extend one past it.
    if (antigo && acumulada > vigenciaAcumulada(antigo)) erros.push(msg);
    else avisos.push(msg);
  }
  const faltam = camposFaltantes(n);
  if (faltam.length) avisos.push(`Campos obrigatórios em branco: ${faltam.join(', ')}.`);
  return { erros, avisos };
}

const comparavel = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));
const paraLog = (k, v) => (k === 'naturezas_despesa' ? textoNaturezas(v || [], ' | ') : v ?? '');

// Audit entries for changes in audited fields.
export function diffAuditoria(antigo, novo, { usuario = 'desconhecido', doc = '' } = {}) {
  const em = new Date().toISOString();
  return CAMPOS_AUDITADOS
    .filter((k) => comparavel(antigo[k]) !== comparavel(novo[k]))
    .map((k) => ({ em, usuario, campo: k, anterior: paraLog(k, antigo[k]), novo: paraLog(k, novo[k]), doc_sei: doc }));
}

// Upsert a contract keeping the audit log append-only and value/CNPJ history. Mutates and returns db.
export function salvarContrato(db, dados, ctx = {}) {
  const i = db.contratos.findIndex((x) => x.id === dados.id);
  if (i < 0) {
    db.contratos.push(novoContrato(dados));
    return db;
  }
  const antigo = db.contratos[i];
  const novo = normalizar({ ...antigo, ...dados });
  const registro = { em: todayISO(), motivo: ctx.motivo || '', doc_sei: ctx.doc || '' };
  if (!vazio(antigo.valor) && comparavel(antigo.valor) !== comparavel(novo.valor)) {
    novo.historico_valor = [...(antigo.historico_valor || []), { ...registro, de: antigo.valor, para: novo.valor }];
  }
  if (antigo.cnpj && onlyDigits(antigo.cnpj) !== onlyDigits(novo.cnpj)) {
    novo.historico_cnpj = [...(antigo.historico_cnpj || []), { ...registro, de: antigo.cnpj, para: novo.cnpj }];
  }
  if (ctx.manual) {
    const editados = new Set(antigo.campos_editados || []);
    for (const f of CAMPOS_INVENTARIO) {
      if (f.key === 'alerta' || f.key === 'objeto_aditado') continue;
      if (comparavel(antigo[f.key]) !== comparavel(novo[f.key])) editados.add(f.key);
    }
    novo.campos_editados = [...editados];
  }
  novo.log_auditoria = [...(antigo.log_auditoria || []), ...diffAuditoria(antigo, novo, ctx)];
  db.contratos[i] = novo;
  return db;
}

const CAMPOS_ESCALARES = [
  'numero_processo', 'sei', 'modalidade', 'numero_contrato', 'fornecedor', 'cnpj', 'objeto', 'valor',
  'data_celebracao', 'vigencia_meses', 'inicio_vigencia', 'termino_vigencia', 'setor_responsavel',
  'gestor', 'fiscal', 'data_publicacao',
];

// Merges extracted fields from a SEI screen/document directly into a contract without clobbering manual edits.
export function mesclarExtracaoNoContrato(base, campos = {}, docInfo = {}) {
  const c = base ? structuredClone(base) : novoContrato();
  c.documentos_sei = Array.isArray(c.documentos_sei) ? c.documentos_sei : [];
  c.origens_sei = c.origens_sei && typeof c.origens_sei === 'object' ? c.origens_sei : {};
  const editados = new Set(c.campos_editados || []);
  const numeroSeiDoc = String(docInfo.numero_sei || '').trim();
  const nomeDoc = String(docInfo.nome || '').trim();
  const camposAplicados = [];
  let alterou = false;

  const registrarOrigem = (k, trecho = '') => {
    c.origens_sei[k] = { numero_sei: numeroSeiDoc, nome: nomeDoc, trecho: String(trecho || '').slice(0, 240) };
    if (!camposAplicados.includes(k)) camposAplicados.push(k);
  };

  for (const k of CAMPOS_ESCALARES) {
    const r = campos[k];
    if (!r || r.valor === undefined || r.valor === null || r.valor === '') continue;
    if (editados.has(k)) continue;
    const vazioAtual = vazio(c[k]) || (k === 'vigencia_meses' && !c.origens_sei?.vigencia_meses && !c.ultima_extracao_em);
    if (vazioAtual || (docInfo.forcar && comparavel(c[k]) !== comparavel(r.valor))) {
      c[k] = r.valor;
      registrarOrigem(k, r.trecho);
      alterou = true;
    } else if (!c.origens_sei[k] && comparavel(c[k]) === comparavel(r.valor) && numeroSeiDoc) {
      registrarOrigem(k, r.trecho);
      alterou = true;
    }
  }

  if (campos.naturezas_despesa?.valor?.length && !editados.has('naturezas_despesa')) {
    const atuais = Array.isArray(c.naturezas_despesa) ? c.naturezas_despesa : [];
    const codigos = new Set(atuais.map((n) => n.codigo));
    const novos = campos.naturezas_despesa.valor.filter((n) => n.codigo && !codigos.has(n.codigo));
    if (novos.length) {
      c.naturezas_despesa = [...atuais, ...novos];
      registrarOrigem('naturezas_despesa', campos.naturezas_despesa.trecho);
      alterou = true;
    }
  }

  if (campos.contatos?.valor && !editados.has('contatos')) {
    const ct = c.contatos && typeof c.contatos === 'object' ? c.contatos : {};
    const partesAtuais = String(ct.outros || '').split(/;\s*/).filter(Boolean);
    const novas = String(campos.contatos.valor).split(/;\s*/).filter((x) => x && !partesAtuais.includes(x));
    if (novas.length) {
      c.contatos = { ...ct, outros: [...partesAtuais, ...novas].join('; ') };
      registrarOrigem('contatos', campos.contatos.trecho);
      alterou = true;
    }
  }

  if (campos.ultimo_recebimento_sei?.valor?.data) {
    const novoR = campos.ultimo_recebimento_sei.valor;
    const antR = c.ultimo_recebimento_sei;
    const chave = (r) => (r?.data ? `${r.data} ${r.hora || ''}` : '');
    if (!antR || chave(novoR) > chave(antR)) {
      c.ultimo_recebimento_sei = novoR;
      registrarOrigem('ultimo_recebimento_sei', campos.ultimo_recebimento_sei.trecho);
      alterou = true;
    }
  }

  if (numeroSeiDoc && nomeDoc && /designa|portaria|gestor|fiscal/i.test(nomeDoc) && !editados.has('doc_designacao') && !c.doc_designacao) {
    c.doc_designacao = numeroSeiDoc;
    registrarOrigem('doc_designacao', nomeDoc);
    alterou = true;
  }

  if (numeroSeiDoc && nomeDoc && /termo\s+aditivo|aditivo/i.test(nomeDoc) && !/minuta|extrato/i.test(nomeDoc)) {
    const existentes = Array.isArray(c.objeto_aditado) ? c.objeto_aditado : [];
    if (!existentes.some((a) => a.doc === numeroSeiDoc)) {
      const numTa = /aditivo\s*(?:n[º°o.]{0,3}\s*)?(\d{1,3}(?:\/\d{4})?)/i.exec(nomeDoc)?.[1] || '';
      c.objeto_aditado = [...existentes, {
        ta: numTa,
        data: campos.data_celebracao?.valor || '',
        resumo: nomeDoc,
        doc: numeroSeiDoc,
      }];
      registrarOrigem('objeto_aditado', nomeDoc);
      alterou = true;
    }
  }

  if (docInfo.id || numeroSeiDoc || nomeDoc) {
    const chaveDoc = docInfo.id || numeroSeiDoc || nomeDoc;
    const idx = c.documentos_sei.findIndex((d) => (d.id || d.numero_sei || d.nome) === chaveDoc);
    const prev = idx >= 0 ? c.documentos_sei[idx] : null;
    const mergedCampos = [...new Set([...(prev?.campos || []), ...camposAplicados])];
    const registroDoc = {
      id: String(docInfo.id || prev?.id || ''),
      numero_sei: numeroSeiDoc || prev?.numero_sei || '',
      nome: nomeDoc || prev?.nome || '',
      campos: mergedCampos,
      lido_em: docInfo.lido_em || (camposAplicados.length || docInfo.marcarLido ? new Date().toISOString() : (prev?.lido_em || '')),
    };
    if (idx >= 0) {
      if (JSON.stringify(prev) !== JSON.stringify(registroDoc)) {
        c.documentos_sei[idx] = registroDoc;
        alterou = true;
      }
    } else {
      c.documentos_sei.push(registroDoc);
      alterou = true;
    }
  }

  const normalizado = normalizar(c);
  if (comparavel(normalizado.termino_vigencia) !== comparavel(c.termino_vigencia) || comparavel(normalizado.inicio_vigencia) !== comparavel(c.inicio_vigencia)) {
    alterou = true;
  }
  return { contrato: normalizado, alterou, camposAplicados };
}

// RN02 / RN01 / RN04 — apply an amendment (Termo Aditivo) moving the contract to the next cycle.
export function aplicarAditivo(c, ta = {}) {
  const meses = Number(ta.meses) || CFG.vigencia.ciclo_meses;
  const av = avaliarRenovacao(c, meses);
  if (!av.ok) return av;
  const p = av.projecao;
  const inicial = { ciclo: cicloAtual(c), inicio: c.inicio_vigencia || '', termino: c.termino_vigencia, meses: c.vigencia_meses };
  const novo = {
    ...c,
    inicio_vigencia: p.inicio,
    termino_vigencia: p.termino,
    vigencia_meses: meses,
    tipo_vigencia: tiposVigencia()[p.ciclo],
    status: 'Vigente',
    ciclos: [...(c.ciclos?.length ? c.ciclos : [inicial]), { ciclo: p.ciclo, inicio: p.inicio, termino: p.termino, meses, ta: ta.numero || '' }],
    objeto_aditado: [...(c.objeto_aditado || []), { ta: ta.numero || '', data: ta.data || '', resumo: ta.resumo || `Prorrogação por ${meses} meses`, doc: ta.doc || '' }],
  };
  if (ta.valor !== '' && ta.valor != null && Number.isFinite(Number(ta.valor))) novo.valor = Number(ta.valor);
  return { ok: true, contrato: novo };
}

// Applies ONLY user-confirmed rows from the line-by-line review into ONE single contract record.
// Keeps audit log/history intact and marks edited fields in campos_editados.
export function aplicarRevisaoConfirmada(base, selecao = {}, ctx = {}) {
  const antigo = base ? structuredClone(base) : novoContrato();
  const c = structuredClone(antigo);
  c.documentos_sei = Array.isArray(c.documentos_sei) ? c.documentos_sei : [];
  c.origens_sei = c.origens_sei && typeof c.origens_sei === 'object' ? c.origens_sei : {};
  c.ciclos = Array.isArray(c.ciclos) ? c.ciclos : [];
  c.objeto_aditado = Array.isArray(c.objeto_aditado) ? c.objeto_aditado : [];
  const editados = new Set(c.campos_editados || []);
  const appliedByDoc = new Map();

  const marcarDoc = (numeroSei, nomeDoc, key) => {
    const ch = numeroSei || nomeDoc;
    if (!ch) return;
    const set = appliedByDoc.get(ch) || new Set();
    set.add(key);
    appliedByDoc.set(ch, set);
  };

  for (const item of selecao.campos || []) {
    const { key, valor, numero_sei = '', nome_doc = '', pagina = null, trecho = '' } = item;
    if (!key || valor === undefined || valor === null || valor === '') continue;
    if (key === 'naturezas_despesa') {
      const lista = Array.isArray(valor) ? valor : lerNaturezas(valor);
      const atuais = Array.isArray(c.naturezas_despesa) ? c.naturezas_despesa : [];
      const cods = new Set(atuais.map((n) => n.codigo));
      const novos = lista.filter((n) => n.codigo && !cods.has(n.codigo));
      if (novos.length) c.naturezas_despesa = [...atuais, ...novos];
      else if (lista.length && !atuais.length) c.naturezas_despesa = lista;
    } else if (key === 'contatos') {
      const ct = c.contatos && typeof c.contatos === 'object' ? c.contatos : {};
      const atuais = String(ct.outros || '').split(/;\s*/).filter(Boolean);
      const novas = String(valor).split(/;\s*/).filter((x) => x && !atuais.includes(x));
      c.contatos = { ...ct, outros: [...atuais, ...novas].join('; ') };
    } else if (key === 'ultimo_recebimento_sei') {
      c.ultimo_recebimento_sei = valor;
    } else {
      c[key] = ['valor', 'vigencia_meses'].includes(key) && valor !== '' && Number.isFinite(Number(valor))
        ? Number(valor)
        : valor;
    }
    const orig = {
      numero_sei: String(numero_sei || ''),
      nome: `${nome_doc || ''}${pagina ? ` (pág. ${pagina})` : ''}`.trim(),
      trecho: String(trecho || '').slice(0, 240),
    };
    c.origens_sei[key] = orig;
    editados.add(key);
    marcarDoc(numero_sei, nome_doc, key);
  }

  // Confirmed vigência / prorrogação / aditivo rows -> ciclos & objeto_aditado (deduplicated).
  const prorrogacoes = Array.isArray(selecao.prorrogacoes) ? selecao.prorrogacoes : [];
  for (const p of prorrogacoes) {
    const doc = String(p.numero_sei || '');
    const ta = String(p.ta || '').trim();
    const inicio = String(p.inicio || '').trim();
    const termino = String(p.termino || '').trim();
    const meses = p.meses !== '' && p.meses != null && Number.isFinite(Number(p.meses)) ? Number(p.meses) : '';
    const resumo = String(p.resumo || p.nome_doc || p.tipo || 'Vigência / Prorrogação').trim();
    const dupCiclo = c.ciclos.some((x) => x.inicio === inicio && x.termino === termino && (x.ta || '') === ta && (x.doc || '') === doc);
    if ((inicio || termino || meses) && !dupCiclo) {
      const idxCiclo = /^(\d+)/.exec(ta)?.[1] ? Number(/^(\d+)/.exec(ta)[1]) : c.ciclos.length;
      c.ciclos.push({ ciclo: idxCiclo, inicio, termino, meses, ta, doc });
    }
    if (/aditivo|prorroga|apostila/i.test(`${p.tipo || ''} ${ta} ${resumo}`)) {
      const dupObj = c.objeto_aditado.some((x) => (doc && x.doc === doc && x.resumo === resumo) || (ta && x.ta === ta && x.data === (p.data_assinatura || '')));
      if (!dupObj) c.objeto_aditado.push({ ta, data: p.data_assinatura || '', resumo, doc });
    }
    if (p.usarComoAtual) {
      if (inicio) c.inicio_vigencia = inicio;
      if (termino) c.termino_vigencia = termino;
      if (meses) c.vigencia_meses = meses;
      const numAd = Number(/^(\d+)/.exec(ta)?.[1] || 0);
      if (numAd > 0 && numAd <= CFG.vigencia.max_aditivos) c.tipo_vigencia = tiposVigencia()[numAd];
      else if (/inicial/i.test(p.tipo || '')) c.tipo_vigencia = tiposVigencia()[0];
      if (p.valor !== '' && p.valor != null && Number.isFinite(Number(p.valor))) {
        c.valor = Number(p.valor);
        c.origens_sei.valor = { numero_sei: doc, nome: `${p.nome_doc || ''}${p.pagina ? ` (pág. ${p.pagina})` : ''}`.trim(), trecho: String(p.trecho || '').slice(0, 240) };
      }
      if (termino) {
        c.origens_sei.termino_vigencia = { numero_sei: doc, nome: `${p.nome_doc || ''}${p.pagina ? ` (pág. ${p.pagina})` : ''}`.trim(), trecho: String(p.trecho || '').slice(0, 240) };
        editados.add('termino_vigencia');
      }
      if (inicio) {
        c.origens_sei.inicio_vigencia = { numero_sei: doc, nome: `${p.nome_doc || ''}${p.pagina ? ` (pág. ${p.pagina})` : ''}`.trim(), trecho: String(p.trecho || '').slice(0, 240) };
        editados.add('inicio_vigencia');
      }
      if (meses) editados.add('vigencia_meses');
    }
    marcarDoc(doc, p.nome_doc, 'vigencia');
  }

  for (const d of selecao.documentos || []) {
    if (d.categoria === 'Ignorar') continue;
    const ch = d.id || d.numero_sei || d.nome;
    const idx = c.documentos_sei.findIndex((x) => (x.id || x.numero_sei || x.nome) === ch);
    const prev = idx >= 0 ? c.documentos_sei[idx] : null;
    const extras = [...(appliedByDoc.get(d.numero_sei || d.nome) || [])];
    const reg = {
      id: String(d.id || prev?.id || ''),
      numero_sei: String(d.numero_sei || prev?.numero_sei || ''),
      nome: String(d.nome || prev?.nome || ''),
      categoria: String(d.categoria || prev?.categoria || ''),
      campos: [...new Set([...(prev?.campos || []), ...extras])],
      lido_em: d.lido_em || new Date().toISOString(),
    };
    if (idx >= 0) c.documentos_sei[idx] = reg;
    else c.documentos_sei.push(reg);
  }

  c.campos_editados = [...editados];
  c.ultima_extracao_em = new Date().toISOString();
  const final = normalizar(c);
  if (base) {
    if (!vazio(antigo.valor) && comparavel(antigo.valor) !== comparavel(final.valor)) {
      final.historico_valor = [...(antigo.historico_valor || []), { em: todayISO(), motivo: ctx.motivo || 'Revisão extração SEI', doc_sei: final.origens_sei.valor?.numero_sei || '', de: antigo.valor, para: final.valor }];
    }
    final.log_auditoria = [...(antigo.log_auditoria || []), ...diffAuditoria(antigo, final, { usuario: ctx.usuario, doc: ctx.doc || '' })];
  }
  return final;
}

// Documents in the process tree that are not registered yet. Returns true when the contract changed.
export function registrarArvore(c, docs) {
  const conhecidos = new Set([...(c.docs_tratados || []), ...(c.docs_novos || []).map((d) => d.id)]);
  const novos = docs.filter((d) => !conhecidos.has(d.id)
    && contemTermo(d.nome, CFG.termos.novos_documentos) && !contemTermo(d.nome, CFG.termos.ignorar));
  if (!novos.length) return false;
  c.docs_novos = [...(c.docs_novos || []), ...novos.map((d) => ({ id: d.id, nome: d.nome, numero_sei: d.numero_sei || '' }))];
  return true;
}

export function tratarDocumento(c, docId) {
  c.docs_novos = (c.docs_novos || []).filter((d) => d.id !== docId);
  c.docs_tratados = [...new Set([...(c.docs_tratados || []), docId])];
}
