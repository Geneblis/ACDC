// Shape of the local database: cleaning of imported backups and migration from older versions. Pure functions.

import { sanearAjustes } from './config.js';
import { CAMPOS_INVENTARIO, STATUS } from './constants.js';
import { lerNaturezas, novoContrato, novoId } from './contratos.js';
import { parseBR } from './dates.js';

export const VERSAO = 2;
export const dbVazio = () => ({ versao: VERSAO, config: sanearAjustes(), contratos: [], filaA: [], filaB: [] });

const MAX_TEXTO = 20_000;
const MAX_ITENS = 20_000;
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texto = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, MAX_TEXTO) : '');
const objetos = (v) => (Array.isArray(v) ? v.slice(0, MAX_ITENS).filter(ehObjeto) : []);
const numero = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? '' : Number(v));

// Deep copy keeping only plain data, bounded in depth and size.
function limpar(v, nivel = 0) {
  if (typeof v === 'string') return v.slice(0, MAX_TEXTO);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
  if (nivel > 5 || typeof v !== 'object') return '';
  if (Array.isArray(v)) return v.slice(0, MAX_ITENS).map((x) => limpar(x, nivel + 1));
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== '__proto__').map(([k, x]) => [k, limpar(x, nivel + 1)]));
}

const linhas = (v, campos) => objetos(v).map((x) => Object.fromEntries(campos.map((k) => [k, typeof x[k] === 'number' ? x[k] : texto(x[k])])));

function contrato(bruto) {
  // Version 1 used an institution-specific suffix in this key.
  const antigo = Object.keys(bruto).find((k) => k.startsWith('numero_processo_'));
  const c = { id: texto(bruto.id) || novoId() };
  for (const { key } of CAMPOS_INVENTARIO) if (key !== 'alerta') c[key] = texto(bruto[key]);
  c.numero_processo = texto(bruto.numero_processo ?? bruto[antigo]);
  c.valor = numero(bruto.valor);
  c.vigencia_meses = numero(bruto.vigencia_meses);
  for (const k of ['data_celebracao', 'inicio_vigencia', 'termino_vigencia', 'data_publicacao']) c[k] = parseBR(c[k]) || '';
  if (!STATUS.includes(c.status)) c.status = 'Vigente';

  c.naturezas_despesa = Array.isArray(bruto.naturezas_despesa)
    ? linhas(bruto.naturezas_despesa, ['codigo', 'descricao']) : lerNaturezas(texto(bruto.naturezas_despesa));
  c.objeto_aditado = Array.isArray(bruto.objeto_aditado)
    ? linhas(bruto.objeto_aditado, ['ta', 'data', 'resumo', 'doc'])
    : texto(bruto.objeto_aditado).split('\n').filter(Boolean).map((resumo) => ({ ta: '', data: '', resumo, doc: '' }));
  const ct = ehObjeto(bruto.contatos) ? bruto.contatos : { outros: bruto.contatos };
  c.contatos = { outros: texto(ct.outros) };
  for (const p of ['gestor', 'fiscal', 'preposto']) c.contatos[p] = { email: texto(ct[p]?.email), telefone: texto(ct[p]?.telefone) };

  c.ciclos = linhas(bruto.ciclos ?? bruto.historico_aditivos, ['ciclo', 'inicio', 'termino', 'meses', 'ta']);
  c.historico_valor = linhas(bruto.historico_valor, ['em', 'motivo', 'doc_sei', 'de', 'para']);
  c.historico_cnpj = linhas(bruto.historico_cnpj, ['em', 'motivo', 'doc_sei', 'de', 'para']);
  c.log_auditoria = linhas(bruto.log_auditoria, ['em', 'usuario', 'campo', 'anterior', 'novo', 'doc_sei']);
  c.docs_novos = linhas(bruto.docs_novos, ['id', 'nome']);
  c.docs_tratados = (Array.isArray(bruto.docs_tratados) ? bruto.docs_tratados : []).map(texto);
  c.ultimo_recebimento_sei = ehObjeto(bruto.ultimo_recebimento_sei)
    ? linhas([bruto.ultimo_recebimento_sei], ['data', 'hora', 'dia_semana', 'unidade_remetente'])[0] : null;
  return novoContrato(c);
}

function fila(bruto) {
  const r = limpar(bruto);
  r.id = texto(r.id) || novoId();
  r.status = r.status === 'Concluída' ? 'Concluída' : 'Em andamento';
  for (const k of ['etapas', 'pad']) {
    r[k] = ehObjeto(r[k]) ? Object.fromEntries(Object.entries(r[k]).filter(([, v]) => ehObjeto(v))) : {};
  }
  // Version 1 ids that carried institution-specific names.
  for (const [k, v] of Object.entries(r.pad)) {
    const novo = k.startsWith('aval_') ? 'aval_juridico' : k.startsWith('envio_') ? 'envio_selecao' : k;
    if (novo !== k) { delete r.pad[k]; r.pad[novo] = v; }
  }
  const publicacao = Object.keys(r.etapas).find((k) => k.startsWith('publicacao_'));
  if (publicacao) { r.etapas.publicacao = r.etapas[publicacao]; delete r.etapas[publicacao]; }
  return r;
}

export function sanearBanco(bruto) {
  if (!ehObjeto(bruto) || !Array.isArray(bruto.contratos)) throw new Error('Arquivo de backup inválido (sem lista de contratos).');
  if (Number(bruto.versao) > VERSAO) throw new Error('O backup é de uma versão mais nova da extensão. Atualize antes de importar.');
  const textosDaFila = ['sei', 'numero_processo', 'fornecedor', 'cnpj', 'objeto', 'modalidade', 'setor_responsavel', 'numero_contrato', 'data_celebracao', 'data_publicacao', 'observacao', 'criado_em'];
  return {
    versao: VERSAO,
    config: sanearAjustes(bruto.config),
    contratos: objetos(bruto.contratos).map(contrato),
    filaA: objetos(bruto.filaA).map(fila).map((r) => ({
      ...r,
      ...Object.fromEntries(textosDaFila.map((k) => [k, texto(r[k])])),
      atestado: linhas([{ status: 'Pendente', ...(ehObjeto(r.atestado) ? r.atestado : {}) }], ['status', 'data_validade', 'link'])[0],
    })),
    filaB: objetos(bruto.filaB).map(fila).map((r) => ({
      ...r, contrato_id: texto(r.contrato_id), checklist: linhas(r.checklist, ['id', 'nome', 'status', 'data_validade', 'link']),
    })),
  };
}

// RF09.2 — merge a backup: the imported record wins, records and sectors missing from it stay, audit logs are united.
export function mesclarBanco(atual, importado) {
  const unir = (a, b) => [...new Map([...a, ...b].map((x) => [x.id, x])).values()];
  const contratos = unir(atual.contratos, importado.contratos.map((n) => {
    const a = atual.contratos.find((x) => x.id === n.id);
    if (!a) return n;
    const existentes = new Set(a.log_auditoria.map((l) => JSON.stringify(l)));
    return { ...n, log_auditoria: [...a.log_auditoria, ...n.log_auditoria.filter((l) => !existentes.has(JSON.stringify(l)))] };
  }));
  const config = { ...importado.config, setores: sanearAjustes({ setores: [...atual.config.setores, ...importado.config.setores] }).setores };
  return { versao: VERSAO, config, contratos, filaA: unir(atual.filaA, importado.filaA), filaB: unir(atual.filaB, importado.filaB) };
}

// RF08 — audit log is append-only: refuse any write that edits or removes old entries.
export function garantirLogImutavel(antigo, novo) {
  for (const c of antigo.contratos) {
    const log = c.log_auditoria || [];
    const n = novo.contratos.find((x) => x.id === c.id);
    if (log.length && JSON.stringify((n?.log_auditoria || []).slice(0, log.length)) !== JSON.stringify(log)) {
      throw new Error(`A trilha de auditoria do contrato ${c.numero_contrato || c.sei} não pode ser alterada.`);
    }
  }
}

