// Contract domain operations. Pure functions (no chrome.* / DOM): easy to unit test.

import { CFG } from './config.js';
import { CAMPOS_INVENTARIO, CAMPOS_AUDITADOS, PAPEIS_CONTATO, tiposVigencia, rotulo } from './constants.js';
import { isValidCNPJ, onlyDigits } from './cnpj.js';
import { calcTermino, todayISO, formatBR, parseISO } from './dates.js';
import { avaliarRenovacao, cicloAtual, vigenciaAcumulada, podeMarcarPasso } from './rulesEngine.js';
import { contemTermo } from './setores.js';

export const novoId = () => globalThis.crypto.randomUUID();

const LISTAS = ['naturezas_despesa', 'objeto_aditado', 'ciclos', 'historico_valor', 'historico_cnpj', 'log_auditoria', 'docs_novos', 'docs_tratados'];

// RF05 — new inventory record with every field present.
export function novoContrato(dados = {}) {
  const c = {
    id: novoId(),
    status: 'Vigente',
    vigencia_meses: CFG.vigencia.ciclo_meses,
    tipo_vigencia: tiposVigencia()[0],
    contatos: {},
    ultimo_recebimento_sei: null,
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

// RF05.2 — one "code - description" per line <-> list.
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

// RF05.3 / RN01 — returns blocking errors and non-blocking warnings.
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

// RF08 — audit entries for changes in audited fields.
export function diffAuditoria(antigo, novo, { usuario = 'desconhecido', doc = '' } = {}) {
  const em = new Date().toISOString();
  return CAMPOS_AUDITADOS
    .filter((k) => comparavel(antigo[k]) !== comparavel(novo[k]))
    .map((k) => ({ em, usuario, campo: k, anterior: paraLog(k, antigo[k]), novo: paraLog(k, novo[k]), doc_sei: doc }));
}

// Upsert a contract keeping the audit log append-only and the value/CNPJ history. Mutates and returns db.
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
  novo.log_auditoria = [...(antigo.log_auditoria || []), ...diffAuditoria(antigo, novo, ctx)];
  db.contratos[i] = novo;
  return db;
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

// RF06 — new-contract queue record.
export function novaFilaA(dados = {}) {
  return {
    id: novoId(), criado_em: todayISO(), status: 'Em andamento',
    sei: '', numero_processo: '', fornecedor: '', cnpj: '', objeto: '', modalidade: '',
    setor_responsavel: '', numero_contrato: '', data_celebracao: '', data_publicacao: '',
    etapas: {}, pad: {}, atestado: { status: 'Pendente', data_validade: '', link: '' },
    ...dados,
  };
}

// RN04 — plan a new procurement from a contract in its last cycle.
export function filaADoContrato(c) {
  return novaFilaA({
    objeto: c.objeto, modalidade: '', setor_responsavel: c.setor_responsavel, origem_contrato_id: c.id,
    observacao: `Substitui o contrato ${c.numero_contrato || c.sei}.`,
  });
}

// RF07 — renewal queue record with the contractor documents (no technical certificate: RN05).
export function novaFilaB(contratoId) {
  return {
    id: novoId(), contrato_id: contratoId, criado_em: todayISO(), status: 'Em andamento',
    checklist: CFG.documentos_renovacao
      .filter((d) => d.id !== CFG.documento_exclusivo_nova.id)
      .map((d) => ({ id: d.id, nome: d.nome, status: 'Pendente', data_validade: '', link: '' })),
    etapas: {}, pad: {},
  };
}

// RN06 — a renewal only finishes with the whole authorization sequence done.
export function podeConcluirRenovacao(reg) {
  const ultimo = CFG.assinaturas.renovacao.at(-1);
  if (reg.pad?.[ultimo.id]?.concluido) return { ok: true };
  const r = podeMarcarPasso('B', reg.pad, ultimo.id, { nomes: Array.from({ length: 10 }, (_, i) => `x${i}`) });
  return { ok: false, motivo: r.ok ? `Conclua antes: ${ultimo.nome}.` : r.motivo, norma: CFG.normas.RN06 };
}

// RF06.2 — turn a finished Fila A record into a Vigente contract (Ciclo 0).
export function promoverFilaA(reg) {
  const ultima = CFG.etapas_nova.at(-1);
  if (reg.promovido_contrato_id) return { ok: false, motivo: 'Já promovido ao inventário.' };
  if (!reg.etapas?.[ultima.id]?.concluida) return { ok: false, motivo: `Conclua a etapa final (${ultima.nome}) antes de promover.` };
  if (!reg.numero_contrato) return { ok: false, motivo: 'Informe o nº do contrato.' };
  if (!reg.data_celebracao) return { ok: false, motivo: 'Informe a data de celebração.' };
  return {
    ok: true,
    contrato: novoContrato({
      numero_processo: reg.numero_processo, sei: reg.sei, modalidade: reg.modalidade,
      numero_contrato: reg.numero_contrato, fornecedor: reg.fornecedor, cnpj: reg.cnpj, objeto: reg.objeto,
      data_celebracao: reg.data_celebracao, inicio_vigencia: reg.data_celebracao,
      data_publicacao: reg.data_publicacao, setor_responsavel: reg.setor_responsavel,
    }),
  };
}

// RF04.5 — documents in the process tree that are not registered yet. Returns true when the contract changed.
export function registrarArvore(c, docs) {
  const conhecidos = new Set([...(c.docs_tratados || []), ...(c.docs_novos || []).map((d) => d.id)]);
  const novos = docs.filter((d) => !conhecidos.has(d.id)
    && contemTermo(d.nome, CFG.termos.novos_documentos) && !contemTermo(d.nome, CFG.termos.ignorar));
  if (!novos.length) return false;
  c.docs_novos = [...(c.docs_novos || []), ...novos.map((d) => ({ id: d.id, nome: d.nome }))];
  return true;
}

export function tratarDocumento(c, docId) {
  c.docs_novos = (c.docs_novos || []).filter((d) => d.id !== docId);
  c.docs_tratados = [...new Set([...(c.docs_tratados || []), docId])];
}

// Progress helper: [done, total].
export function progresso(def, dados = {}) {
  return [def.filter((e) => dados[e.id]?.concluida).length, def.length];
}
