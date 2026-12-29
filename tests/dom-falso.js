// Tiny DOM stand-in: enough to render the panel screens and press their buttons under `node --test`.

class No {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), filhos: [], pai: null, attrs: {}, dataset: {}, className: '', style: {}, ouvintes: {} }); }

  append(...xs) {
    for (const x of xs) {
      if (x === undefined || x === null || typeof x === 'boolean') throw new Error(`append(${x}) in <${this.tagName}>`);
      if (x instanceof No) x.pai = this;
      this.filhos.push(x instanceof No ? x : String(x));
    }
  }

  replaceChildren(...xs) { this.filhos = []; this.append(...xs); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(t, f) { (this.ouvintes[t] ||= []).push(f); }
  remove() { if (this.pai) this.pai.filhos = this.pai.filhos.filter((x) => x !== this); }
  focus() { document.activeElement = this; }
  get textContent() { return this.filhos.map((x) => (x instanceof No ? x.textContent : x)).join(''); }
  set textContent(v) { this.filhos = v === '' ? [] : [String(v)]; }
  get todos() { return this.filhos.filter((x) => x instanceof No).flatMap((x) => [x, ...x.todos]); }
  get classList() { return { toggle: () => {}, add: () => {}, remove: () => {} }; }
  get elements() { return Object.fromEntries(this.todos.filter((x) => x.name).map((x) => [x.name, x])); }

  get value() {
    if (this.valor !== undefined) return this.valor;
    if (this.tagName !== 'SELECT') return '';
    const os = this.todos.filter((x) => x.tagName === 'OPTION');
    return (os.find((o) => o.selected) || os[0])?.value ?? '';
  }

  set value(v) { this.valor = String(v); }

  querySelectorAll(sel) {
    const partes = sel.split(',').map((s) => s.trim());
    return this.todos.filter((x) => partes.some((s) => (s === '#abas button' ? x.dataset.aba : x.tagName === s.toUpperCase())));
  }
}

export function instalarDom() {
  const ids = {};
  for (const id of ['conteudo', 'aviso', 'abas', 'sessao']) ids[id] = new No('div');
  const raiz = new No('body');
  raiz.append(...Object.values(ids));
  globalThis.document = {
    body: raiz,
    activeElement: null,
    createElement: (t) => new No(t),
    getElementById: (id) => ids[id] || raiz.todos.find((x) => x.id === id) || null,
    querySelectorAll: (s) => raiz.querySelectorAll(s),
  };
  globalThis.FormData = class {
    constructor(form) {
      this.m = new Map(form.todos.filter((x) => x.name && (x.type !== 'checkbox' || x.checked)).map((x) => [x.name, x.type === 'checkbox' ? 'on' : x.value]));
    }

    get(k) { return this.m.get(k) ?? null; }
    has(k) { return this.m.has(k); }
    [Symbol.iterator]() { return this.m[Symbol.iterator](); }
  };
  globalThis.scrollTo = () => {};
  const perguntas = [];
  globalThis.confirm = (t) => { perguntas.push(t); return true; };
  return { ...ids, perguntas };
}
