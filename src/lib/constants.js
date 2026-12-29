// Domain constants (DRS sections 2, 3 and 4).

export const STATUS = [
  'Em formalização', 'Vigente', 'Em renovação', 'Aguardando DDO',
  'Análise Jurídica', 'Em assinatura', 'Encerrado', 'Rescindido',
];
export const STATUS_INATIVOS = ['Encerrado', 'Rescindido'];

export const SETORES = [
  'GPLAD/OUVIDORIA', 'RH', 'GECOI', 'ASCOM', 'SUTIC',
  'SUPEN', 'SUOPE', 'SUCRE', 'ASJUR', 'PRESI',
];

export const TIPOS_VIGENCIA = ['12m Inicial', '1º Aditivo', '2º Aditivo', '3º Aditivo', '4º Aditivo'];

export const MODALIDADES = ['Pregão Eletrônico', 'Pregão Presencial', 'Dispensa', 'Inexigibilidade', 'Outra'];

export const DOC_STATUS = ['Pendente', 'Em análise', 'Válido', 'Vencido'];

// RF07.1 — 11 documents required from the contractor (Fila B).
export const CHECKLIST_RENOVACAO = [
  { id: 'carta_anuencia', nome: 'Carta de anuência (interesse na renovação)' },
  { id: 'procuracao', nome: 'Procuração (quando aplicável)' },
  { id: 'estatuto_contrato_social', nome: 'Estatuto Social / Contrato Social atualizado' },
  { id: 'decl_fatos_impeditivos', nome: 'Declaração de inexistência de fatos impeditivos' },
  { id: 'decl_art7_xxxiii', nome: 'Declaração art. 7º, XXXIII, CF (menores)' },
  { id: 'certidao_conjunta_federal', nome: 'Certidão Conjunta de Débitos Federais' },
  { id: 'crf_fgts', nome: 'Certificado de Regularidade do FGTS (CRF)' },
  { id: 'cndt', nome: 'Certidão Negativa de Débitos Trabalhistas (CNDT)' },
  { id: 'regularidade_estadual', nome: 'Certidão de Regularidade Fiscal Estadual' },
  { id: 'regularidade_municipal', nome: 'Certidão de Regularidade Fiscal Municipal' },
  { id: 'falencia_concordata', nome: 'Certidão Negativa de Falência e Concordata' },
];

// RN05 — only allowed in Fila A.
export const ATESTADO_CAPACIDADE = { id: 'atestado_capacidade_tecnica', nome: 'Atestado de Capacidade Técnica' };

// RF06.1 — Fila A steps.
export const ETAPAS_FILA_A = [
  { id: 'abertura', nome: 'Abertura do Processo' },
  { id: 'sc', nome: 'Solicitação de Compra (SC)', responsavel: 'Setor Responsável' },
  { id: 'tr', nome: 'Termo de Referência (TR)', responsavel: 'Setor Responsável' },
  { id: 'pesquisa_precos', nome: 'Pesquisa de Preços / Vantajosidade / Planilha', responsavel: 'Setor de Contratos' },
  { id: 'ddo', nome: 'Declaração de Disponibilidade Orçamentária (DDO)', responsavel: 'GPLAD/SUFIN' },
  { id: 'enquadramento', nome: 'Enquadramento' },
  { id: 'pad', nome: 'PAD (Pedido de Autorização de Despesa)' },
  { id: 'parecer', nome: 'Parecer Jurídico e Despacho de Saneamento', responsavel: 'ASJUR/SUJUR' },
  { id: 'selecao_cpl', nome: 'Seleção de Fornecedor (CPL)' },
  { id: 'assinatura', nome: 'Assinatura do Instrumento' },
  { id: 'publicacao_doe', nome: 'Publicação no DOE-PE', responsavel: 'ASJUR' },
];

// RF07.2 — Fila B steps.
export const ETAPAS_FILA_B = [
  { id: 'atesto_gestor', nome: 'Atesto do Gestor' },
  { id: 'vantajosidade', nome: 'Mapa de Vantajosidade / Planilha', responsavel: 'Setor de Contratos' },
  { id: 'ddo', nome: 'DDO', responsavel: 'GPLAD/SUFIN' },
  { id: 'parecer', nome: 'Parecer Jurídico e Despacho de Saneamento', responsavel: 'ASJUR/SUJUR' },
  { id: 'pad', nome: 'Assinatura da PAD' },
  { id: 'assinatura_ta', nome: 'Assinatura do Termo Aditivo' },
  { id: 'publicacao_doe', nome: 'Publicação no DOE-PE', responsavel: 'ASJUR' },
];

// RN06 — PAD signature order per queue.
export const PAD_SEQUENCIA = {
  A: [
    { id: 'instrucao_contratos', nome: 'Instrução do Setor de Contratos' },
    { id: 'diretores', nome: 'Assinatura conjunta de 2 Diretores', exigeDiretores: 2 },
    { id: 'envio_cpl_asjur', nome: 'Envio à CPL / ASJUR' },
  ],
  B: [
    { id: 'assinatura_contratos', nome: 'Assinatura do Setor de Contratos' },
    { id: 'aval_asjur', nome: 'Validação/Aval ASJUR/SUJUR' },
    { id: 'diretores', nome: 'Assinatura de 2 Diretores', exigeDiretores: 2 },
  ],
};

// RF08 — fields whose changes go to the append-only audit log.
export const CAMPOS_AUDITADOS = ['gestor', 'fiscal', 'valor', 'naturezas_despesa'];

// Section 4.1 — the 24 inventory fields (order = CSV export order).
export const CAMPOS_INVENTARIO = [
  { key: 'numero_processo_age', label: 'N° PROCESSO AGE', secao: 'Identificação' },
  { key: 'sei', label: 'SEI', secao: 'Identificação' },
  { key: 'modalidade', label: 'MODALIDADE N°', secao: 'Identificação' },
  { key: 'numero_contrato', label: 'Nº DO CONTRATO', secao: 'Identificação' },
  { key: 'fornecedor', label: 'FORNECEDOR', secao: 'Fornecedor e Objeto' },
  { key: 'cnpj', label: 'CNPJMF', secao: 'Fornecedor e Objeto' },
  { key: 'objeto', label: 'OBJETO', secao: 'Fornecedor e Objeto' },
  { key: 'objeto_aditado', label: 'OBJETO ADITADO', secao: 'Fornecedor e Objeto' },
  { key: 'valor', label: 'VALOR', secao: 'Financeiro e Orçamentário' },
  { key: 'naturezas_despesa', label: 'NATUREZA DE DESPESAS', secao: 'Financeiro e Orçamentário' },
  { key: 'observacoes', label: 'DETALHAMENTO / OBSERVAÇÕES', secao: 'Geral' },
  { key: 'data_celebracao', label: 'DATA CELEBRAÇÃO', secao: 'Vigência e Prazos' },
  { key: 'vigencia_meses', label: 'VIGÊNCIA', secao: 'Vigência e Prazos' },
  { key: 'tipo_vigencia', label: 'TIPO DE VIGÊNCIA', secao: 'Vigência e Prazos' },
  { key: 'inicio_vigencia', label: 'INÍCIO DE VIGÊNCIA', secao: 'Vigência e Prazos' },
  { key: 'termino_vigencia', label: 'TÉRMINO VIGÊNCIA', secao: 'Vigência e Prazos' },
  { key: 'alerta', label: 'ALERTA', secao: 'Vigência e Prazos' },
  { key: 'status', label: 'STATUS', secao: 'Vigência e Prazos' },
  { key: 'setor_responsavel', label: 'SETOR RESPONSÁVEL', secao: 'Governança' },
  { key: 'gestor', label: 'GESTOR', secao: 'Governança' },
  { key: 'fiscal', label: 'FISCAL', secao: 'Governança' },
  { key: 'doc_designacao', label: 'NÚMERO DOC. SOLICITAÇÃO (GESTOR/FISCAL)', secao: 'Governança' },
  { key: 'data_publicacao', label: 'DATA DA PUBLICAÇÃO', secao: 'Publicidade' },
  { key: 'contatos', label: 'CONTATOS', secao: 'Governança' },
];
