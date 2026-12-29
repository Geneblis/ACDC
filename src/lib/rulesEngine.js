// Business rules engine RN01–RN06.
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

// RF02.2 — severity by days left (5 = lowest). Expired documents sit between D-30 and D-60.
const gravidadePorDias = (dias) => (dias < 0 ? 0 : dias <= 3 ? 1 : dias <= 30 ? 2 : dias <= 60 ? 4 : 5);

// RN03 / RN04 — alert code + traffic light (RF02.3).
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

export function docVencido(doc, hoje = todayISO()) {
  return doc.status === 'Vencido' || (!!parseISO(doc.data_validade) && doc.data_validade < hoje);
}

export function listarPendencias({ contratos = [], filaB = [] }, hoje = todayISO()) {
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
  for (const r of filaB) {
    const c = contratos.find((x) => x.id === r.contrato_id);
    if (!c || r.status !== 'Em andamento') continue;
    const checklist = r.checklist || [];
    for (const doc of checklist.filter((d) => docVencido(d, hoje))) {
      itens.push({
        ...base(c), gravidade: 3, tipo: 'DOC_VENCIDO', fila_id: r.id, doc_nome: doc.nome, doc_link: doc.link,
        dias: parseISO(doc.data_validade) ? diffDays(hoje, doc.data_validade) : null,
      });
    }
    const dias = parseISO(c.termino_vigencia) ? diffDays(hoje, c.termino_vigencia) : null;
    const pendentes = checklist.filter((d) => d.status === 'Pendente' && !docVencido(d, hoje));
    if (pendentes.length && dias !== null && dias <= CFG.alertas.documento_pendente_dias) {
      itens.push({ ...base(c), gravidade: 3, tipo: 'DOC_PENDENTE', fila_id: r.id, dias, doc_nome: pendentes.map((d) => d.nome).join('; ') });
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

const sequencia = (fila) => CFG.assinaturas[fila === 'A' ? 'nova' : 'renovacao'];

// RN06 — sequential authorization steps. `concluir` false = undoing a step.
export function podeMarcarPasso(fila, pad, passoId, { nomes = [], concluir = true } = {}) {
  const seq = sequencia(fila);
  const idx = seq.findIndex((p) => p.id === passoId);
  const negar = (motivo) => ({ ok: false, regra: 'RN06', motivo, norma: CFG.normas.RN06 });
  if (idx < 0) return { ok: false, motivo: 'Passo desconhecido.' };
  if (!concluir) {
    const depois = seq.slice(idx + 1).find((p) => pad?.[p.id]?.concluido);
    return depois ? negar(`Desmarque antes: ${depois.nome}.`) : { ok: true };
  }
  const antes = seq.slice(0, idx).find((p) => !pad?.[p.id]?.concluido);
  if (antes) return negar(`Conclua antes: ${antes.nome}.`);
  const distintos = new Set(nomes.map((n) => n.trim().toLowerCase()).filter(Boolean)).size;
  if (seq[idx].assinantes > distintos) return negar(`Informe ${seq[idx].assinantes} assinantes diferentes.`);
  return { ok: true };
}

// RN06 — the queue step "pad" only closes after the authorities signed.
export function podeConcluirEtapa(fila, reg, etapaId) {
  if (etapaId !== 'pad') return { ok: true };
  const falta = sequencia(fila).find((p) => p.assinantes && !reg.pad?.[p.id]?.concluido);
  return falta ? { ok: false, regra: 'RN06', motivo: `Conclua antes: ${falta.nome}.`, norma: CFG.normas.RN06 } : { ok: true };
}
