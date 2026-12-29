// Fixed domain constants. Adjustable settings live in config.js.

import { CFG } from './config.js';

export const STATUS = [
  'Em formalização', 'Vigente', 'Em renovação', 'Aguardando DDO',
  'Análise Jurídica', 'Em assinatura', 'Encerrado', 'Rescindido',
];
export const STATUS_INATIVOS = ['Encerrado', 'Rescindido'];

export const DOC_STATUS = ['Pendente', 'Em análise', 'Válido', 'Vencido'];

// RN02 — initial term + the allowed number of renewals.
export const tiposVigencia = () => [
  `${CFG.vigencia.ciclo_meses}m Inicial`,
  ...Array.from({ length: CFG.vigencia.max_aditivos }, (_, i) => `${i + 1}º Aditivo`),
];

// RF08 — fields whose changes go to the append-only audit log.
export const CAMPOS_AUDITADOS = ['gestor', 'fiscal', 'valor', 'naturezas_despesa'];

export const PAPEIS_CONTATO = [['gestor', 'Gestor'], ['fiscal', 'Fiscal'], ['preposto', 'Preposto']];

// The 24 inventory fields (order = export order).
export const CAMPOS_INVENTARIO = [
  { key: 'numero_processo', label: 'N° PROCESSO INTERNO', secao: 'Identificação', obrigatorio: true },
  { key: 'sei', label: 'SEI', secao: 'Identificação', obrigatorio: true },
  { key: 'modalidade', label: 'MODALIDADE N°', secao: 'Identificação', obrigatorio: true },
  { key: 'numero_contrato', label: 'Nº DO CONTRATO', secao: 'Identificação', obrigatorio: true },
  { key: 'fornecedor', label: 'FORNECEDOR', secao: 'Fornecedor e Objeto', obrigatorio: true },
  { key: 'cnpj', label: 'CNPJMF', secao: 'Fornecedor e Objeto', obrigatorio: true },
  { key: 'objeto', label: 'OBJETO', secao: 'Fornecedor e Objeto', obrigatorio: true },
  { key: 'objeto_aditado', label: 'OBJETO ADITADO', secao: 'Fornecedor e Objeto' },
  { key: 'valor', label: 'VALOR', secao: 'Financeiro e Orçamentário', obrigatorio: true },
  { key: 'naturezas_despesa', label: 'NATUREZA DE DESPESAS', secao: 'Financeiro e Orçamentário', obrigatorio: true },
  { key: 'observacoes', label: 'DETALHAMENTO / OBSERVAÇÕES', secao: 'Geral' },
  { key: 'data_celebracao', label: 'DATA CELEBRAÇÃO', secao: 'Vigência e Prazos', obrigatorio: true },
  { key: 'vigencia_meses', label: 'VIGÊNCIA', secao: 'Vigência e Prazos', obrigatorio: true },
  { key: 'tipo_vigencia', label: 'TIPO DE VIGÊNCIA', secao: 'Vigência e Prazos', obrigatorio: true },
  { key: 'inicio_vigencia', label: 'INÍCIO DE VIGÊNCIA', secao: 'Vigência e Prazos', obrigatorio: true },
  { key: 'termino_vigencia', label: 'TÉRMINO VIGÊNCIA', secao: 'Vigência e Prazos', obrigatorio: true },
  { key: 'alerta', label: 'ALERTA', secao: 'Vigência e Prazos' },
  { key: 'status', label: 'STATUS', secao: 'Vigência e Prazos', obrigatorio: true },
  { key: 'setor_responsavel', label: 'SETOR RESPONSÁVEL', secao: 'Governança', obrigatorio: true },
  { key: 'gestor', label: 'GESTOR', secao: 'Governança', obrigatorio: true },
  { key: 'fiscal', label: 'FISCAL', secao: 'Governança', obrigatorio: true },
  { key: 'doc_designacao', label: 'NÚMERO DOC. SOLICITAÇÃO (GESTOR/FISCAL)', secao: 'Governança' },
  { key: 'data_publicacao', label: 'DATA DA PUBLICAÇÃO', secao: 'Publicidade' },
  { key: 'contatos', label: 'CONTATOS', secao: 'Governança', obrigatorio: true },
];

export const rotulo = (key) => CAMPOS_INVENTARIO.find((f) => f.key === key)?.label || key;
