// New processes: what is in "Controle de Processos" that this user has not opened yet. Pure functions.
// vistos = { inicio: ms, ids: { [idProcesso]: { em: ms, base?: true, analisado?: true } } }

import { CFG } from './config.js';
import { contemTermo, reconhecerSetor } from './setores.js';

const DIA = 86_400_000;
const PRAZO_VISTOS = 180 * DIA;
const MAX_VISTOS = 5000;

export const vistosVazio = (agora = Date.now()) => ({ inicio: agora, ids: {} });

export function podarVistos(vistos, agora = Date.now()) {
  const entradas = Object.entries(vistos?.ids || {})
    .filter(([, v]) => v && typeof v.em === 'number' && agora - v.em <= PRAZO_VISTOS);
  if (entradas.length > MAX_VISTOS) {
    entradas.sort((a, b) => b[1].em - a[1].em);
    entradas.length = MAX_VISTOS;
  }
  return { ...vistos, ids: Object.fromEntries(entradas) };
}

// Red in SEI = nobody in the unit opened it. Otherwise it is new when this browser never opened it.
export function ehNovo(p, vistos) {
  const v = vistos.ids[p.id];
  return p.vermelho ? !v?.analisado : !v;
}

// On the first day, processes the unit had already opened become the baseline, or everything would look new.
export function registrarLista(processos, vistos, agora = Date.now()) {
  const ids = { ...vistos.ids };
  for (const p of processos) {
    const v = ids[p.id];
    if (p.vermelho) continue;
    if (!v && agora - vistos.inicio < DIA) ids[p.id] = { em: agora, base: true };
    // Opened by the unit after being dismissed: the next time it turns red it is new again.
    else if (v?.analisado) ids[p.id] = { em: agora };
    // Active seen process still listed: refresh timestamp so 180d pruning does not re-flag it as new.
    else if (v) ids[p.id] = { ...v, em: agora };
  }
  return podarVistos({ ...vistos, ids }, agora);
}

export function descrever(p) {
  const texto = `${p.tipo} ${p.especificacao}`;
  return { ...p, relacionado: contemTermo(texto, CFG.termos.contrato), setor: reconhecerSetor(texto)?.sigla || '' };
}

// Listing pages are partial (SEI paginates), so keep what other pages showed in the last 12 hours.
export function juntarListas(anterior = [], atual = [], agora = Date.now()) {
  const m = new Map(anterior.filter((p) => agora - p.em < DIA / 2).map((p) => [p.id, p]));
  for (const p of atual) m.set(p.id, { ...p, em: agora });
  return [...m.values()].slice(-500);
}
