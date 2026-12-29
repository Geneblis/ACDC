import test from 'node:test';
import assert from 'node:assert/strict';
import {
  avaliarRenovacao, calcAlerta, listarPendencias, atualizarStatusAutomatico, podeMarcarPasso, podeConcluirEtapa, vigenciaAcumulada,
} from '../src/lib/rulesEngine.js';
import {
  novoContrato, aplicarAditivo, salvarContrato, validarContrato, novaFilaA, novaFilaB, promoverFilaA,
  registrarArvore, tratarDocumento, podeConcluirRenovacao, lerNaturezas,
} from '../src/lib/contratos.js';
import { addDays } from '../src/lib/dates.js';

const HOJE = '2026-06-01';
const contrato = (x) => novoContrato({ numero_contrato: '1/2026', data_celebracao: '2025-07-01', ...x });
const venceEm = (dias, x) => contrato({ termino_vigencia: addDays(HOJE, dias), ...x });

test('RN01/RN02/RN04: four renewals reach 60 months, the fifth is blocked', () => {
  let c = contrato({ data_celebracao: '2021-01-01' });
  for (let i = 1; i <= 4; i++) {
    const r = aplicarAditivo(c, { numero: `${i}` });
    assert.ok(r.ok, `renewal ${i}`);
    c = r.contrato;
  }
  assert.equal(vigenciaAcumulada(c), 60);
  assert.equal(c.termino_vigencia, '2025-12-31');
  assert.deepEqual(c.ciclos.map((x) => x.ciclo), [0, 1, 2, 3, 4]);
  assert.equal(c.objeto_aditado.length, 4);
  assert.equal(aplicarAditivo(c).regra, 'RN04');
  assert.equal(avaliarRenovacao(contrato({ data_celebracao: '2021-01-01', termino_vigencia: '2025-12-31' })).regra, 'RN01');
});

test('RN01: an edit cannot push a contract past the limit, an old one can be registered', () => {
  const c = contrato({ data_celebracao: '2021-01-01', termino_vigencia: '2025-12-31' });
  assert.equal(validarContrato({ ...c, termino_vigencia: '2026-12-31' }, [c]).erros.length, 1);
  assert.equal(validarContrato({ ...c, id: 'outro', numero_contrato: '2/2026', termino_vigencia: '2026-12-31' }, [c]).erros.length, 0);
});

test('RN03/RN04: alert milestones', () => {
  const codigos = (x) => [91, 90, 30, 3, 0, -1].map((d) => calcAlerta(venceEm(d, x), HOJE).codigo);
  assert.deepEqual(codigos(), ['OK', 'D-90', 'D-30', 'D-3', 'D-3', 'VENCIDO']);
  const ultimo = { tipo_vigencia: '4º Aditivo' };
  assert.equal(calcAlerta(venceEm(60, ultimo), HOJE).codigo, 'D-60');
  assert.equal(calcAlerta(venceEm(60, ultimo), HOJE).semaforo, 'roxo');
  assert.deepEqual([91, 90, 29].map((d) => calcAlerta(venceEm(d), HOJE).semaforo), ['verde', 'amarelo', 'vermelho']);
  assert.equal(calcAlerta(venceEm(-5, { status: 'Encerrado' }), HOJE).codigo, null);
});

test('RN03: D-90 changes the status, except in the last cycle', () => {
  const db = { contratos: [venceEm(80), venceEm(80, { tipo_vigencia: '4º Aditivo' }), venceEm(200)] };
  assert.equal(atualizarStatusAutomatico(db, HOJE), true);
  assert.deepEqual(db.contratos.map((c) => c.status), ['Em renovação', 'Vigente', 'Vigente']);
  assert.equal(atualizarStatusAutomatico(db, HOJE), false);
});

test('RF02.2: severity order, expired and pending documents, finished renewals ignored', () => {
  const [a, b, c] = [venceEm(20), venceEm(-1), venceEm(70)];
  const fila = novaFilaB(a.id);
  fila.checklist[6].data_validade = addDays(HOJE, -2);
  const pronta = { ...novaFilaB(c.id), status: 'Concluída' };
  pronta.checklist[0].status = 'Vencido';
  const tipos = listarPendencias({ contratos: [a, b, c], filaB: [fila, pronta] }, HOJE).map((i) => i.tipo);
  assert.deepEqual(tipos, ['VENCIDO', 'D-30', 'DOC_VENCIDO', 'DOC_PENDENTE', 'D-90']);
});

test('RN05: technical certificate never appears in renewals', () => {
  const f = novaFilaB('x');
  assert.equal(f.checklist.length, 11);
  assert.ok(!f.checklist.some((d) => /atestado/i.test(d.nome)));
  assert.ok(novaFilaA().atestado);
});

test('RN06: authorization order in both queues', () => {
  const feito = { concluido: true };
  const nomes = ['Ana', 'Beto'];
  assert.equal(podeMarcarPasso('B', { assinatura_contratos: feito }, 'diretores', { nomes }).ok, false);
  const pad = { assinatura_contratos: feito, aval_juridico: feito };
  assert.equal(podeMarcarPasso('B', pad, 'diretores', { nomes }).ok, true);
  assert.equal(podeMarcarPasso('B', pad, 'diretores', { nomes: ['Ana', 'ana '] }).ok, false);
  assert.equal(podeMarcarPasso('B', pad, 'assinatura_contratos', { concluir: false }).ok, false);
  assert.equal(podeMarcarPasso('A', { instrucao_contratos: feito }, 'envio_selecao').ok, false);
  assert.equal(podeConcluirEtapa('B', { pad }, 'pad').ok, false);
  assert.equal(podeConcluirEtapa('B', { pad: { ...pad, diretores: feito } }, 'pad').ok, true);
  assert.equal(podeConcluirRenovacao({ pad }).ok, false);
  assert.equal(podeConcluirRenovacao({ pad: { ...pad, diretores: feito } }).ok, true);
});

test('RF05/RF08: audit log and value/CNPJ history', () => {
  const c = contrato({ valor: 100, gestor: 'Ana', cnpj: '11.222.333/0001-81', naturezas_despesa: lerNaturezas('3.3.90.39 - Serviços') });
  const db = { contratos: [c] };
  salvarContrato(db, { id: c.id, valor: 120, gestor: 'Beto', cnpj: '11.444.777/0001-61', naturezas_despesa: lerNaturezas('3.3.90.39 - Serviços\n4.4.90.52') }, { usuario: 'u', doc: '99' });
  const n = db.contratos[0];
  assert.deepEqual(n.log_auditoria.map((l) => l.campo), ['gestor', 'valor', 'naturezas_despesa']);
  assert.equal(n.log_auditoria[0].doc_sei, '99');
  assert.deepEqual([n.historico_valor[0].de, n.historico_valor[0].para, n.historico_cnpj.length], [100, 120, 1]);
  salvarContrato(db, { id: c.id, objeto: 'x' });
  assert.equal(db.contratos[0].log_auditoria.length, 3);
});

test('unique contract number, CNPJ and missing required fields', () => {
  const c = contrato();
  assert.match(validarContrato({ ...c, id: 'z' }, [c]).erros[0], /Já existe/);
  assert.match(validarContrato({ ...c, cnpj: '11.222.333/0001-80' }, []).erros[0], /CNPJ/);
  assert.match(validarContrato(c, []).avisos.join(), /FORNECEDOR/);
});

test('RF06.2: promotion requires publication', () => {
  const r = novaFilaA({ numero_contrato: '5/2026', data_celebracao: '2026-01-10', numero_processo: 'P1' });
  assert.equal(promoverFilaA(r).ok, false);
  r.etapas.publicacao = { concluida: true };
  const { contrato: c } = promoverFilaA(r);
  assert.deepEqual([c.status, c.tipo_vigencia, c.termino_vigencia, c.numero_processo], ['Vigente', '12m Inicial', '2027-01-09', 'P1']);
});

test('RF04.5: new amendments in the process tree are reported once', () => {
  const c = contrato();
  const docs = [{ id: '1', nome: 'Termo Aditivo 01 (123)' }, { id: '2', nome: 'Minuta de Termo Aditivo (124)' }, { id: '3', nome: 'Ofício (125)' }];
  assert.equal(registrarArvore(c, docs), true);
  assert.deepEqual(c.docs_novos.map((d) => d.id), ['1']);
  tratarDocumento(c, '1');
  assert.equal(registrarArvore(c, docs), false);
});
