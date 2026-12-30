// Shape of the local database: cleaning of imported backups and migration from older versions. Pure functions.

import { sanearAjustes } from './config.js';
import { CAMPOS_INVENTARIO, STATUS } from './constants.js';
import { novoContrato, novoId } from './contratos.js';
import { parseBR } from './dates.js';

export const VERSAO = 3;
export const dbVazio = () => ({ versao: VERSAO, config: sanearAjustes(), contratos: [] });

const MAX_TEXTO = 20_000;
const MAX_ITENS = 20_000;
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texto = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, MAX_TEXTO) : '');
const objetos = (v) => (Array.isArray(v) ? v.slice(0, MAX_ITENS).filter(ehObjeto) : []);
const numero = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : '';
  }
  return '';
};

const CHAVES_PROIBIDAS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanearOrigensSei(bruto) {
  if (!ehObjeto(bruto)) return {};
  return Object.fromEntries(
    Object.entries(bruto)
      .filter(([k, v]) => !CHAVES_PROIBIDAS.has(k) && k.length <= 60 && ehObjeto(v))
      .slice(0, 50)
      .map(([k, v]) => [texto(k).slice(0, 60), { numero_sei: texto(v.numero_sei).slice(0, 60), nome: texto(v.nome).slice(0, 240) }]),
  );
}

const linhas = (v, campos) => objetos(v).map((x) => Object.fromEntries(campos.map((k) => [k, typeof x[k] === 'number' ? x[k] : texto(x[k])])));

function contrato(bruto) {
  // Version 1 used an institution-specific suffix in this key.
  const antigo = Object.keys(bruto).find((k) => k.startsWith('numero_processo_'));
  const c = { id: texto(bruto.id) || novoId() };
  for (const { key } of CAMPOS_INVENTARIO) if (key !== 'alerta') c[key] = texto(bruto[key]);
  c.numero_processo = texto(bruto.numero_processo ?? bruto[antigo]);
  c.valor = numero(bruto.valor);
  c.valor = c.valor !== '' && c.valor >= 0 && c.valor <= 1e15 ? c.valor : '';
  c.vigencia_meses = numero(bruto.vigencia_meses);
  c.vigencia_meses = c.vigencia_meses !== '' && Number.isInteger(c.vigencia_meses) && c.vigencia_meses >= 1 && c.vigencia_meses <= 600
    ? c.vigencia_meses : '';
  for (const k of ['data_celebracao', 'inicio_vigencia', 'termino_vigencia', 'data_publicacao']) c[k] = parseBR(c[k]) || '';
  if (!STATUS.includes(c.status)) c.status = 'Vigente';

  c.objeto_aditado = Array.isArray(bruto.objeto_aditado)
    ? linhas(bruto.objeto_aditado, ['ta', 'data', 'resumo', 'doc'])
    : texto(bruto.objeto_aditado).split('\n').filter(Boolean).map((resumo) => ({ ta: '', data: '', resumo, doc: '' }));
  const ct = ehObjeto(bruto.contatos) ? bruto.contatos : { outros: bruto.contatos };
  c.contatos = { outros: texto(ct.outros) };
  for (const p of ['gestor', 'fiscal', 'preposto']) c.contatos[p] = { email: texto(ct[p]?.email), telefone: texto(ct[p]?.telefone) };

  c.ciclos = linhas(bruto.ciclos ?? bruto.historico_aditivos, ['ciclo', 'inicio', 'termino', 'meses', 'ta', 'doc']);
  c.historico_valor = linhas(bruto.historico_valor, ['em', 'motivo', 'doc_sei', 'de', 'para']);
  c.historico_cnpj = linhas(bruto.historico_cnpj, ['em', 'motivo', 'doc_sei', 'de', 'para']);
  c.log_auditoria = linhas(bruto.log_auditoria, ['em', 'usuario', 'campo', 'anterior', 'novo', 'doc_sei']);
  c.docs_novos = linhas(bruto.docs_novos, ['id', 'nome', 'numero_sei']);
  c.docs_tratados = (Array.isArray(bruto.docs_tratados) ? bruto.docs_tratados : []).slice(0, MAX_ITENS).map(texto);
  c.documentos_sei = objetos(bruto.documentos_sei).map((d) => ({
    id: texto(d.id),
    numero_sei: texto(d.numero_sei),
    nome: texto(d.nome),
    categoria: texto(d.categoria),
    campos: Array.isArray(d.campos) ? d.campos.slice(0, 50).map(texto).filter(Boolean) : [],
    lido_em: texto(d.lido_em),
  }));
  c.origens_sei = sanearOrigensSei(bruto.origens_sei);
  c.campos_editados = (Array.isArray(bruto.campos_editados) ? bruto.campos_editados : []).slice(0, MAX_ITENS).map(texto).filter(Boolean);
  c.ultima_extracao_em = texto(bruto.ultima_extracao_em);
  c.ultimo_recebimento_sei = ehObjeto(bruto.ultimo_recebimento_sei)
    ? linhas([bruto.ultimo_recebimento_sei], ['data', 'hora', 'dia_semana', 'unidade_remetente'])[0] : null;
  return novoContrato(c);
}

export function sanearBanco(bruto) {
  if (!ehObjeto(bruto) || !Array.isArray(bruto.contratos)) throw new Error('Arquivo de backup inválido (sem lista de contratos).');
  if (Number(bruto.versao) > VERSAO) throw new Error('O backup é de uma versão mais nova da extensão. Atualize antes de importar.');
  return {
    versao: VERSAO,
    config: sanearAjustes(bruto.config),
    contratos: objetos(bruto.contratos).map(contrato),
  };
}

// Merge a backup: imported record wins, missing records/sectors stay, audit logs are united.
export function mesclarBanco(atual, importado) {
  const unir = (a, b) => [...new Map([...a, ...b].map((x) => [x.id, x])).values()];
  const contratos = unir(atual.contratos, importado.contratos.map((n) => {
    const a = atual.contratos.find((x) => x.id === n.id);
    if (!a) return n;
    const existentes = new Set(a.log_auditoria.map((l) => JSON.stringify(l)));
    return { ...n, log_auditoria: [...a.log_auditoria, ...n.log_auditoria.filter((l) => !existentes.has(JSON.stringify(l)))] };
  }));
  const config = {
    ...importado.config,
    ...sanearAjustes({
      ...importado.config,
      setores: [...atual.config.setores, ...importado.config.setores],
    }),
  };
  return { versao: VERSAO, config, contratos };
}

// Audit log is append-only: refuse any write that edits or removes old entries.
export function garantirLogImutavel(antigo, novo) {
  for (const c of antigo.contratos) {
    const log = c.log_auditoria || [];
    const n = novo.contratos.find((x) => x.id === c.id);
    if (log.length && JSON.stringify((n?.log_auditoria || []).slice(0, log.length)) !== JSON.stringify(log)) {
      throw new Error(`A trilha de auditoria do contrato ${c.numero_contrato || c.sei} não pode ser alterada.`);
    }
  }
}
