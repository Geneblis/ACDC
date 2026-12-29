// Business rules engine RN01–RN06 (DRS section 3).
// Pure functions only: no chrome.* or DOM access, so it can be unit tested.
// RN07–RN09: register extra rules with registrarRegra() without touching UI code.

import { STATUS_INATIVOS, TIPOS_VIGENCIA, PAD_SEQUENCIA } from './constants.js';
import { addDays, calcTermino, diffDays, monthsBetween, todayISO } from './dates.js';

export const LIMITE_MESES = 60;
export const CICLO_PADRAO_MESES = 12;
export const MAX_ADITIVOS = 4;

export const NORMAS = {
  RN01: 'Art. 71 da Lei nº 13.303/2016: vigência máxima de 60 meses a partir da data de celebração.',
  RN04: 'Último ciclo (5º ano): renovação ordinária bloqueada. Planejar nova contratação (Fila A).',
  RN05: 'Orientação ASJUR/SUJUR: Atestado de Capacidade Técnica não se exige na renovação.',
  RN06: 'Regulamento interno de contratações: ordem obrigatória de assinatura da PAD.',
};

export function cicloAtual(c) {
  if (Number.isInteger(c.ciclo_atual)) return c.ciclo_atual;
  const i = TIPOS_VIGENCIA.indexOf(c.tipo_vigencia);
  return i < 0 ? 0 : i;
}

export function vigenciaAcumulada(c) {
  if (!c.data_celebracao || !c.termino_vigencia) return 0;
  return Math.max(0, monthsBetween(c.data_celebracao, addDays(c.termino_vigencia, 1)));
}

// RN01 + RN04: can this contract receive another ordinary renewal?
export function avaliarRenovacao(c, meses = CICLO_PADRAO_MESES) {
  if (!c.data_celebracao || !c.termino_vigencia) {
    return { ok: false, regra: null, motivo: 'Informe DATA CELEBRAÇÃO e TÉRMINO VIGÊNCIA.' };
  }
  if (cicloAtual(c) >= MAX_ADITIVOS) {
    return { ok: false, regra: 'RN04', motivo: 'Contrato no último ciclo.', norma: NORMAS.RN04 };
  }
  const inicio = addDays(c.termino_vigencia, 1);
  const termino = calcTermino(inicio, meses);
  const acumulada = monthsBetween(c.data_celebracao, addDays(termino, 1));
  if (acumulada > LIMITE_MESES) {
    return { ok: false, regra: 'RN01', motivo: `Renovação levaria a ${acumulada} meses.`, norma: NORMAS.RN01 };
  }
  return { ok: true, projecao: { inicio, termino, acumulada, ciclo: cicloAtual(c) + 1 } };
}

export function emUltimoCiclo(c) {
  const r = avaliarRenovacao(c);
  return r.regra === 'RN04' || r.regra === 'RN01';
}

// RN03 / RN04 — alert code + traffic light (RF02.3).
export function calcAlerta(c, hoje = todayISO()) {
  if (STATUS_INATIVOS.includes(c.status) || !c.termino_vigencia) {
    return { codigo: null, dias: null, semaforo: 'neutro' };
  }
  const dias = diffDays(hoje, c.termino_vigencia);
  const ultimo = emUltimoCiclo(c);
  let codigo = 'OK';
  if (dias < 0) codigo = 'VENCIDO';
  else if (dias <= 3) codigo = 'D-3';
  else if (!ultimo && dias <= 30) codigo = 'D-30';
  else if (ultimo && dias <= 60) codigo = 'D-60';
  else if (dias <= 90) codigo = 'D-90';

  let semaforo = dias < 30 ? 'vermelho' : dias <= 90 ? 'amarelo' : 'verde';
  if (ultimo && dias >= 0) semaforo = 'roxo';
  return { codigo, dias, ultimoCiclo: ultimo, semaforo };
}

// RF02.2 — severity order for the triage panel.
export const GRAVIDADE = { VENCIDO: 0, 'D-3': 1, 'D-30': 2, DOC_VENCIDO: 3, 'D-60': 4, 'D-90': 5 };

export function listarPendencias({ contratos = [], filaB = [] }, hoje = todayISO()) {
  const itens = [];
  for (const c of contratos) {
    const a = calcAlerta(c, hoje);
    if (a.codigo && a.codigo !== 'OK') {
      itens.push({ gravidade: GRAVIDADE[a.codigo], tipo: a.codigo, contrato_id: c.id, numero_contrato: c.numero_contrato, fornecedor: c.fornecedor, dias: a.dias });
    }
  }
  for (const r of filaB) {
    for (const doc of r.checklist || []) {
      if (doc.data_validade && diffDays(hoje, doc.data_validade) < 0) {
        const c = contratos.find((x) => x.id === r.contrato_id) || {};
        itens.push({ gravidade: GRAVIDADE.DOC_VENCIDO, tipo: 'DOC_VENCIDO', contrato_id: c.id, numero_contrato: c.numero_contrato, fornecedor: c.fornecedor, doc_id: doc.id, dias: diffDays(hoje, doc.data_validade) });
      }
    }
    // TODO: "Pendente próximo ao prazo" (RF02.1) — make threshold configurable.
  }
  return itens.sort((a, b) => a.gravidade - b.gravidade || a.dias - b.dias);
}

// RN05 — Atestado de Capacidade Técnica only in Fila A.
export function atestadoPermitido(fila) {
  return fila === 'A';
}

// RN06 — sequential PAD steps.
export function podeMarcarPasso(fila, pad, passoId, dados = {}) {
  const seq = PAD_SEQUENCIA[fila];
  const idx = seq.findIndex((p) => p.id === passoId);
  if (idx < 0) return { ok: false, motivo: 'Passo desconhecido.' };
  for (let i = 0; i < idx; i++) {
    if (!pad?.[seq[i].id]?.concluido) {
      return { ok: false, regra: 'RN06', motivo: `Conclua antes: ${seq[i].nome}.`, norma: NORMAS.RN06 };
    }
  }
  const passo = seq[idx];
  if (passo.exigeDiretores && (dados.diretores || []).filter(Boolean).length < passo.exigeDiretores) {
    return { ok: false, regra: 'RN06', motivo: `Informe ${passo.exigeDiretores} diretores.`, norma: NORMAS.RN06 };
  }
  return { ok: true };
}

// TODO: aplicarAditivo(contrato, ta) — RN02 cycle history (Ciclo 0..4).
// TODO: promoverFilaA(registro) — RF06.2, creates Vigente contract in Ciclo 0.

const regrasExtras = new Map();
export function registrarRegra(codigo, fn) {
  regrasExtras.set(codigo, fn);
}
export function avaliarRegrasExtras(contexto) {
  return [...regrasExtras].map(([codigo, fn]) => ({ codigo, ...fn(contexto) }));
}
