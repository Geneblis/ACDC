// Settings read by every module. The defaults below work for any institution; the user's own sectors,
// expense codes, extraction options and contract limits are typed in "Ajustes", kept locally and applied by aplicarAjustes().

const VIGENCIA_PADRAO = { limite_meses: 60, ciclo_meses: 12, max_aditivos: 4 };
const EXTRACAO_PADRAO = { auto_entrar: false, intervalo_ms: 1500, escopo_padrao: 'relevantes', abrir_pastas: true };
const RE_EMAIL = /^[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,5}$/;

export const CFG = {
  // { sigla, nome, termos: [], email, avisos: receives every alert e-mail }
  setores: [],
  // Auxiliary 1:N catalog: { codigo, descricao }
  naturezas: [],
  vigencia: { ...VIGENCIA_PADRAO },
  extracao: { ...EXTRACAO_PADRAO },
  modalidades: [
    'Pregão Eletrônico',
    'Pregão Presencial',
    'Concorrência',
    'Dispensa',
    'Inexigibilidade',
    'Adesão a Ata',
    'Outra',
  ],
  alertas: { ordinaria: [90, 30, 3], ultimo_ciclo: [90, 60, 3] },
  normas: {
    RN01: 'A vigência total não pode ultrapassar o limite configurado, contado da data de celebração (referência: art. 71 da Lei nº 13.303/2016).',
    RN04: 'Último ciclo: a renovação ordinária está bloqueada.',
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
    docs_relevantes: [
      'contrato',
      'aditivo',
      'prorrogação',
      'apostilamento',
      'vigência',
      'portaria',
      'designação',
      'gestor',
      'fiscal',
      'ddo',
      'orçament',
      'disponibilidade',
      'publicação',
      'extrato',
      'doe',
    ],
    documento_contrato: ['contrato', 'termo aditivo'],
    ignorar: ['minuta', 'extrato'],
  },
};

export const SETORES_PADRAO_AGE = [
  { sigla: 'GERAD', nome: 'Gerência de Administração / Contratos', termos: ['contratos', 'administração', 'aditivo', 'renovação'], email: '', avisos: true },
  { sigla: 'GPLAD/OUVIDORIA', nome: 'Gerência de Planejamento, Administração e Ouvidoria', termos: ['gplad', 'ouvidoria', 'planejamento', 'ddo'], email: '', avisos: false },
  { sigla: 'RH', nome: 'Recursos Humanos', termos: ['recursos humanos', 'pessoal', 'gestão de pessoas'], email: '', avisos: false },
  { sigla: 'GECOI', nome: 'Gerência de Controle Interno', termos: ['controle interno', 'auditoria'], email: '', avisos: false },
  { sigla: 'ASCOM', nome: 'Assessoria de Comunicação', termos: ['comunicação', 'imprensa', 'publicidade'], email: '', avisos: false },
  { sigla: 'SUTIC', nome: 'Superintendência de Tecnologia da Informação e Comunicação', termos: ['ti', 'tic', 'tecnologia', 'sistemas', 'informática'], email: '', avisos: false },
  { sigla: 'SUPEN', nome: 'Superintendência de Engenharia e Projetos', termos: ['engenharia', 'obras', 'manutenção'], email: '', avisos: false },
  { sigla: 'SUOPE', nome: 'Superintendência de Operações', termos: ['operações', 'operacional'], email: '', avisos: false },
  { sigla: 'SUCRE', nome: 'Superintendência de Crédito', termos: ['crédito', 'fomento', 'financiamento'], email: '', avisos: false },
  { sigla: 'ASJUR', nome: 'Assessoria Jurídica', termos: ['jurídico', 'sujur', 'parecer', 'doe'], email: '', avisos: false },
  { sigla: 'PRESI', nome: 'Presidência', termos: ['presidência', 'diretoria', 'gabinete'], email: '', avisos: false },
  { sigla: 'SUFIN', nome: 'Superintendência Financeira', termos: ['financeiro', 'orçamento', 'ddo'], email: '', avisos: false },
];

export const NATUREZAS_PADRAO_AGE = [
  { codigo: '3.3.90.30', descricao: 'Material de consumo' },
  { codigo: '3.3.90.35', descricao: 'Serviços de consultoria' },
  { codigo: '3.3.90.36', descricao: 'Outros serviços de terceiros - pessoa física' },
  { codigo: '3.3.90.39', descricao: 'Outros serviços de terceiros - pessoa jurídica' },
  { codigo: '3.3.90.40', descricao: 'Serviços de tecnologia da informação e comunicação - PJ' },
  { codigo: '3.3.90.47', descricao: 'Obrigações tributárias e contributivas' },
  { codigo: '4.4.90.52', descricao: 'Equipamentos e material permanente' },
];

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

// Reads one expense nature (table 1:N) typed by the user. Throws a clear message on invalid input.
export function lerNatureza({ codigo, descricao }) {
  const n = { codigo: texto(codigo, 40), descricao: texto(descricao, 200) };
  if (!n.codigo || !/^[\p{L}\p{N}.\-_/]+$/u.test(n.codigo)) {
    throw new Error('Informe um código válido para a natureza de despesa (ex.: 3.3.90.39).');
  }
  return n;
}

const inteiro = (v, min, max, padrao) => (Number.isInteger(Number(v)) && v !== '' && v != null && Number(v) >= min && Number(v) <= max ? Number(v) : padrao);

// Stored or imported settings -> safe settings. Invalid sectors/expense codes are dropped.
export function sanearAjustes(bruto) {
  const b = ehObjeto(bruto) ? bruto : {};
  const v = ehObjeto(b.vigencia) ? b.vigencia : {};
  const ex = ehObjeto(b.extracao) ? b.extracao : {};
  const setores = new Map();
  for (const x of Array.isArray(b.setores) ? b.setores.slice(0, 500) : []) {
    try {
      const s = lerSetor(x);
      setores.set(s.sigla.toLowerCase(), s);
    } catch { /* invalid entry */ }
  }
  const naturezas = new Map();
  for (const x of Array.isArray(b.naturezas) ? b.naturezas.slice(0, 500) : []) {
    try {
      const n = lerNatureza(x);
      naturezas.set(n.codigo.toLowerCase(), n);
    } catch { /* invalid entry */ }
  }
  return {
    setores: [...setores.values()],
    naturezas: [...naturezas.values()],
    vigencia: {
      limite_meses: inteiro(v.limite_meses, 1, 600, VIGENCIA_PADRAO.limite_meses),
      ciclo_meses: inteiro(v.ciclo_meses, 1, 600, VIGENCIA_PADRAO.ciclo_meses),
      max_aditivos: inteiro(v.max_aditivos, 0, 50, VIGENCIA_PADRAO.max_aditivos),
    },
    extracao: {
      auto_entrar: typeof ex.auto_entrar === 'boolean' ? ex.auto_entrar : EXTRACAO_PADRAO.auto_entrar,
      intervalo_ms: inteiro(ex.intervalo_ms, 800, 10000, EXTRACAO_PADRAO.intervalo_ms),
      escopo_padrao: ex.escopo_padrao === 'todos' ? 'todos' : 'relevantes',
      abrir_pastas: typeof ex.abrir_pastas === 'boolean' ? ex.abrir_pastas : EXTRACAO_PADRAO.abrir_pastas,
    },
  };
}

export function aplicarAjustes(ajustes) {
  Object.assign(CFG, sanearAjustes(ajustes));
}
