// Settings read by every module. The defaults below work for any institution; the user's own sectors,
// expense codes, extraction options and contract limits are typed in "Ajustes", kept locally and applied by aplicarAjustes().

const VIGENCIA_PADRAO = { limite_meses: 60, ciclo_meses: 12, max_aditivos: 4 };
const EXTRACAO_PADRAO = { auto_entrar: false, intervalo_ms: 1500, escopo_padrao: 'relevantes', abrir_pastas: true };
const RE_EMAIL = /^[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,5}$/;

export const CFG = {
  // { sigla, nome, termos: [], email, avisos: receives every alert e-mail }
  setores: [],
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
  alertas: { ordinaria: [90, 60, 30, 3], ultimo_ciclo: [90, 60, 30, 3] },
  normas: {
    RN01: 'A vigência total não pode ultrapassar o limite configurado, contado da data de celebração (conforme a legislação aplicável à instituição).',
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
      'dou',
      'dom',
      'diário oficial',
    ],
    documento_contrato: ['contrato', 'termo aditivo'],
    ignorar: ['minuta', 'extrato'],
  },
};

export function hostSeiValido(host) {
  if (typeof host !== 'string' || !host || host.length > 255) return false;
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return false;
  const hostname = host.split(':')[0];
  if (!hostname || hostname.includes('..') || /^[.-]|[.-]$/.test(hostname)) return false;
  try {
    const u = new URL(`https://${host}`);
    if (u.host.toLowerCase() !== host.toLowerCase()) return false;
    if (u.username || u.password || u.pathname !== '/') return false;
    if (u.port && (Number(u.port) < 1 || Number(u.port) > 65535)) return false;
    return true;
  } catch {
    return false;
  }
}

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
  const ex = ehObjeto(b.extracao) ? b.extracao : {};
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
