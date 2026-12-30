// Small DOM helpers. Text always goes through textContent/append, never innerHTML.

export function h(tag, props = {}, ...filhos) {
  const { attrs = {}, style, ...resto } = props;
  const el = Object.assign(document.createElement(tag), resto);
  if (style && typeof style === 'object') Object.assign(el.style, style);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...filhos.flat().filter((x) => x != null && x !== false && x !== ''));
  return el;
}

export const botao = (texto, onclick, classe = 'mini', props = {}) => h('button', { type: 'button', className: `btn ${classe}`, onclick, ...props }, texto);

export const campo = (texto, controle, dica = '', extra = null) => h('label', { className: 'campo' },
  h('span', { className: 'campo-rotulo' }, texto, extra),
  controle,
  dica && h('small', { className: 'campo-dica' }, dica));

export const pilula = (texto, classe = 'neutro', props = {}) => h('span', { className: `pill pill-${classe}`, ...props }, texto);

export function barraProgresso(atual, total, classe = 'azul', legenda = '') {
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((atual / total) * 100))) : 0;
  return h('div', { className: 'progresso' },
    h('div', { className: 'progresso-trilha', attrs: { role: 'progressbar', 'aria-valuenow': atual, 'aria-valuemin': 0, 'aria-valuemax': total } },
      h('div', { className: `progresso-barra ${classe}`, style: { width: `${pct}%` } })),
    legenda && h('span', { className: 'progresso-legenda' }, legenda));
}

export const dicaBox = (titulo, texto, variante = 'info', ...extras) => h('div', { className: `dica-box dica-${variante}` },
  titulo && h('strong', { className: 'dica-titulo' }, titulo),
  texto && h('p', { className: 'dica-texto' }, texto),
  ...extras);

export function kpiCard(valor, rotulo, variante = 'neutro', onclick = null) {
  const tag = onclick ? 'button' : 'div';
  const props = { className: `kpi kpi-${variante}${onclick ? ' kpi-btn' : ''}`, ...(onclick ? { type: 'button', onclick } : {}) };
  return h(tag, props, h('span', { className: 'kpi-valor' }, String(valor)), h('span', { className: 'kpi-rotulo' }, rotulo));
}

export function selectEl(opcoes, valor, props = {}, vazio = '—') {
  const lista = valor && !opcoes.includes(valor) ? [...opcoes, valor] : opcoes;
  return h('select', props,
    vazio !== null && h('option', { value: '' }, vazio),
    ...lista.map((o) => h('option', { value: o, selected: o === valor }, o)));
}

let contador = 0;
// Free text with suggestions: works before any institution list is configured.
export function sugestao(opcoes, valor, props = {}) {
  const id = `lista-${++contador}`;
  return h('span', { className: 'sugestao' },
    h('input', { type: 'text', value: valor || '', ...props, attrs: { list: id } }),
    h('datalist', { id }, ...opcoes.map((o) => h('option', { value: o }))));
}

export const secao = (titulo, ...filhos) => h('section', { className: 'bloco' }, h('h3', { className: 'secao' }, titulo), ...filhos);

export function escolherArquivo(maximo, aoLer) {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true,
    onchange: async () => {
      const arquivo = input.files[0];
      input.value = '';
      if (!arquivo) return;
      if (arquivo.size > maximo) { aoLer(new Error('Arquivo grande demais.')); return; }
      let dados = null;
      try { dados = JSON.parse(await arquivo.text()); } catch { aoLer(new Error('O arquivo não é um JSON válido.')); return; }
      aoLer(null, dados);
    },
  });
  return input;
}
