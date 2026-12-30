import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarChrome } from './chrome-falso.js';
import { instalarDom } from './dom-falso.js';

const { abas } = instalarChrome();
const dom = instalarDom();
const { carregar, atualizar, gravarItem } = await import('../src/lib/storage.js');
const { novoContrato } = await import('../src/lib/contratos.js');
const { todayISO, addDays, addMonths } = await import('../src/lib/dates.js');
await import('../src/sidepanel/sidepanel.js');

const respirar = () => new Promise((r) => { setTimeout(r, 60); });
await respirar();
const tela = () => dom.conteudo.textContent;
const aviso = () => dom.aviso.textContent;
const irPara = async (aba) => { dom.abas.ouvintes.click[0]({ target: { dataset: { aba } } }); await respirar(); };
const clicar = async (texto, n = 0) => {
  const b = dom.conteudo.todos.filter((x) => x.tagName === 'BUTTON' && x.textContent.startsWith(texto))[n];
  assert.ok(b, `button "${texto}" on: ${tela().slice(0, 300)}`);
  assert.ok(!b.disabled, `button "${texto}" is disabled: ${b.title}`);
  await b.onclick();
  await respirar();
};
const enviar = async (form) => { await form.onsubmit({ preventDefault() {}, target: form }); await respirar(); };
const formCom = (campo) => dom.conteudo.todos.find((x) => x.tagName === 'FORM' && x.elements[campo]);
const hoje = todayISO();

test('every tab renders while empty (alertas, inventario, dados, ajustes)', async () => {
  for (const a of ['alertas', 'inventario', 'dados', 'ajustes']) {
    await irPara(a);
    assert.ok(tela().length > 20, a);
    assert.doesNotMatch(tela(), /undefined|NaN|\[object/, a);
  }
});

test('safe extraction settings work in Ajustes without hardcoded sectors', async () => {
  await irPara('ajustes');
  assert.doesNotMatch(tela(), /AGE\/PE|Carregar setores padrão|Naturezas de despesa/);
  const db = await carregar();
  assert.equal(db.config.setores.length, 0);
  assert.equal(db.config.extracao.auto_entrar, false);
  assert.match(tela(), /Leitura segura/);
});

test('individual screen extraction opens line-by-line review and saves into ONE contract', async () => {
  abas.responder = async (_id, m) => (m.tipo === 'LER_TELA' ? {
    ok: true,
    idProc: '101',
    numero: '0001.000555/2026-01',
    doc: { id: '701', numero_sei: '7012345', nome: '1º Termo Aditivo (7012345)' },
    texto: 'Contrato nº 99/2026. CONTRATADA: Beta Ltda, CNPJ 11.222.333/0001-81. 1º Termo Aditivo: vigência de 01/01/2026 a 31/12/2026. 2º Termo Aditivo: prorrogação de 01/01/2027 a 31/12/2027.',
  } : { ok: true });
  await gravarItem('sei', { host: 'sei.exemplo.test' });
  await chrome.storage.session.set({ abaSei: 7, processoAberto: { tabId: 7, idProc: '101', numero: '0001.000555/2026-01', totalDocs: 2, totalPastasFechadas: 0, em: Date.now() } });
  const antes = (await carregar()).contratos.length;
  await irPara('inventario');
  await clicar('Extrair desta tela');
  assert.match(tela(), /Revisão linha por linha/);
  assert.match(tela(), /Histórico de Termos Aditivos, Vigências e Valores/);
  assert.doesNotMatch(tela(), /CONTATOS/);
  assert.match(tela(), /N° SEI 7012345/);
  assert.equal((await carregar()).contratos.length, antes);
  await clicar('Confirmar e salvar no Inventário');
  const depois = (await carregar()).contratos;
  assert.equal(depois.length, antes + 1);
  assert.equal(depois.at(-1).numero_contrato, '99/2026');
  assert.ok(depois.at(-1).ciclos.length >= 2);
});

test('DDO extraction with short text or no tree number still includes editable N° PROCESSO SEI', async () => {
  abas.responder = async (_id, m) => (m.tipo === 'LER_TELA' ? {
    ok: true,
    idProc: '102',
    numero: '0001.000777/2026-99',
    doc: { id: '702', numero_sei: '7099999', nome: 'DDO 12/2026 (7099999)' },
    texto: 'DDO',
  } : { ok: true });
  await irPara('inventario');
  await clicar('Extrair desta tela');
  assert.match(tela(), /N° PROCESSO SEI/);
  const antes = (await carregar()).contratos.length;
  await clicar('Confirmar e salvar no Inventário');
  const depois = (await carregar()).contratos;
  assert.equal(depois.length, antes + 1);
  assert.equal(depois.at(-1).sei, '0001.000777/2026-99');
});

test('manual contract creation, edit auditing and search', async () => {
  await irPara('inventario');
  await clicar('+ Novo contrato');
  const f = formCom('numero_contrato');
  f.elements.numero_contrato.value = '20/2026';
  f.elements.sei.value = '0001.000123/2026-11';
  f.elements.fornecedor.value = 'Empresa Modelo Ltda';
  f.elements.valor.value = '1234.56';
  f.elements.setor_responsavel.value = 'CONTRATOS';
  f.elements.data_celebracao.value = addMonths(addDays(hoje, 21), -12);
  await enviar(f);
  assert.match(aviso(), /Salvo/);
  assert.doesNotMatch(tela(), /^false|false$/m);
  assert.match(tela(), /D-30/);
  assert.match(tela(), /N° SEI 0001\.000123\/2026-11/);
  assert.match(tela(), /Ir ao processo da busca/);

  await clicar('Editar');
  assert.ok(tela().indexOf('N° PROCESSO SEI') < tela().indexOf('N° PROCESSO INTERNO'));
  const e = formCom('numero_contrato');
  e.elements.cnpj.value = '11.222.333/0001-80';
  e.elements.gestor.value = 'Ana';
  await enviar(e);
  assert.match(aviso(), /CNPJ inválido/);
  e.elements.cnpj.value = '11222333000181';
  e.elements.valor.value = '1500';
  e.elements._motivo.value = 'Reajuste';
  await enviar(e);
  const [c] = (await carregar()).contratos;
  assert.deepEqual([c.cnpj, c.gestor, c.log_auditoria.length, c.historico_valor[0].motivo], ['11.222.333/0001-81', 'Ana', 2, 'Reajuste']);
  assert.ok(c.campos_editados.includes('gestor'));
});

test('alerts and mapped N° SEI documents render cleanly', async () => {
  await atualizar((d) => {
    d.contratos.push(novoContrato({
      numero_contrato: '1/2020', sei: '1.2/2020', tipo_vigencia: '4º Aditivo',
      data_celebracao: '2020-01-01', termino_vigencia: addDays(hoje, 40),
      docs_novos: [{ id: '1', nome: 'Termo Aditivo (1234567)', numero_sei: '1234567' }],
      documentos_sei: [{ id: '1', numero_sei: '1234567', nome: 'Termo Aditivo (1234567)', campos: ['valor'], lido_em: '2026-01-01T00:00:00Z' }],
    }));
  });
  await irPara('alertas');
  assert.match(tela(), /D-60/);
  assert.match(tela(), /NOVO DOCUMENTO/);
  await irPara('inventario');
  assert.match(tela(), /1 doc\(s\) SEI/);
  assert.match(tela(), /Excluir/);
  await clicar('Excluir');
});

test('erase button clears everything', async () => {
  abas.responder = async () => ({ ok: true });
  await irPara('dados');
  globalThis.location = { reload() {} };
  await clicar('Apagar todos os dados');
  const db = await carregar();
  assert.deepEqual([db.contratos.length, db.config.setores.length], [0, 0]);
});
