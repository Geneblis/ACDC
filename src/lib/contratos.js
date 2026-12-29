// Contract domain operations. Pure functions (no chrome.* / DOM): easy to unit test.

import {
  CAMPOS_INVENTARIO, CAMPOS_AUDITADOS, TIPOS_VIGENCIA,
  ETAPAS_FILA_A, CHECKLIST_RENOVACAO,
} from './constants.js';
import { isValidCNPJ } from './cnpj.js';
import { calcTermino, todayISO } from './dates.js';
import { avaliarRenovacao, vigenciaAcumulada, LIMITE_MESES, CICLO_PADRAO_MESES } from './rulesEngine.js';

export const novoId = () => globalThis.crypto.randomUUID();

// RF05 — new inventory record with every field present.
export function novoContrato(dados = {}) {
  const c = {
    id: novoId(),
    status: 'Vigente',
    vigencia_meses: CICLO_PADRAO_MESES,
    tipo_vigencia: TIPOS_VIGENCIA[0],
    log_auditoria: [],
    historico_aditivos: [],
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
  if (!n.termino_vigencia && n.inicio_vigencia && Number(n.vigencia_meses) > 0) {
    n.termino_vigencia = calcTermino(n.inicio_vigencia, Number(n.vigencia_meses));
  }
  return n;
}

// RF05.3 / RN01 — returns blocking errors and non-blocking warnings.
export function validarContrato(c) {
  const erros = [];
  const avisos = [];
  if (!c.numero_contrato && !c.sei) erros.push('Informe o nº do contrato ou o nº SEI.');
  if (c.cnpj && !isValidCNPJ(c.cnpj)) erros.push('CNPJ inválido (dígito verificador).');
  if (c.inicio_vigencia && c.termino_vigencia && c.termino_vigencia < c.inicio_vigencia) {
    erros.push('Término da vigência anterior ao início.');
  }
  if (c.data_celebracao && c.termino_vigencia && vigenciaAcumulada(c) > LIMITE_MESES) {
    avisos.push(`Vigência acumulada de ${vigenciaAcumulada(c)} meses excede o limite de ${LIMITE_MESES} (RN01).`);
  }
  return { erros, avisos };
}

// RF08 — audit entries for changes in audited fields.
export function diffAuditoria(antigo, novo, { usuario = 'desconhecido', doc = '' } = {}) {
  const em = new Date().toISOString();
  return CAMPOS_AUDITADOS
    .filter((k) => String(antigo[k] ?? '') !== String(novo[k] ?? ''))
    .map((k) => ({ em, usuario, campo: k, anterior: antigo[k] ?? '', novo: novo[k] ?? '', doc_sei: doc }));
}

// Upsert a contract keeping the audit log append-only. Mutates and returns db.
export function salvarContrato(db, dados, ctx = {}) {
  const i = db.contratos.findIndex((x) => x.id === dados.id);
  if (i < 0) {
    db.contratos.push(novoContrato(dados));
    return db;
  }
  const antigo = db.contratos[i];
  const novo = normalizar({ ...antigo, ...dados });
  novo.log_auditoria = [...(antigo.log_auditoria || []), ...diffAuditoria(antigo, novo, ctx)];
  db.contratos[i] = novo;
  return db;
}

// RN02 / RN01 / RN04 — apply an amendment (Termo Aditivo) moving the contract to the next cycle.
export function aplicarAditivo(c, ta = {}) {
  const meses = Number(ta.meses) || CICLO_PADRAO_MESES;
  const av = avaliarRenovacao(c, meses);
  if (!av.ok) return av;
  const p = av.projecao;
  const novo = {
    ...c,
    inicio_vigencia: p.inicio,
    termino_vigencia: p.termino,
    vigencia_meses: meses,
    ciclo_atual: p.ciclo,
    tipo_vigencia: TIPOS_VIGENCIA[p.ciclo] || c.tipo_vigencia,
    status: 'Vigente',
  };
  novo.historico_aditivos = [...(c.historico_aditivos || []), {
    ta: ta.numero || '', data: ta.data || '', resumo: ta.resumo || '', inicio: p.inicio, termino: p.termino, meses,
  }];
  if (ta.resumo || ta.numero) {
    const linha = `TA ${ta.numero || 's/n'}${ta.data ? ` (${ta.data})` : ''}${ta.resumo ? `: ${ta.resumo}` : ''}`;
    novo.objeto_aditado = [c.objeto_aditado, linha].filter(Boolean).join('\n');
  }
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

// RF07 — renewal queue record with the 11 contractor documents (no Atestado: RN05).
export function novaFilaB(contratoId) {
  return {
    id: novoId(), contrato_id: contratoId, criado_em: todayISO(), status: 'Em andamento',
    checklist: CHECKLIST_RENOVACAO.map((d) => ({ id: d.id, nome: d.nome, status: 'Pendente', data_validade: '', link: '' })),
    etapas: {}, pad: {}, ta: {},
  };
}

// RF06.2 — turn a finished Fila A record into a Vigente contract (Ciclo 0).
export function promoverFilaA(reg) {
  const ultima = ETAPAS_FILA_A[ETAPAS_FILA_A.length - 1];
  if (reg.promovido_contrato_id) return { ok: false, motivo: 'Já promovido ao inventário.' };
  if (!reg.etapas?.[ultima.id]?.concluida) return { ok: false, motivo: `Conclua a etapa final (${ultima.nome}) antes de promover.` };
  if (!reg.numero_contrato) return { ok: false, motivo: 'Informe o nº do contrato.' };
  if (!reg.data_celebracao) return { ok: false, motivo: 'Informe a data de celebração.' };
  const contrato = novoContrato({
    numero_processo_age: reg.numero_processo, sei: reg.sei, modalidade: reg.modalidade,
    numero_contrato: reg.numero_contrato, fornecedor: reg.fornecedor, cnpj: reg.cnpj, objeto: reg.objeto,
    data_celebracao: reg.data_celebracao, inicio_vigencia: reg.data_celebracao,
    data_publicacao: reg.data_publicacao, setor_responsavel: reg.setor_responsavel,
    tipo_vigencia: TIPOS_VIGENCIA[0], vigencia_meses: CICLO_PADRAO_MESES, ciclo_atual: 0,
  });
  return { ok: true, contrato };
}

// Progress helper: [done, total].
export function progresso(def, dados = {}) {
  return [def.filter((e) => dados[e.id]?.concluida).length, def.length];
}
