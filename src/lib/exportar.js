// RF09 — spreadsheet export and alert e-mail helpers. Pure except `baixar`.

import { CFG } from './config.js';
import { CAMPOS_INVENTARIO, rotulo } from './constants.js';
import { textoAditados, textoContatos, textoNaturezas } from './contratos.js';
import { formatBR } from './dates.js';
import { calcAlerta } from './rulesEngine.js';
import { buscarSetor } from './setores.js';

export function csvEscape(v) {
  if (typeof v === 'number') return String(v).replace('.', ',');
  let s = v == null ? '' : String(v);
  // A leading = + - @ would run as a formula when the file is opened in Excel.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Semicolon + BOM so Excel (pt-BR) opens it with the right columns and accents.
export function paraCSV(linhas) {
  return '\ufeff' + linhas.map((l) => l.map(csvEscape).join(';')).join('\r\n');
}

const fmt = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? formatBR(v) : v);

export function linhasInventario(contratos) {
  const especiais = {
    alerta: (c) => calcAlerta(c).codigo || '',
    naturezas_despesa: (c) => textoNaturezas(c.naturezas_despesa, ' | '),
    objeto_aditado: (c) => textoAditados(c.objeto_aditado, ' | '),
    contatos: (c) => textoContatos(c.contatos, ' | '),
  };
  return [
    CAMPOS_INVENTARIO.map((f) => rotulo(f.key)),
    ...contratos.map((c) => CAMPOS_INVENTARIO.map((f) => (especiais[f.key] ? especiais[f.key](c) : fmt(c[f.key] ?? '')))),
  ];
}

const etapa = (e) => (e?.concluida ? `Concluída ${fmt(e.conclusao || '')}`.trim() : e?.inicio ? `Iniciada ${fmt(e.inicio)}` : 'Pendente');

export function linhasFilaA(filaA) {
  return [
    ['SEI', 'Nº processo', 'Fornecedor', 'CNPJ', 'Objeto', 'Setor responsável', 'Status', CFG.documento_exclusivo_nova.nome, ...CFG.etapas_nova.map((e) => e.nome)],
    ...filaA.map((r) => [
      r.sei, r.numero_processo, r.fornecedor, r.cnpj, r.objeto, r.setor_responsavel, r.status, r.atestado?.status || 'Pendente',
      ...CFG.etapas_nova.map((e) => etapa(r.etapas?.[e.id])),
    ]),
  ];
}

export function linhasFilaB(filaB, contratos) {
  return [
    ['Contrato', 'Fornecedor', 'Status', ...CFG.documentos_renovacao.map((d) => d.nome), ...CFG.etapas_renovacao.map((e) => e.nome)],
    ...filaB.map((r) => {
      const c = contratos.find((x) => x.id === r.contrato_id) || {};
      return [
        c.numero_contrato, c.fornecedor, r.status,
        ...CFG.documentos_renovacao.map((d) => {
          const doc = (r.checklist || []).find((x) => x.id === d.id);
          return doc ? `${doc.status}${doc.data_validade ? ` até ${fmt(doc.data_validade)}` : ''}` : '';
        }),
        ...CFG.etapas_renovacao.map((e) => etapa(r.etapas?.[e.id])),
      ];
    }),
  ];
}

export function baixar(nome, conteudo, mime = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function emailsDe(texto) {
  return [...new Set(String(texto || '').match(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,5}/g) || [])];
}

const providencia = (item) => {
  if (item.tipo === 'NOVO_DOC') return `O documento "${item.doc_nome}" foi incluído no processo e ainda não foi registrado.`;
  if (item.tipo === 'DOC_VENCIDO') return `O documento "${item.doc_nome}" está vencido e precisa ser reapresentado.`;
  if (item.tipo === 'DOC_PENDENTE') return `Ainda estão pendentes: ${item.doc_nome}.`;
  if (item.dias < 0) return 'A vigência terminou. Solicitamos a regularização imediata.';
  if (item.ultimoCiclo) return 'O contrato está no último ciclo e não admite renovação ordinária. Solicitamos o planejamento de nova contratação.';
  if (item.dias <= 3) return 'Alerta máximo: há risco de interrupção ou extinção do contrato.';
  if (item.dias <= 30) return 'Alerta crítico: solicitamos concluir as pendências e a análise jurídica da renovação.';
  return 'Solicitamos a abertura do processo de renovação e o atesto do gestor.';
};

// RF09.3 — pre-filled alert e-mail for a pending item.
export function montarEmail(item, c = {}) {
  const d = item.dias;
  const vigencia = d < 0 ? `venceu há ${-d} dia(s)` : d === 0 ? 'vence hoje' : `vence em ${d} dia(s)`;
  const ident = `${c.numero_contrato || 's/n'} (${c.fornecedor || 'fornecedor não informado'})`;
  const doContrato = d != null && item.tipo !== 'DOC_VENCIDO';
  const corpo = [
    'Prezados,',
    '',
    doContrato ? `O contrato ${ident} ${vigencia}.` : `Contrato ${ident}.`,
    providencia(item),
    '',
    c.termino_vigencia && `Término da vigência: ${formatBR(c.termino_vigencia)}.`,
    c.sei && `Processo SEI: ${c.sei}.`,
  ].filter((l) => l || l === '').join('\n');
  const ct = c.contatos || {};
  return {
    para: emailsDe([
      ...CFG.setores.filter((s) => s.avisos).map((s) => s.email), buscarSetor(c.setor_responsavel)?.email,
      ct.gestor?.email, ct.fiscal?.email, ct.preposto?.email, ct.outros,
    ].filter(Boolean).join(' ')),
    assunto: `Alerta ${item.tipo.replace('_', ' ')}: contrato ${c.numero_contrato || 's/n'}`,
    corpo,
  };
}

export function mailtoUrl({ para, assunto, corpo }) {
  return `mailto:${para.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo.replace(/\n/g, '\r\n'))}`;
}
