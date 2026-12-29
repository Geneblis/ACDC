// Settings read by every module. The defaults below work for any institution; the user's own sectors and
// contract limits are typed in the "Ajustes" screen, kept with the local data and applied by aplicarAjustes().

const VIGENCIA_PADRAO = { limite_meses: 60, ciclo_meses: 12, max_aditivos: 4 };
const RE_EMAIL = /^[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,5}$/;

export const CFG = {
  // { sigla, nome, termos: [], email, avisos: receives every alert e-mail }
  setores: [],
  vigencia: { ...VIGENCIA_PADRAO },
  modalidades: [
    'Pregão Eletrônico',
    'Pregão Presencial',
    'Concorrência',
    'Dispensa',
    'Inexigibilidade',
    'Adesão a Ata',
    'Outra',
  ],
  alertas: { ordinaria: [90, 30, 3], ultimo_ciclo: [90, 60, 3], documento_pendente_dias: 30 },
  normas: {
    RN01: 'A vigência total não pode ultrapassar o limite configurado, contado da data de celebração (referência: art. 71 da Lei nº 13.303/2016).',
    RN04: 'Último ciclo: a renovação ordinária está bloqueada. Planeje uma nova contratação.',
    RN05: 'O Atestado de Capacidade Técnica já integra o processo original e não é pedido na renovação.',
    RN06: 'A autorização de despesa segue uma ordem obrigatória de assinaturas.',
  },
  termos: {
    contrato: [
      'contrato',
      'contratação',
      'aditivo',
      'apostilamento',
      'licitação',
      'pregão',
      'dispensa',
      'inexigibilidade',
      'aquisição',
      'prorrogação',
      'renovação',
    ],
    novos_documentos: ['aditivo', 'apostilamento', 'designação de gestor', 'designação de fiscal'],
    documento_contrato: ['contrato', 'termo aditivo'],
    ignorar: ['minuta', 'extrato'],
  },
  documentos_renovacao: [
    { id: 'carta_anuencia', nome: 'Carta de anuência, manifestando interesse na renovação' },
    { id: 'procuracao', nome: 'Procuração, quando aplicável' },
    { id: 'estatuto_contrato_social', nome: 'Estatuto Social ou Contrato Social atualizado' },
    { id: 'decl_fatos_impeditivos', nome: 'Declaração de inexistência de fatos impeditivos' },
    { id: 'decl_art7_xxxiii', nome: 'Declaração de cumprimento do art. 7º, XXXIII, da Constituição Federal' },
    { id: 'certidao_conjunta_federal', nome: 'Certidão Conjunta de Débitos Federais' },
    { id: 'crf_fgts', nome: 'Certificado de Regularidade do FGTS (CRF)' },
    { id: 'cndt', nome: 'Certidão Negativa de Débitos Trabalhistas (CNDT)' },
    { id: 'regularidade_estadual', nome: 'Certidão de Regularidade Fiscal Estadual' },
    { id: 'regularidade_municipal', nome: 'Certidão de Regularidade Fiscal Municipal' },
    { id: 'falencia_concordata', nome: 'Certidão Negativa de Falência e Concordata' },
  ],
  documento_exclusivo_nova: { id: 'atestado_capacidade_tecnica', nome: 'Atestado de Capacidade Técnica' },
  etapas_nova: [
    { id: 'abertura', nome: 'Abertura do Processo' },
    { id: 'sc', nome: 'Solicitação de Compra', responsavel: 'Setor Responsável' },
    { id: 'tr', nome: 'Termo de Referência', responsavel: 'Setor Responsável' },
    { id: 'pesquisa_precos', nome: 'Pesquisa de Preços / Mapa de Vantajosidade / Planilha Orçamentária', responsavel: 'Setor de Contratos' },
    { id: 'ddo', nome: 'Declaração de Disponibilidade Orçamentária', responsavel: 'Financeiro' },
    { id: 'enquadramento', nome: 'Enquadramento' },
    { id: 'pad', nome: 'Autorização de Despesa' },
    { id: 'parecer', nome: 'Parecer Jurídico e Saneamento', responsavel: 'Jurídico' },
    { id: 'selecao_cpl', nome: 'Seleção de Fornecedor', responsavel: 'Comissão de Licitação' },
    { id: 'assinatura', nome: 'Assinatura do Instrumento' },
    { id: 'publicacao', nome: 'Publicação no Diário Oficial', responsavel: 'Jurídico' },
  ],
  etapas_renovacao: [
    { id: 'atesto_gestor', nome: 'Atesto do Gestor', responsavel: 'Gestor' },
    { id: 'vantajosidade', nome: 'Mapa de Vantajosidade / Planilha Orçamentária', responsavel: 'Setor de Contratos' },
    { id: 'ddo', nome: 'Declaração de Disponibilidade Orçamentária', responsavel: 'Financeiro' },
    { id: 'parecer', nome: 'Parecer Jurídico e Saneamento', responsavel: 'Jurídico' },
    { id: 'pad', nome: 'Autorização de Despesa' },
    { id: 'assinatura_ta', nome: 'Assinatura do Termo Aditivo' },
    { id: 'publicacao', nome: 'Publicação no Diário Oficial', responsavel: 'Jurídico' },
  ],
  assinaturas: {
    nova: [
      { id: 'instrucao_contratos', nome: 'Instrução do Setor de Contratos' },
      { id: 'diretores', nome: 'Assinatura das autoridades competentes', assinantes: 2 },
      { id: 'envio_selecao', nome: 'Envio à seleção de fornecedor / Jurídico' },
    ],
    renovacao: [
      { id: 'assinatura_contratos', nome: 'Assinatura do Setor de Contratos' },
      { id: 'aval_juridico', nome: 'Aval do Jurídico' },
      { id: 'diretores', nome: 'Assinatura das autoridades competentes', assinantes: 2 },
    ],
  },
};

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Reads one sector typed by the user. Throws a message the screen can show.
export function lerSetor({ sigla, nome, termos, email, avisos }) {
  const s = {
    sigla: texto(sigla, 60),
    nome: texto(nome, 200),
    termos: (Array.isArray(termos) ? termos : String(termos ?? '').split(/[,;\n]/)).map((t) => texto(t, 100)).filter(Boolean).slice(0, 50),
    email: texto(email, 200),
    avisos: avisos === true,
  };
  if (!/[\p{L}\p{N}]/u.test(s.sigla)) throw new Error('Informe a sigla ou o nome curto do setor.');
  if (s.email && !RE_EMAIL.test(s.email)) throw new Error('O e-mail do setor não é válido.');
  return s;
}

const inteiro = (v, min, max, padrao) => (Number.isInteger(Number(v)) && v !== '' && v != null && Number(v) >= min && Number(v) <= max ? Number(v) : padrao);

// Stored or imported settings -> safe settings. Invalid sectors are dropped.
export function sanearAjustes(bruto) {
  const b = ehObjeto(bruto) ? bruto : {};
  const v = ehObjeto(b.vigencia) ? b.vigencia : {};
  const setores = new Map();
  for (const x of Array.isArray(b.setores) ? b.setores.slice(0, 500) : []) {
    try {
      const s = lerSetor(x);
      setores.set(s.sigla.toLowerCase(), s);
    } catch { /* invalid entry */ }
  }
  return {
    setores: [...setores.values()],
    vigencia: {
      limite_meses: inteiro(v.limite_meses, 1, 600, VIGENCIA_PADRAO.limite_meses),
      ciclo_meses: inteiro(v.ciclo_meses, 1, 600, VIGENCIA_PADRAO.ciclo_meses),
      max_aditivos: inteiro(v.max_aditivos, 0, 50, VIGENCIA_PADRAO.max_aditivos),
    },
  };
}

export function aplicarAjustes(ajustes) {
  Object.assign(CFG, sanearAjustes(ajustes));
}
