// RF09 — CSV export and alert e-mail helpers. Pure except `baixar`.

import { CAMPOS_INVENTARIO, ETAPAS_FILA_A, ETAPAS_FILA_B } from './constants.js';
import { formatBR } from './dates.js';

export function csvEscape(v) {
  const s = v == null ? '' : String(v);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Semicolon + BOM so Excel (pt-BR) opens it with the right columns and accents.
export function paraCSV(linhas) {
  return '\ufeff' + linhas.map((l) => l.map(csvEscape).join(';')).join('\r\n');
}

const fmt = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? formatBR(v) : v);

export function inventarioCSV(contratos, calcAlerta) {
  const cab = CAMPOS_INVENTARIO.map((f) => f.label);
  const linhas = contratos.map((c) => CAMPOS_INVENTARIO.map((f) => {
    if (f.key === 'alerta') return calcAlerta(c).codigo || '';
    return fmt(c[f.key] ?? '');
  }));
  return paraCSV([cab, ...linhas]);
}

export function filaACSV(filaA) {
  const cab = ['SEI', 'Nº processo', 'Fornecedor', 'CNPJ', 'Objeto', 'Status', ...ETAPAS_FILA_A.map((e) => e.nome)];
  const linhas = filaA.map((r) => [
    r.sei, r.numero_processo, r.fornecedor, r.cnpj, r.objeto, r.status,
    ...ETAPAS_FILA_A.map((e) => (r.etapas?.[e.id]?.concluida ? `Concluída ${fmt(r.etapas[e.id].conclusao || '')}`.trim() : 'Pendente')),
  ]);
  return paraCSV([cab, ...linhas]);
}

export function filaBCSV(filaB, contratos) {
  const cab = ['Contrato', 'Fornecedor', 'Status', 'Documentos válidos', ...ETAPAS_FILA_B.map((e) => e.nome)];
  const linhas = filaB.map((r) => {
    const c = contratos.find((x) => x.id === r.contrato_id) || {};
    const validos = (r.checklist || []).filter((d) => d.status === 'Válido').length;
    return [
      c.numero_contrato, c.fornecedor, r.status, `${validos}/${(r.checklist || []).length}`,
      ...ETAPAS_FILA_B.map((e) => (r.etapas?.[e.id]?.concluida ? 'Concluída' : 'Pendente')),
    ];
  });
  return paraCSV([cab, ...linhas]);
}

export function baixar(nome, conteudo, mime = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([conteudo], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function emailsDe(texto) {
  return [...new Set(String(texto || '').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || [])];
}

// RF09.3 — pre-filled alert e-mail for a pending item.
export function montarEmail(item, c = {}) {
  const quando = item.dias < 0 ? `venceu há ${-item.dias} dia(s)`
    : item.dias === 0 ? 'vence hoje' : `vence em ${item.dias} dia(s)`;
  const o = item.tipo === 'DOC_VENCIDO' ? 'Um documento da renovação do contrato' : 'O contrato';
  const assunto = `[AC/DC] Alerta ${item.tipo}: contrato ${c.numero_contrato || 's/n'}`;
  const corpo = [
    'Prezados,',
    '',
    `${o} ${c.numero_contrato || ''} (${c.fornecedor || 'fornecedor não informado'}) ${quando}.`,
    c.termino_vigencia ? `Término da vigência: ${formatBR(c.termino_vigencia)}.` : '',
    c.sei ? `Processo SEI: ${c.sei}.` : '',
    '',
    'Solicitamos as providências cabíveis dentro do prazo.',
    '',
    'Mensagem gerada pelo AC/DC.',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  return { para: emailsDe(c.contatos), assunto, corpo };
}

export function mailtoUrl({ para, assunto, corpo }) {
  return `mailto:${para.join(',')}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
}
