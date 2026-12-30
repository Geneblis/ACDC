import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarChrome } from './chrome-falso.js';

const { enviar, abas, badge } = instalarChrome();
await import('../src/background/service_worker.js');
const { atualizar, carregar, apagarTudo, excluirContrato, lerItem } = await import('../src/lib/storage.js');
const { novoContrato } = await import('../src/lib/contratos.js');

const pagina = (host = 'sei.exemplo.test', tab = 7) => ({ id: 'teste', url: `https://${host}/sei/controlador.php`, tab: { id: tab } });
const painel = { id: 'teste', url: 'chrome-extension://teste/src/sidepanel/sidepanel.html' };
const respirar = () => new Promise((r) => { setTimeout(r, 30); });
const SEI = '0001.000123/2026-11';
const item = (id, numero, vermelho, tipo) => ({ id, numero, vermelho, dica: `return infraTooltipMostrar('Serviço','${tipo}');` });

test('data from early builds moves to IndexedDB and leaves the old storage', async () => {
  await chrome.storage.local.set({ acdc_db_v1: { versao: 1, contratos: [{ id: 'velho', numero_contrato: '1/2025' }], filaA: [], filaB: [], config: {} } });
  assert.equal((await carregar()).contratos[0].numero_contrato, '1/2025');
  assert.deepEqual(await chrome.storage.local.get(null), {});
  await atualizar((d) => { d.contratos = []; });
  assert.equal((await carregar()).contratos.length, 0);
});

test('SEI_LOGIN does not bind host or set hostNovo', async () => {
  const login = { id: 'teste', url: 'https://sei.login.test/sip/login.php?sigla_sistema=SEI', tab: { id: 5 } };
  const r = await enviar({ tipo: 'SEI_LOGIN' }, login);
  assert.deepEqual(r, { ok: true, pendencias: 0, novos: 0 });
  assert.equal(await lerItem('sei'), undefined);
  assert.equal((await chrome.storage.session.get('hostNovo')).hostNovo, undefined);
});

test('the first SEI address is trusted, another one is refused until the user accepts', async () => {
  const r = await enviar({ tipo: 'SEI_PAGINA', sessao: { usuario: 'Ana', unidade: 'U' }, idProc: '', temPesquisa: true }, pagina());
  assert.equal(r.ok, true);
  assert.equal((await enviar({ tipo: 'SEI_PAGINA' }, pagina('malicioso.test'))).ok, false);
  assert.equal((await chrome.storage.session.get('hostNovo')).hostNovo, 'malicioso.test');
  assert.equal((await chrome.storage.session.get('sessaoSei')).sessaoSei.usuario, 'Ana');
});

test('pages cannot call panel actions and unknown messages are ignored', async () => {
  assert.equal(await enviar({ tipo: 'NAVEGAR', destino: 'processo', numero: '1' }, pagina()), undefined);
  assert.equal(await enviar({ tipo: 'constructor' }, pagina()), undefined);
  assert.equal(await enviar({ tipo: 'SEI_PAGINA' }, { ...pagina(), id: 'outra-extensao' }), undefined);
});

test('new processes: unread contract process is counted until it is opened', async () => {
  const contrato = novoContrato({ sei: SEI, numero_contrato: '20/2026', termino_vigencia: '2020-01-01' });
  await atualizar((d) => { d.contratos.push(contrato); });
  const r = await enviar({ tipo: 'LISTA_PROCESSOS', itens: [
    item('101', SEI, false, 'Contrato'), item('102', '0001.000999/2026-22', true, 'Licitação: Pregão'), item('103', '0001.000777/2026-33', true, 'Pessoal: Férias'),
    { id: 'x', numero: 1 }, null,
  ] }, pagina());
  assert.deepEqual(r.marcas.map((m) => [m.id, m.novo, m.semaforo]), [['101', false, 'vermelho'], ['102', true, undefined], ['103', false, undefined]]);
  await respirar();
  assert.equal(badge.texto, '2');
  await enviar({ tipo: 'SEI_PAGINA', idProc: '102', temPesquisa: true }, pagina());
  await respirar();
  assert.equal(badge.texto, '1');
});

test('open process notification stores light metadata without auto-saving contracts', async () => {
  const antes = (await carregar()).contratos.length;
  await enviar({ tipo: 'PROCESSO_ABERTO', idProc: '101', numero: SEI, totalDocs: 72, totalPastasFechadas: 3 }, pagina());
  const p = (await chrome.storage.session.get('processoAberto')).processoAberto;
  assert.deepEqual([p.idProc, p.numero, p.totalDocs, p.totalPastasFechadas], ['101', SEI, 72, 3]);
  assert.equal((await carregar()).contratos.length, antes);
});

test('navigation: validates destination and numero, searches first, then acts; throttled', async () => {
  assert.equal((await enviar({ tipo: 'NAVEGAR', destino: 'invalido', numero: SEI }, painel)).ok, false);
  assert.equal((await enviar({ tipo: 'NAVEGAR', destino: 'dados', numero: '   ' }, painel)).ok, false);
  assert.equal((await enviar({ tipo: 'NAVEGAR', destino: 'dados', numero: '123\r\n456' }, painel)).ok, false);
  abas.responder = async () => ({ ok: true });
  assert.equal((await enviar({ tipo: 'NAVEGAR', destino: 'andamentos', numero: SEI }, painel)).ok, true);
  assert.match((await enviar({ tipo: 'NAVEGAR', destino: 'andamentos', numero: SEI }, painel)).erro, /Aguarde/);
  const outraAba = await enviar({ tipo: 'SEI_PAGINA', idProc: '101', temPesquisa: true }, pagina(undefined, 8));
  assert.equal(outraAba.acao, null);
  const r = await enviar({ tipo: 'SEI_PAGINA', idProc: '101', temPesquisa: true }, pagina());
  assert.equal(r.acao.destino, 'andamentos');
  assert.equal((await enviar({ tipo: 'SEI_PAGINA', idProc: '101', temPesquisa: true }, pagina())).acao, null);
});

test('navigation without a SEI tab opens SEI and survives the login', async () => {
  abas.responder = async () => { throw new Error('closed'); };
  await chrome.storage.session.remove('ultimaNavegacao');
  await enviar({ tipo: 'NAVEGAR', destino: 'dados', numero: SEI }, painel);
  assert.deepEqual(abas.criadas, ['https://sei.exemplo.test/sei/']);
  assert.equal((await enviar({ tipo: 'SEI_PAGINA', temPesquisa: false }, pagina(undefined, 9))).acao, null);
  assert.deepEqual((await enviar({ tipo: 'SEI_PAGINA', temPesquisa: true }, pagina(undefined, 9))).acao, { destino: 'pesquisar', numero: SEI });
  assert.equal((await enviar({ tipo: 'SEI_PAGINA', idProc: '101', temPesquisa: true }, pagina(undefined, 9))).acao.destino, 'dados');
});

test('excluirContrato removes an audited contract selectively', async () => {
  const c = novoContrato({ sei: '0001.000888/2026-01', numero_contrato: '88/2026', log_auditoria: [{ em: '2026-01-01', usuario: 'u', campo: 'valor', anterior: '1', novo: '2', doc_sei: '' }] });
  await atualizar((d) => { d.contratos.push(c); });
  await excluirContrato(c.id);
  assert.equal((await carregar()).contratos.some((x) => x.id === c.id), false);
});

test('erase everything leaves nothing behind', async () => {
  await apagarTudo();
  await respirar();
  const db = await carregar();
  assert.deepEqual([db.contratos, db.config.setores, await lerItem('sei'), await lerItem('vistos')], [[], [], undefined, undefined]);
  assert.deepEqual([await chrome.storage.local.get(null), await chrome.storage.session.get(null), badge.texto], [{}, {}, '']);
});
