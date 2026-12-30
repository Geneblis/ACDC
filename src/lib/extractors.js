// RF04 — regex extraction from SEI text. Pure functions.
// Each extractor returns { valor, trecho } so the UI can show the source (RF04.4).
// Repetitions are bounded because the text comes from a web page (no catastrophic backtracking).

import { isValidCNPJ, formatCNPJ } from './cnpj.js';
import { addDays, calcTermino, diaSemana, formatBR, monthsBetween, parseBR } from './dates.js';

export const LIMITE_TEXTO = 400_000;
const DATA = String.raw`\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}º?\s+de\s+[a-zç]{4,9}\s+de\s+\d{4}`;

function isValidCPF(digits) {
  const c = String(digits || '').replace(/\D/g, '');
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const calc = (len) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(c[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(c[9]) && calc(10) === Number(c[10]);
}

export function mascararDadosSensiveis(texto) {
  return String(texto || '')
    .replace(/(?<!\d)(\d{3}\.\d{3}\.\d{3}-\d{2})(?!\d)/g, (m) => (isValidCPF(m) ? '[CPF OMITIDO]' : m))
    .replace(/(\bcpf\b[^0-9]{0,15})(\d{11})(?!\d)/gi, (m, prefix, digits) => (isValidCPF(digits) ? `${prefix}[CPF OMITIDO]` : m));
}

const norm = (t) => String(t || '').slice(0, LIMITE_TEXTO).replace(/\s+/g, ' ');
const normLinhas = (t) => String(t || '').slice(0, LIMITE_TEXTO).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ');
const trecho = (t, i, len) => mascararDadosSensiveis(t.slice(Math.max(0, i - 80), i + len + 80).trim());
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
  const m = /(?:contratad[ao]|fornecedor|interessados?)\s*:\s*([^,;:()]{3,150}?)(?=\s*(?:[,;()]|\s-\s|cnpj|cpf|inscrit|contratante|$))/i.exec(t)
    || /(?:e\s+(?:a|o)\s+empresa|raz[ãa]o\s+social\s*:?)\s+([^,;:()]{3,150}?)(?=\s*(?:[,;(]|\s-\s|cnpj|cpf|inscrit))/i.exec(t);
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

export function extrairNumeroSeiDoc(nome) {
  const s = String(nome || '').trim();
  const paren = /\((\d{4,12})\)\s*$/.exec(s);
  if (paren) return paren[1];
  const fim = /\b(\d{6,12})\s*$/.exec(s);
  return fim ? fim[1] : '';
}

export const CATEGORIAS_DOC = [
  'Contrato Inicial',
  'Termo Aditivo',
  'Prorrogação',
  'Apostilamento',
  'DDO',
  'Designação',
  'Publicação',
  'Outro',
  'Ignorar',
];

export function classificarDocumento(nome = '', texto = '') {
  const n = String(nome || '').toLowerCase();
  const inicio = String(texto || '').slice(0, 2000).toLowerCase();
  if (/minuta|modelo|rascunho/.test(n)) return 'Ignorar';
  if (/termo\s+aditivo|\baditivo\b|\bta\s*\d/.test(n)) return 'Termo Aditivo';
  if (/prorroga[çc][ãa]o|renova[çc][ãa]o/.test(n)) return 'Prorrogação';
  if (/apostilamento/.test(n)) return 'Apostilamento';
  if (/\bddo\b|disponibilidade\s+or[çc]ament/.test(n)) return 'DDO';
  if (/portaria|designa[çc][ãa]o|gestor|fiscal/.test(n)) return 'Designação';
  if (/publica[çc][ãa]o|extrato|\bdo[eum]\b|di[áa]rio\s+oficial/.test(n)) return 'Publicação';
  if (/contrato\s+(?:administrativo|n|de\s+)|\bcontrato\b/.test(n)) return 'Contrato Inicial';
  if (/termo\s+aditivo/.test(inicio)) return 'Termo Aditivo';
  if (/apostilamento/.test(inicio)) return 'Apostilamento';
  if (/declara[çc][ãa]o\s+de\s+disponibilidade\s+or[çc]ament/.test(inicio)) return 'DDO';
  if (/contrato\s+administrativo/.test(inicio)) return 'Contrato Inicial';
  return 'Outro';
}

const DATA_CURTA = String.raw`(${DATA})`;

function extrairTaProximo(trechoTxt, nomeDoc = '') {
  const fontes = [trechoTxt, nomeDoc];
  for (const f of fontes) {
    const m = /(\d{1,2})\s*[º°ªo]?\s*(?:termo\s+aditivo|aditivo|\bta\b)/i.exec(f || '')
      || /(?:termo\s+aditivo|\bta\b)\s*(?:n[º°o.]{0,3}\s*)?(\d{1,2}(?:\s*\/\s*\d{4})?)/i.exec(f || '');
    if (m) return `${m[1].replace(/\s/g, '')}º TA`;
  }
  return '';
}

function extrairMesesProximo(txt) {
  const m = /(?:por(?:\s+mais)?|prazo(?:\s+de)?|vig[êe]ncia(?:\s+de)?|per[íi]odo(?:\s+de)?)\s{0,20}(\d{1,3})\s*(?:\([^)]{1,30}\)\s*)?(m[eê]s(?:es)?|anos?)\b/i.exec(txt || '');
  return m ? Number(m[1]) * (/ano/i.test(m[2]) ? 12 : 1) : '';
}

function extrairValorProximo(txt) {
  const m = /R\$\s*(\d[\d.]{0,20},\d{2})/.exec(txt || '');
  return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) : '';
}

// Finds ALL vigência/prorrogação/aditivo occurrences inside a text (HTML or a single PDF page).
export function extrairVigenciasEAditivos(texto, meta = {}) {
  const t = norm(texto);
  const achados = [];
  const vistos = new Set();
  const baseTipo = classificarDocumento(meta.nome_doc || '', t);
  const tipoPadrao = ['Termo Aditivo', 'Prorrogação', 'Apostilamento', 'Contrato Inicial'].includes(baseTipo)
    ? baseTipo
    : 'Vigência';
  const ehDocContratual = ['Termo Aditivo', 'Prorrogação', 'Apostilamento', 'Contrato Inicial'].includes(baseTipo);
  const valorDoc = ehDocContratual ? (extrairValor(t)?.valor ?? '') : '';
  const dataAssDoc = extrairDataAssinatura(t)?.valor || '';

  const padroes = [
    {
      re: new RegExp(String.raw`(?:vig[êe]ncia|per[íi]odo|prorroga[çc][ãa]o|prorrogad[oa]|a\s+contar\s+de|in[íi]cio(?:\s+em)?|prazo)[^.;\n]{0,120}?${DATA_CURTA}\s*(?:a|at[ée]|e(?:\s+t[ée]rmino\s+(?:em)?)?)\s*${DATA_CURTA}`, 'gi'),
      modo: 'periodo',
    },
    {
      re: new RegExp(String.raw`(?:prorrogad[oa]\s+at[ée]|vigente\s+at[ée]|t[ée]rmino\s+(?:da\s+vig[êe]ncia\s+)?(?:em|:)?|data\s+(?:de\s+)?t[ée]rmino\s*:?)\s{0,25}${DATA_CURTA}`, 'gi'),
      modo: 'termino',
    },
    {
      re: /(?:prorroga(?:r|ndo|do|da|[çc][ãa]o)|adita(?:r|do|da|mento)|renova(?:r|do|da|[çc][ãa]o))[^.;\n]{0,90}?por(?:\s+mais)?\s+(\d{1,3})\s*(?:\([^)]{1,30}\)\s*)?(m[eê]s(?:es)?|anos?)\b/gi,
      modo: 'meses',
    },
  ];

  const adicionar = (item, idx, len) => {
    const tr = trecho(t, idx, len);
    const ta = item.ta || extrairTaProximo(tr, meta.nome_doc);
    let inicio = item.inicio || '';
    let termino = item.termino || '';
    let meses = item.meses || extrairMesesProximo(tr) || '';
    if (inicio && !termino && meses) termino = calcTermino(inicio, Number(meses));
    if (inicio && termino && !meses && termino > inicio) {
      meses = Math.max(1, monthsBetween(inicio, addDays(termino, 1)));
    }
    const valorProximo = extrairValorProximo(tr);
    const valor = item.valor !== '' && item.valor != null
      ? item.valor
      : (valorProximo !== '' ? valorProximo : valorDoc);
    const chave = `${inicio}|${termino}|${meses}|${ta}`;
    if (vistos.has(chave)) return;
    if (!inicio && !termino && !meses) return;
    vistos.add(chave);
    const tipo = /prorroga|adit|renova/i.test(tr) && tipoPadrao === 'Vigência'
      ? (ta ? 'Termo Aditivo' : 'Prorrogação')
      : tipoPadrao;
    achados.push({
      tipo,
      ta,
      inicio,
      termino,
      meses: meses === '' ? '' : Number(meses),
      valor,
      data_assinatura: item.data_assinatura || dataAssDoc,
      numero_sei: String(meta.numero_sei || ''),
      nome_doc: String(meta.nome_doc || ''),
      pagina: meta.pagina || null,
      trecho: tr.slice(0, 240),
    });
  };

  for (const p of padroes) {
    for (const m of t.matchAll(p.re)) {
      if (p.modo === 'periodo') {
        const inicio = parseBR(m[1]);
        const termino = parseBR(m[2]);
        if (inicio && termino && termino > inicio) adicionar({ inicio, termino }, m.index, m[0].length);
      } else if (p.modo === 'termino') {
        const termino = parseBR(m[1]);
        if (termino) adicionar({ termino }, m.index, m[0].length);
      } else if (p.modo === 'meses') {
        const meses = Number(m[1]) * (/ano/i.test(m[2]) ? 12 : 1);
        if (meses > 0 && meses <= 120) adicionar({ meses }, m.index, m[0].length);
      }
      if (achados.length >= 25) break;
    }
    if (achados.length >= 25) break;
  }

  return achados;
}

// Extracts all field candidates + all vigência/prorrogação entries from one text (or PDF page).
export function extrairCandidatosDocumento(texto, meta = {}) {
  const base = extrairCamposContrato(texto);
  const campos = Object.entries(base).map(([key, r]) => ({
    key,
    valor: r.valor,
    numero_sei: String(meta.numero_sei || ''),
    nome_doc: String(meta.nome_doc || ''),
    pagina: meta.pagina || null,
    trecho: String(r.trecho || '').slice(0, 240),
  }));
  const prorrogacoes = extrairVigenciasEAditivos(texto, meta);
  return {
    categoria_sugerida: classificarDocumento(meta.nome_doc || '', texto),
    campos,
    prorrogacoes,
  };
}

const FIM_PESSOA = String.raw`(?=\s*(?:[,;()\n]|\s-\s|\b(?:cpf|rg|matr[íi]cula|e-?mail|tel(?:efone)?|fone|fiscal|gestor|publicad[oa]|portaria|setor|unidade)\b|\d{3}\.\d{3}|$))`;

export function extrairGestor(texto) {
  const t = normLinhas(texto);
  const m = new RegExp(String.raw`gestor(?:\s+do\s+contrato)?\s*[:\-–]\s*([^\n,;()]{3,80}?)${FIM_PESSOA}`, 'i').exec(t)
    || /designa(?:r|do|da)?\s+(?:o\(a\)\s+servidor\(a\)\s+)?([^\n,;()]{3,80}?)\s+(?:como|para)\s+gestor/i.exec(t);
  return m ? achado(m[1].trim(), t, m) : null;
}

export function extrairFiscal(texto) {
  const t = normLinhas(texto);
  const m = new RegExp(String.raw`fiscal(?:\s+(?:t[ée]cnico|operacional|administrativo|do\s+contrato))?\s*[:\-–]\s*([^\n,;()]{3,80}?)${FIM_PESSOA}`, 'i').exec(t)
    || /designa(?:r|do|da)?\s+(?:o\(a\)\s+servidor\(a\)\s+)?([^\n,;()]{3,80}?)\s+(?:como|para)\s+fiscal/i.exec(t);
  return m ? achado(m[1].trim(), t, m) : null;
}

export function extrairDataPublicacao(texto) {
  const t = norm(texto);
  const m = new RegExp(String.raw`(?:publicad[oa]\s+(?:no\s+(?:di[áa]rio\s+oficial(?:\s+d[aeo]\s+[^\d\n]{1,30})?|do[eum](?:-[a-z]{2})?)\s+)?em|data\s+(?:da\s+)?publica[çc][ãa]o)[^0-9]{0,40}(${DATA})`, 'i').exec(t);
  const valor = m && parseBR(m[1]);
  return valor ? achado(valor, t, m) : null;
}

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
      data_celebracao: extrairDataAssinatura(texto),
      data_publicacao: extrairDataPublicacao(texto),
      vigencia_meses: extrairVigencia(texto),
      inicio_vigencia: periodo?.inicio,
      termino_vigencia: periodo?.termino,
      gestor: extrairGestor(texto),
      fiscal: extrairFiscal(texto),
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
