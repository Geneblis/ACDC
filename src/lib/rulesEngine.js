// Business rules engine RN01–RN04.
// Pure functions only: no chrome.* or DOM access, so it can be unit tested. Limits come from CFG.

import { CFG } from './config.js';
import { STATUS_INATIVOS } from './constants.js';
import { addDays, calcTermino, diffDays, monthsBetween, parseISO, todayISO } from './dates.js';

// Read from the text, not from the list, so lowering the renewals limit never makes an old contract look new.
export function cicloAtual(c) {
  return Number(/^(\d+)º/.exec(c.tipo_vigencia || '')?.[1] || 0);
}

export function vigenciaAcumulada(c) {
  if (!parseISO(c.data_celebracao) || !parseISO(c.termino_vigencia)) return 0;
  return Math.max(0, monthsBetween(c.data_celebracao, addDays(c.termino_vigencia, 1)));
}

// RN01 + RN04: can this contract receive another ordinary renewal?
export function avaliarRenovacao(c, meses = CFG.vigencia.ciclo_meses) {
  if (!parseISO(c.data_celebracao) || !parseISO(c.termino_vigencia)) {
    return { ok: false, regra: null, motivo: 'Informe DATA CELEBRAÇÃO e TÉRMINO VIGÊNCIA.' };
  }
  if (cicloAtual(c) >= CFG.vigencia.max_aditivos) {
    return { ok: false, regra: 'RN04', motivo: 'Contrato no último ciclo.', norma: CFG.normas.RN04 };
  }
  const inicio = addDays(c.termino_vigencia, 1);
  const termino = calcTermino(inicio, meses);
  const acumulada = monthsBetween(c.data_celebracao, addDays(termino, 1));
  if (acumulada > CFG.vigencia.limite_meses) {
    return { ok: false, regra: 'RN01', motivo: `Renovação levaria a ${acumulada} meses; o limite é ${CFG.vigencia.limite_meses}.`, norma: CFG.normas.RN01 };
  }
  return { ok: true, projecao: { inicio, termino, acumulada, ciclo: cicloAtual(c) + 1 } };
}

export function emUltimoCiclo(c) {
  return ['RN04', 'RN01'].includes(avaliarRenovacao(c).regra);
}

// Severity by days left (0 = most severe).
const gravidadePorDias = (dias) => (dias < 0 ? 0 : dias <= 3 ? 1 : dias <= 30 ? 2 : dias <= 60 ? 4 : 5);

// RN03 / RN04 — alert code + traffic light.
export function calcAlerta(c, hoje = todayISO()) {
  if (STATUS_INATIVOS.includes(c.status) || !parseISO(c.termino_vigencia)) {
    return { codigo: null, dias: null, semaforo: 'neutro' };
  }
  const dias = diffDays(hoje, c.termino_vigencia);
  const ultimo = emUltimoCiclo(c);
  const marcos = ultimo ? CFG.alertas.ultimo_ciclo : CFG.alertas.ordinaria;
  const marco = Math.min(...marcos.filter((m) => dias <= m));
  const codigo = dias < 0 ? 'VENCIDO' : Number.isFinite(marco) ? `D-${marco}` : 'OK';

  let semaforo = dias < 30 ? 'vermelho' : dias <= 90 ? 'amarelo' : 'verde';
  if (ultimo && dias >= 0) semaforo = 'roxo';
  return { codigo, dias, ultimoCiclo: ultimo, semaforo, gravidade: gravidadePorDias(dias) };
}

export function listarPendencias({ contratos = [] }, hoje = todayISO()) {
  const itens = [];
  const base = (c) => ({ contrato_id: c.id, numero_contrato: c.numero_contrato, fornecedor: c.fornecedor });
  for (const c of contratos) {
    const a = calcAlerta(c, hoje);
    if (a.codigo && a.codigo !== 'OK') {
      itens.push({ ...base(c), gravidade: a.gravidade, tipo: a.codigo, dias: a.dias, ultimoCiclo: a.ultimoCiclo });
    }
    for (const doc of c.docs_novos || []) {
      itens.push({ ...base(c), gravidade: 6, tipo: 'NOVO_DOC', dias: null, doc_id: doc.id, doc_nome: doc.nome });
    }
  }
  return itens.sort((a, b) => a.gravidade - b.gravidade || (a.dias ?? 0) - (b.dias ?? 0));
}

// RN03 — D-90 moves an ordinary contract to "Em renovação". Mutates db; returns true when something changed.
export function atualizarStatusAutomatico(db, hoje = todayISO()) {
  let mudou = false;
  for (const c of db.contratos) {
    if (c.status !== 'Vigente') continue;
    const a = calcAlerta(c, hoje);
    if (a.codigo && a.codigo !== 'OK' && a.dias >= 0 && !a.ultimoCiclo) {
      c.status = 'Em renovação';
      mudou = true;
    }
  }
  return mudou;
}
