import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarChrome } from './chrome-falso.js';
import { instalarDom } from './dom-falso.js';

const { abas } = instalarChrome();
const dom = instalarDom();
const { carregar } = await import('../src/lib/storage.js');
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

test('first use: the notice leads to the sector settings and disappears afterwards', async () => {
  assert.match(tela(), /ainda não configurou seus setores/);
  await clicar('Configurar setores');
  const f = formCom('sigla');
  Object.assign(f.elements.sigla, { value: 'SETX' });
  Object.assign(f.elements.termos, { value: 'limpeza, zeladoria' });
  Object.assign(f.elements.email, { value: 'setx@exemplo.gov.br' });
  f.elements.avisos.checked = true;
  await enviar(f);
  assert.deepEqual((await carregar()).config.setores, [{ sigla: 'SETX', nome: '', termos: ['limpeza', 'zeladoria'], email: 'setx@exemplo.gov.br', avisos: true }]);
  const repetido = formCom('sigla');
  repetido.elements.sigla.value = 'setx';
  await enviar(repetido);
  assert.match(aviso(), /já está cadastrado/);
  await irPara('alertas');
  assert.doesNotMatch(tela(), /ainda não configurou/);
});

test('every screen renders while empty', async () => {
  for (const a of ['alertas', 'novos', 'inventario', 'filaA', 'filaB', 'dados', 'ajustes']) {
    await irPara(a);
    assert.ok(tela().length > 20, a);
    assert.doesNotMatch(tela(), /undefined|NaN|\[object/, a);
  }
});

test('contract: extraction from the page, saving and search by sector term', async () => {
  abas.responder = async (_id, m) => (m.tipo === 'LER_TELA' ? {
    ok: true, numero: '0001.000123/2026-11',
    texto: 'Contrato nº 20/2026. CONTRATADA: Empresa Modelo Ltda, CNPJ 11.222.333/0001-81. Objeto: serviço de limpeza predial. Valor global: R$ 1.234,56',
  } : { ok: true });
  await chrome.storage.session.set({ abaSei: 7 });
  await irPara('inventario');
  await clicar('Extrair da tela do SEI');
  assert.match(tela(), /Valores encontrados.*Empresa Modelo Ltda/);
  assert.equal((await carregar()).contratos.length, 0);
  await clicar('Usar os marcados');
  const f = formCom('numero_contrato');
  assert.deepEqual(['numero_contrato', 'fornecedor', 'valor', 'setor_responsavel', 'sei'].map((k) => f.elements[k].value), ['20/2026', 'Empresa Modelo Ltda', '1234.56', 'SETX', '0001.000123/2026-11']);
  f.elements.data_celebracao.value = addMonths(addDays(hoje, 21), -12);
  await enviar(f);
  assert.match(aviso(), /Salvo.*Campos obrigatórios em branco/);
  assert.match(tela(), /D-30/);
  const busca = dom.conteudo.todos.find((x) => x.type === 'search');
  busca.oninput({ target: { value: 'zeladoria' } });
  assert.match(tela(), /1 de 1 contrato/);
  busca.oninput({ target: { value: 'inexistente' } });
  assert.match(tela(), /0 de 1 contrato/);
  busca.oninput({ target: { value: '' } });
});

test('an edit is audited and keeps typed data when validation fails', async () => {
  await clicar('Editar');
  const f = formCom('numero_contrato');
  f.elements.cnpj.value = '11.222.333/0001-80';
  f.elements.gestor.value = 'Ana';
  await enviar(f);
  assert.match(aviso(), /CNPJ inválido/);
  assert.equal(formCom('numero_contrato').elements.gestor.value, 'Ana');
  f.elements.cnpj.value = '11222333000181';
  f.elements.valor.value = '1500';
  f.elements._motivo.value = 'Reajuste';
  await enviar(f);
  const [c] = (await carregar()).contratos;
  assert.deepEqual([c.cnpj, c.gestor, c.log_auditoria.length, c.historico_valor[0].motivo], ['11.222.333/0001-81', 'Ana', 2, 'Reajuste']);
  await clicar('Editar');
  assert.match(tela(), /Trilha de auditoria.*Reajuste|Reajuste.*Trilha de auditoria/s);
  assert.ok(!dom.conteudo.todos.some((x) => x.tagName === 'BUTTON' && x.textContent === 'Excluir'));
  await clicar('Cancelar');
});

test('renewal: blocked until signatures are done, then moves the contract to the next cycle', async () => {
  await clicar('Novo aditivo ordinário');
  assert.match(tela(), /Documentos da contratada \(11\)/);
  const preencher = async () => {
    const f = formCom('meses');
    f.elements.numero.value = '01/2027';
    f.elements.data.value = hoje;
    await enviar(f);
  };
  await preencher();
  assert.match(aviso(), /Conclua antes/);
  const passo = (t) => dom.conteudo.todos.find((x) => x.tagName === 'LABEL' && x.className === 'check-row' && x.textContent.startsWith(t)).todos.find((x) => x.type === 'checkbox');
  const marcar = async (t) => { const c = passo(t); assert.ok(!c.disabled, t); c.checked = true; c.onchange({ target: c }); await respirar(); };
  assert.equal(passo('Assinatura das autoridades').disabled, true);
  await marcar('Assinatura do Setor');
  await marcar('Aval do Jurídico');
  await marcar('Assinatura das autoridades');
  assert.match(aviso(), /2 assinantes diferentes/);
  dom.conteudo.todos.find((x) => x.attrs['aria-label'] === 'Assinantes').value = 'Bia, Caio';
  await marcar('Assinatura das autoridades');
  await preencher();
  const db = await carregar();
  assert.deepEqual([db.contratos[0].tipo_vigencia, db.contratos[0].status, db.filaB[0].status], ['1º Aditivo', 'Vigente', 'Concluída']);
  assert.match(dom.perguntas.at(-1), /11 documento\(s\)/);
});

test('erase button', async () => {
  await irPara('dados');
  globalThis.location = { reload() {} };
  await clicar('Apagar todos os dados');
  const db = await carregar();
  assert.deepEqual([db.contratos.length, db.filaB.length, db.config.setores.length], [0, 0, 0]);
});

test('filled queues and alerts render without holes', async () => {
  const { atualizar } = await import('../src/lib/storage.js');
  const { novoContrato, novaFilaB, novaFilaA } = await import('../src/lib/contratos.js');
  await atualizar((d) => {
    const c = novoContrato({ numero_contrato: '1/2020', sei: '1.2/2020', tipo_vigencia: '4º Aditivo', data_celebracao: '2020-01-01', termino_vigencia: addDays(hoje, 40), docs_novos: [{ id: '1', nome: 'Termo Aditivo (1234567)' }] });
    const b = novaFilaB(c.id);
    b.checklist[0].data_validade = '2020-01-01';
    d.contratos.push(c);
    d.filaB.push(b);
    d.filaA.push(novaFilaA({ sei: '9' }));
  });
  await irPara('alertas');
  assert.match(tela(), /D-60.*DOCUMENTO VENCIDO|DOCUMENTO VENCIDO.*D-60/s);
  await clicar('Planejar nova contratação');
  assert.match(tela(), /Substitui o contrato 1\/2020/);
  await irPara('filaB');
  await clicar('Detalhes');
  assert.doesNotMatch(tela(), /undefined|NaN|\[object/);
  await irPara('inventario');
  assert.ok(dom.conteudo.todos.find((x) => x.textContent === 'Novo aditivo ordinário' && x.tagName === 'BUTTON').disabled);
});
