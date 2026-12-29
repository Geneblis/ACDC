// RF04 — regex extraction from SEI text. Pure functions.
// Each extractor returns { valor, trecho } so the UI can show the source (RF04.4).

import { isValidCNPJ, formatCNPJ } from './cnpj.js';

const norm = (t) => String(t || '').replace(/\s+/g, ' ');
const trecho = (t, i, len) => t.slice(Math.max(0, i - 80), i + len + 80);

export function extrairCNPJ(texto) {
  const t = norm(texto);
  for (const m of t.matchAll(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g)) {
    if (isValidCNPJ(m[0])) return { valor: formatCNPJ(m[0]), trecho: trecho(t, m.index, m[0].length) };
  }
  return null;
}

export function extrairNumeroContrato(texto) {
  const t = norm(texto);
  const m = /contrato\s*(?:n[º°o.]*\s*)?(\d{1,4}\s*\/\s*\d{4})/i.exec(t);
  return m ? { valor: m[1].replace(/\s/g, ''), trecho: trecho(t, m.index, m[0].length) } : null;
}

export function extrairValor(texto) {
  const t = norm(texto);
  const m = /(?:valor|preço)[^.]{0,100}?R\$\s*([\d.]+,\d{2})/i.exec(t) || /R\$\s*([\d.]+,\d{2})/.exec(t);
  if (!m) return null;
  return { valor: Number(m[1].replace(/\./g, '').replace(',', '.')), trecho: trecho(t, m.index, m[0].length) };
}

export function extrairDataAssinatura(texto) {
  const t = norm(texto);
  const m = /(?:data\s+(?:(?:da|de)\s+)?(?:assinatura|celebração)|assinado\s+em|celebrado\s+em)[^0-9]{0,40}(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/i.exec(t);
  if (!m) return null;
  const valor = /^\d{4}-/.test(m[1])
    ? m[1]
    : `${m[1].slice(6)}-${m[1].slice(3, 5)}-${m[1].slice(0, 2)}`;
  return { valor, trecho: trecho(t, m.index, m[0].length) };
}

export function extrairVigencia(texto) {
  const t = norm(texto);
  const m = /(?:vigência|vigencia|prazo)[^.]{0,100}?(\d{1,3})\s*(?:\(\s*\w+\s*\)\s*)?(mes(?:es)?|m[eê]s(?:es)?|ano(?:s)?)/i.exec(t);
  if (!m) return null;
  const valor = Number(m[1]) * (/ano/i.test(m[2]) ? 12 : 1);
  return { valor, trecho: trecho(t, m.index, m[0].length) };
}

export function extrairObjeto(texto) {
  const t = norm(texto);
  const m = /(?:cl[aá]usula\s+primeira\s*[-–:]?\s*(?:do\s+)?objeto|do\s+objeto|objeto\s*:)\s*[:\-–]?\s*(.{20,600}?)(?=\s*(?:cl[aá]usula\s+(?:segunda|2[ªaº°])|1\.\s*[-–]|valor\s+do\s+contrato|vig[eê]ncia)\b|$)/i.exec(t);
  if (!m) return null;
  return { valor: m[1].trim(), trecho: trecho(t, m.index, m[0].length) };
}

export function extrairCamposContrato(texto) {
  return Object.fromEntries(
    Object.entries({
      numero_contrato: extrairNumeroContrato(texto),
      cnpj: extrairCNPJ(texto),
      valor: extrairValor(texto),
      data_celebracao: extrairDataAssinatura(texto),
      vigencia_meses: extrairVigencia(texto),
      objeto: extrairObjeto(texto),
    }).filter(([, resultado]) => resultado),
  );
}

// RF04.1 — onmouseover="return infraTooltipMostrar('especificação','tipo');"
export function parseTooltip(attr) {
  const m = /infraTooltipMostrar\('((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'/.exec(attr || '');
  return m ? { especificacao: m[1], tipo: m[2] } : null;
}

// RF04.5 — tree documents that may need registration.
export const RE_DOC_RELEVANTE = /aditivo|apostilamento|designa[çc][ãa]o de (gestor|fiscal)/i;

// TODO: PDF text via vendor/pdfjs (RF04.3).
