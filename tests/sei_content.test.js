import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const codigo = readFileSync(new URL('../src/content/sei_content.js', import.meta.url), 'utf8');

// Runs the page script against a page that has only the given ids.
async function abrir(endereco, ids = [], extra = {}) {
  const enviadas = [];
  const botoes = [];
  let ouvir;
  const novo = () => ({ classList: { toggle() {} }, addEventListener(_t, f) { this.clicar = f; }, textContent: '' });
  const ctx = {
    URL, setTimeout, console, location: new URL(endereco),
    document: {
      body: { append: (b) => botoes.push(b) },
      createElement: novo,
      querySelector: (s) => (ids.some((id) => s.includes(id)) ? { getAttribute: () => '', textContent: '' } : null),
      querySelectorAll: () => [],
      ...extra,
    },
    chrome: { runtime: {
      id: 'teste',
      sendMessage: async (m) => { enviadas.push(m); return { ok: true, pendencias: 2, novos: 0 }; },
      onMessage: { addListener: (f) => { ouvir = f; } },
    } },
  };
  ctx.window = ctx;
  ctx.top = ctx;
  vm.runInNewContext(codigo, ctx);
  await new Promise((r) => { setTimeout(r, 20); });
  return { enviadas, botoes, ouvir };
}

test('login screen: shows the button that opens the panel and reads nothing', async () => {
  const p = await abrir('https://sei.exemplo.test/sip/login.php?sigla_orgao_sistema=X&sigla_sistema=SEI');
  assert.deepEqual(p.botoes.map((b) => b.textContent), ['⚠ 2 Fora do Prazo / Críticos']);
  assert.equal(JSON.stringify(p.enviadas), '[{"tipo":"SEI_LOGIN"}]');
  p.botoes[0].clicar();
  assert.equal(p.enviadas.at(-1).tipo, 'ABRIR_PAINEL');
  for (const tipo of ['LER_TELA', 'NAVEGAR']) assert.equal(p.ouvir({ tipo, acao: {} }, { id: 'teste' }, () => assert.fail('answered')), false);
});

test('pages that are not SEI are left alone', async () => {
  for (const u of ['https://loja.test/sei/produto', 'https://outro.test/sip/login.php?sigla_sistema=RH']) {
    const p = await abrir(u);
    assert.deepEqual([p.enviadas.length, p.botoes.length], [0, 0], u);
  }
});

test('SEI pages show the button', async () => {
  const p = await abrir('https://sei.exemplo.test/sei/controlador.php?acao=x', ['#lnkInfraUnidade']);
  assert.equal(p.enviadas[0].tipo, 'SEI_PAGINA');
  assert.equal(p.botoes.length, 1);
});

test('shortcuts inside a process: history, process data with a document selected, latest amendment', async () => {
  const cliques = [];
  const link = (nome, aoClicar) => ({ click() { cliques.push(nome); aoClicar?.(); } });
  let processoSelecionado = false;
  const no = (id, texto, aoClicar) => ({ id: `anchor${id}`, textContent: texto, ...link(texto, aoClicar) });
  const nos = [
    no(101, '0001.000123/2026-11', () => { processoSelecionado = true; }),
    no(1, 'Contrato 20/2026 (71)'), no(2, 'Termo Aditivo 01 (72)'), no(3, 'Minuta de Termo Aditivo (73)'),
  ];
  const arvore = {
    body: {},
    querySelector: (s) => (s === '#divConsultarAndamento a' ? link('andamento') : null),
    querySelectorAll: (s) => (s.startsWith('a[id') ? nos : []),
  };
  const visualizacao = {
    body: {},
    querySelector: (s) => (s.includes('procedimento_alterar') && processoSelecionado ? link('dados') : null),
    querySelectorAll: () => [],
  };
  const quadros = [{ id: 'ifrArvore', src: '', contentDocument: arvore }, { id: 'ifrVisualizacao', src: '', contentDocument: visualizacao }];
  const p = await abrir('https://sei.exemplo.test/sei/controlador.php?acao=procedimento_trabalhar&id_procedimento=101', ['#txtPesquisaRapida'], {
    querySelector: (s) => (s === '#txtPesquisaRapida' ? {} : s === '#ifrArvore' ? { addEventListener() {} } : null),
    querySelectorAll: (s) => (s.startsWith('iframe') ? quadros : []),
  });
  const ir = (destino) => new Promise((r) => { p.ouvir({ tipo: 'NAVEGAR', acao: { destino, numero: '0001.000123/2026-11', termos: ['contrato', 'termo aditivo'], ignorar: ['minuta'] } }, { id: 'teste' }, r); });
  for (const d of ['andamentos', 'dados', 'contrato']) assert.equal((await ir(d)).ok, true, d);
  assert.deepEqual(cliques, ['andamento', '0001.000123/2026-11', 'dados', 'Termo Aditivo 01 (72)']);
  assert.equal(p.ouvir({ tipo: 'LER_TELA' }, { id: 'outra' }, () => assert.fail('wrong sender')), false);
  p.ouvir({ tipo: 'DESVINCULAR' }, { id: 'teste' }, () => {});
  assert.equal(p.ouvir({ tipo: 'LER_TELA' }, { id: 'teste' }, () => assert.fail('unbound')), false);
});

test('clicarSeguro prevents default on javascript: links and leaves normal links alone', async () => {
  const eventos = [];
  const criarLink = (href, nome) => {
    const ouvintes = [];
    const el = {
      tagName: 'A',
      id: `anchor${nome}`,
      textContent: nome,
      getAttribute: (k) => (k === 'href' ? href : ''),
      closest: () => el,
      addEventListener: (_t, f) => ouvintes.push(f),
      removeEventListener: (_t, f) => { const i = ouvintes.indexOf(f); if (i >= 0) ouvintes.splice(i, 1); },
      click: () => {
        let prevented = false;
        for (const f of [...ouvintes]) f({ preventDefault() { prevented = true; } });
        eventos.push({ nome, prevented });
      },
    };
    return el;
  };
  const jsDoc = criarLink('javascript:void(0);', 'Contrato JS (91)');
  const normalDoc = criarLink('controlador.php?acao=doc', 'Contrato Normal (92)');
  const arvore = { body: {}, querySelector: () => null, querySelectorAll: (s) => (s.startsWith('a[id') ? [jsDoc, normalDoc] : []) };
  const quadros = [{ id: 'ifrArvore', src: '', contentDocument: arvore }];
  const p = await abrir('https://sei.exemplo.test/sei/controlador.php?acao=procedimento_trabalhar&id_procedimento=101', ['#txtPesquisaRapida'], {
    querySelector: (s) => (s === '#txtPesquisaRapida' ? {} : s === '#ifrArvore' ? { addEventListener() {} } : null),
    querySelectorAll: (s) => (s.startsWith('iframe') ? quadros : []),
  });
  const ir = (termos) => new Promise((r) => { p.ouvir({ tipo: 'NAVEGAR', acao: { destino: 'contrato', numero: '0001.000123/2026-11', termos, ignorar: [] } }, { id: 'teste' }, r); });
  await ir(['contrato js']);
  await ir(['contrato normal']);
  assert.deepEqual(eventos, [{ nome: 'Contrato JS (91)', prevented: true }, { nome: 'Contrato Normal (92)', prevented: false }]);
});

test('lerArvore and LER_TELA accept non-standard internal SEI process IDs', async () => {
  const no = (id, texto) => ({ id: `anchor${id}`, textContent: texto, title: texto, click() {} });
  const arvore = { body: {}, querySelector: () => null, querySelectorAll: (s) => (s.startsWith('a[id') ? [no(101, 'INT-0042/26'), no(1, 'DDO (99)')] : []) };
  const quadros = [{ id: 'ifrArvore', src: '', contentDocument: arvore }];
  const p = await abrir('https://sei.exemplo.test/sei/controlador.php?acao=procedimento_trabalhar&id_procedimento=101', ['#txtPesquisaRapida'], {
    querySelector: (s) => (s === '#txtPesquisaRapida' ? {} : s === '#ifrArvore' ? { addEventListener() {} } : null),
    querySelectorAll: (s) => (s.startsWith('iframe') ? quadros : []),
  });
  const resp = await new Promise((r) => { p.ouvir({ tipo: 'LER_TELA' }, { id: 'teste' }, r); });
  assert.equal(resp.numero, 'INT-0042/26');
});
