// RF04 — regex extraction from SEI text. Pure functions.
// Each extractor returns { valor, trecho } so the UI can show the source (RF04.4).
// Repetitions are bounded because the text comes from a web page (no catastrophic backtracking).

import { isValidCNPJ, formatCNPJ } from './cnpj.js';
import { parseBR, diaSemana, formatBR } from './dates.js';

export const LIMITE_TEXTO = 400_000;
const DATA = String.raw`\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}º?\s+de\s+[a-zç]{4,9}\s+de\s+\d{4}`;

const norm = (t) => String(t || '').slice(0, LIMITE_TEXTO).replace(/\s+/g, ' ');
const trecho = (t, i, len) => t.slice(Math.max(0, i - 80), i + len + 80).trim();
const achado = (valor, t, m) => ({ valor, trecho: trecho(t, m.index, m[0].length) });

export function extrairCNPJ(texto) {
  const t = norm(texto);
  // The supplier's CNPJ comes after "contratada"; the first one is usually the contracting body.
  const inicio = Math.max(0, t.search(/contratad[ao]\b/i));
  for (const base of [inicio, 0]) {
    for (const m of t.slice(base).matchAll(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g)) {
      if (isValidCNPJ(m[0])) return { valor: formatCNPJ(m[0]), trecho: trecho(t, base + m.index, m[0].length) };
    }
  }
  return null;
}

export function extrairNumeroContrato(texto) {
  const t = norm(texto);
  const m = /contrato\s*(?:administrativo\s*)?(?:n[º°o.]{0,3}\s*)?(\d{1,4}\s*\/\s*\d{4})/i.exec(t);
  return m ? achado(m[1].replace(/\s/g, ''), t, m) : null;
}

export function extrairNumeroProcesso(texto) {
  const t = norm(texto);
  const m = /processo\s+(?:administrativo|interno|licitat[óo]rio)?\s*n[º°o.]{0,3}\s*(\d[\d./-]{2,30}\d)/i.exec(t);
  return m ? achado(m[1], t, m) : null;
}

export function extrairFornecedor(texto) {
  const t = norm(texto);
  const m = /(?:contratad[ao]|fornecedor|interessados?)\s*:\s*([^,;:()]{3,150}?)(?=\s*(?:[,;()]|\s-\s|cnpj|inscrit|contratante|$))/i.exec(t)
    || /(?:e\s+(?:a|o)\s+empresa|raz[ãa]o\s+social\s*:?)\s+([^,;:()]{3,150}?)(?=\s*(?:[,;(]|\s-\s|cnpj|inscrit))/i.exec(t);
  return m ? achado(m[1].trim(), t, m) : null;
}

export function extrairModalidade(texto) {
  const t = norm(texto);
  const m = /(preg[ãa]o\s+eletr[ôo]nico|preg[ãa]o\s+presencial|preg[ãa]o|concorr[êe]ncia|dispensa(?:\s+de\s+licita[çc][ãa]o)?|inexigibilidade(?:\s+de\s+licita[çc][ãa]o)?)\s*(?:n[º°o.]{0,3}\s*)?(\d{1,5}\s*\/\s*\d{4})/i.exec(t);
  return m ? achado(`${m[1]} ${m[2].replace(/\s/g, '')}`, t, m) : null;
}

export function extrairValor(texto) {
  const t = norm(texto);
  const m = /(?:valor|preço)[^.]{0,100}?R\$\s*(\d[\d.]{0,20},\d{2})/i.exec(t) || /R\$\s*(\d[\d.]{0,20},\d{2})/.exec(t);
  return m ? achado(Number(m[1].replace(/\./g, '').replace(',', '.')), t, m) : null;
}

export function extrairNaturezas(texto) {
  const t = norm(texto);
  const ms = [...t.matchAll(/\b(\d\.\d\.\d{2}\.\d{2}(?:\.\d{2})?)\b(?:\s*[-–]\s*([^.;,\d]{3,80}))?/g)];
  if (!ms.length) return null;
  const vistos = new Map(ms.map((m) => [m[1], { codigo: m[1], descricao: (m[2] || '').trim() }]));
  return achado([...vistos.values()], t, ms[0]);
}

export function extrairDataAssinatura(texto) {
  const t = norm(texto);
  const m = new RegExp(String.raw`(?:data\s+(?:(?:da|de)\s+)?(?:assinatura|celebra[çc][ãa]o)|assinado\s+em|celebrado\s+em)[^0-9]{0,40}(${DATA})`, 'i').exec(t)
    || [...t.matchAll(/assinado\s+eletronicamente\s+por\s.{3,200}?,\s*em\s+(\d{1,2}\/\d{1,2}\/\d{4})/gi)].at(-1);
  const valor = m && parseBR(m[1]);
  return valor ? achado(valor, t, m) : null;
}

export function extrairPeriodo(texto) {
  const t = norm(texto);
  const m = new RegExp(String.raw`vig[êe]ncia.{0,150}?(${DATA})\s*(?:a|at[ée]|e)\s+(${DATA})`, 'i').exec(t);
  const inicio = m && parseBR(m[1]);
  const termino = m && parseBR(m[2]);
  return inicio && termino && termino > inicio
    ? { inicio: achado(inicio, t, m), termino: achado(termino, t, m) } : null;
}

export function extrairVigencia(texto) {
  const t = norm(texto);
  const m = /(?:vig[êe]ncia|prazo)[^.]{0,100}?(\d{1,3})\s*(?:\([^)]{1,30}\)\s*)?(m[eê]s(?:es)?|anos?)\b/i.exec(t);
  return m ? achado(Number(m[1]) * (/ano/i.test(m[2]) ? 12 : 1), t, m) : null;
}

export function extrairObjeto(texto) {
  const t = norm(texto);
  const m = /(?:cl[aá]usula\s+primeira\s*[-–:]?\s*(?:do\s+)?objeto|do\s+objeto|objeto\s*:|especifica[çc][ãa]o\s*:)\s*[:\-–]?\s*(.{10,600}?)(?=\s*(?:cl[aá]usula\s+(?:segunda|2[ªaº°])|1\.\s*[-–]|valor\s+do\s+contrato|vig[eê]ncia|interessados?\s*:)|$)/i.exec(t);
  return m ? achado(m[1].trim(), t, m) : null;
}

const emails = (t) => [...new Set(t.match(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,5}/g) || [])];

export function extrairContatos(texto) {
  const t = norm(texto);
  const fones = [...new Set(t.match(/\(\d{2}\)\s?9?\d{4}-\d{4}/g) || [])];
  const todos = [...emails(t), ...fones].slice(0, 20);
  return todos.length ? { valor: todos.join('; '), trecho: todos.join('; ') } : null;
}

// Certificates: "Validade: 27/01/2027", "Válida até 27/01/2027", "01/01/2027 a 30/01/2027".
export function extrairValidade(texto) {
  const t = norm(texto);
  const m = new RegExp(String.raw`v[áa]lid[ao](?:de)?[^0-9]{0,60}(?:(?:${DATA})\s*(?:a|at[ée])\s*)?(${DATA})`, 'i').exec(t);
  const valor = m && parseBR(m[1]);
  return valor ? achado(valor, t, m) : null;
}

// "Consultar Andamento" screen: when the unit received the process and who sent it.
export function extrairRecebimento(texto) {
  const linhas = String(texto || '').slice(0, LIMITE_TEXTO)
    .split(/(?=\b\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2})/)
    .map((l) => ({ l, m: /^(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})/.exec(l) }))
    .filter((x) => x.m && parseBR(x.m[1]))
    .map(({ l, m }) => ({ l: norm(l), data: parseBR(m[1]), hora: m[2] }));
  const chave = (x) => `${x.data} ${x.hora}`;
  const ultimo = (re, ate = '9999') => linhas.filter((x) => re.test(x.l) && chave(x) <= ate)
    .sort((a, b) => chave(b).localeCompare(chave(a)))[0];
  const rec = ultimo(/recebido na unidade/i);
  if (!rec) return null;
  const rem = ultimo(/remetido pela unidade/i, chave(rec));
  const unidade = rem ? /remetido pela unidade\s+(\S{1,80})/i.exec(rem.l)?.[1] || '' : '';
  return {
    valor: { data: rec.data, hora: rec.hora, dia_semana: diaSemana(rec.data), unidade_remetente: unidade },
    trecho: [rec.l, rem?.l].filter(Boolean).join(' | ').slice(0, 300),
  };
}

export const textoRecebimento = (r) => (r?.data
  ? `${formatBR(r.data)} ${r.hora} (${r.dia_semana})${r.unidade_remetente ? `, de ${r.unidade_remetente}` : ''}` : '');

export function extrairCamposContrato(texto) {
  const periodo = extrairPeriodo(texto);
  return Object.fromEntries(
    Object.entries({
      numero_processo: extrairNumeroProcesso(texto),
      numero_contrato: extrairNumeroContrato(texto),
      modalidade: extrairModalidade(texto),
      fornecedor: extrairFornecedor(texto),
      cnpj: extrairCNPJ(texto),
      objeto: extrairObjeto(texto),
      valor: extrairValor(texto),
      naturezas_despesa: extrairNaturezas(texto),
      data_celebracao: extrairDataAssinatura(texto),
      vigencia_meses: extrairVigencia(texto),
      inicio_vigencia: periodo?.inicio,
      termino_vigencia: periodo?.termino,
      contatos: extrairContatos(texto),
      ultimo_recebimento_sei: extrairRecebimento(texto),
    }).filter(([, resultado]) => resultado),
  );
}

// RF04.1 — onmouseover="return infraTooltipMostrar('especificação','tipo');"
export function parseTooltip(attr) {
  const m = /infraTooltipMostrar\('((?:[^'\\]|\\.){0,2000})'\s*,\s*'((?:[^'\\]|\\.){0,500})'/.exec(attr || '');
  const limpar = (s) => s.replace(/\\(.)/g, '$1').replace(/<[^>]{0,200}>/g, ' ').trim();
  return m ? { especificacao: limpar(m[1]), tipo: limpar(m[2]) } : null;
}
