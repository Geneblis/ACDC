// Text search helpers and sector recognition based on the sectors the user registered.

import { CFG } from './config.js';

export const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const palavras = (s) => ` ${semAcento(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;

export function contemTermo(texto, termos = []) {
  const t = palavras(texto);
  return termos.some((x) => t.includes(palavras(x)));
}

const nomesDe = (s) => [s.sigla, s.nome, ...s.termos].filter(Boolean);

// Sector mentioned in a text (whole words, accents ignored) or null.
export function reconhecerSetor(texto) {
  return CFG.setores.find((s) => contemTermo(texto, nomesDe(s))) || null;
}

export function buscarSetor(valor) {
  const v = semAcento(valor).trim();
  return v ? CFG.setores.find((s) => nomesDe(s).some((n) => semAcento(n) === v)) || null : null;
}

// Extra words that let a search for any of its terms find records of that sector.
export function textoDoSetor(valor) {
  const s = buscarSetor(valor);
  return s ? nomesDe(s).join(' ') : String(valor ?? '');
}
