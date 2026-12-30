// Business rules engine RN01–RN04.
// Pure functions only: no chrome.* or DOM access, so it can be unit tested. Limits come from CFG.

import { CFG } from './config.js';
import { STATUS_INATIVOS } from './constants.js';
import { addDays, calcTermino, diffDays, monthsBetween, parseISO, todayISO } from './dates.js';

// Read from the text, not from the list, so lowering the renewals limit never makes an old contract look new.
export function cicloAtual(c) {
  return Number(/^(\d+)º/.exec(c.tipo_vigencia || '')?.[1] || 0);
}

// Latest valid expiration date considering both termino_vigencia and all extensions in ciclos.
export function terminoEfetivo(c) {
  const candidatas = [
    c?.termino_vigencia,
    ...((Array.isArray(c?.ciclos) ? c.ciclos : []).map((x) => x?.termino)),
  ].filter((d) => typeof d === 'string' && parseISO(d));
  return candidatas.length ? candidatas.sort().at(-1) : '';
}

export function vigenciaAcumulada(c) {
  const termino = terminoEfetivo(c);
  if (!parseISO(c.data_celebracao) || !termino) return 0;
  return Math.max(0, monthsBetween(c.data_celebracao, addDays(termino, 1)));
}

// RN01 + RN04: can this contract receive another ordinary renewal?
export function avaliarRenovacao(c, meses = CFG.vigencia.ciclo_meses) {
  const terminoAtual = terminoEfetivo(c);
  if (!parseISO(c.data_celebracao) || !terminoAtual) {
    return { ok: false, regra: null, motivo: 'Informe DATA CELEBRAÇÃO e TÉRMINO VIGÊNCIA.' };
  }
  if (cicloAtual(c) >= CFG.vigencia.max_aditivos) {
    return { ok: false, regra: 'RN04', motivo: 'Contrato no último ciclo.', norma: CFG.normas.RN04 };
  }
  const inicio = addDays(terminoAtual, 1);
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

// RN03 / RN04 — alert code + traffic light using the latest extension (aditivo) date.
export function calcAlerta(c, hoje = todayISO()) {
  const termino = terminoEfetivo(c);
  if (STATUS_INATIVOS.includes(c.status) || !termino) {
    return { codigo: null, dias: null, semaforo: 'neutro', termino: '' };
  }
  const dias = diffDays(hoje, termino);
  const ultimo = emUltimoCiclo(c);
  const marcos = ultimo ? CFG.alertas.ultimo_ciclo : CFG.alertas.ordinaria;
  const marco = Math.min(...marcos.filter((m) => dias <= m));
  const codigo = dias < 0 ? 'VENCIDO' : Number.isFinite(marco) ? `D-${marco}` : 'OK';

  let semaforo = dias < 30 ? 'vermelho' : dias <= 90 ? 'amarelo' : 'verde';
  if (ultimo && dias >= 0) semaforo = 'roxo';
  return { codigo, dias, ultimoCiclo: ultimo, semaforo, gravidade: gravidadePorDias(dias), termino };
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
