import test from 'node:test';
import assert from 'node:assert/strict';
import {
  avaliarRenovacao, calcAlerta, listarPendencias, atualizarStatusAutomatico, vigenciaAcumulada,
} from '../src/lib/rulesEngine.js';
import {
  novoContrato, aplicarAditivo, salvarContrato, validarContrato, mesclarExtracaoNoContrato,
  aplicarRevisaoConfirmada, registrarArvore, tratarDocumento,
  classificarVigenciaItem, ordenarCiclos, escolherVigenciaAtual,
} from '../src/lib/contratos.js';

test('aplicarRevisaoConfirmada groups multiple renewals into ONE contract and respects manual choices', () => {
  const base = novoContrato({ sei: '0001.000123/2026-11', numero_contrato: '20/2026' });
  const final = aplicarRevisaoConfirmada(base, {
    campos: [{ key: 'fornecedor', valor: 'Alfa Ltda', numero_sei: '7001', nome_doc: 'Contrato (7001)', pagina: 1, trecho: 'Alfa Ltda' }],
    prorrogacoes: [
      { tipo: 'Termo Aditivo', ta: '1º TA', inicio: '2025-01-01', termino: '2025-12-31', meses: 12, numero_sei: '7002', nome_doc: '1º TA', usarComoAtual: false },
      { tipo: 'Termo Aditivo', ta: '2º TA', inicio: '2026-01-01', termino: '2026-12-31', meses: 12, valor: 2500, numero_sei: '7003', nome_doc: '2º TA', usarComoAtual: true },
    ],
    documentos: [
      { id: '1', numero_sei: '7001', nome: 'Contrato (7001)', categoria: 'Contrato Inicial' },
      { id: '2', numero_sei: '7002', nome: '1º TA (7002)', categoria: 'Termo Aditivo' },
      { id: '3', numero_sei: '7003', nome: '2º TA (7003)', categoria: 'Termo Aditivo' },
      { id: '4', numero_sei: '7004', nome: 'Minuta (7004)', categoria: 'Ignorar' },
    ],
  }, { usuario: 'tester' });
  assert.equal(final.id, base.id);
  assert.equal(final.fornecedor, 'Alfa Ltda');
  assert.equal(final.inicio_vigencia, '2026-01-01');
  assert.equal(final.termino_vigencia, '2026-12-31');
  assert.equal(final.valor, 2500);
  assert.equal(final.tipo_vigencia, '2º Aditivo');
  assert.equal(final.ciclos.length, 2);
  assert.equal(final.ciclos[1].valor, 2500);
  assert.equal(final.documentos_sei.length, 3);
  assert.equal('trecho' in final.origens_sei.fornecedor, false);
  assert.equal(classificarVigenciaItem({ inicio: '2024-01-01', termino: '2024-12-31' }, '2026-06-01').situacao, 'anterior');
  assert.equal(classificarVigenciaItem({ inicio: '2026-01-01', termino: '2026-12-31' }, '2026-06-01').situacao, 'vigente');
  assert.equal(classificarVigenciaItem({ inicio: '2027-01-01', termino: '2027-12-31' }, '2026-06-01').situacao, 'nova');
  assert.equal(ordenarCiclos([{ termino: '2027-12-31' }, { termino: '2025-12-31' }])[0].termino, '2025-12-31');
  assert.equal(escolherVigenciaAtual([{ termino: '2025-12-31' }, { termino: '2027-12-31' }], '2026-06-01').termino, '2027-12-31');
});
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

test('RN03/RN04: alert milestones include D-90, D-60, D-30, D-3 and use latest extension', () => {
  const codigos = (x) => [91, 90, 60, 30, 3, 0, -1].map((d) => calcAlerta(venceEm(d, x), HOJE).codigo);
  assert.deepEqual(codigos(), ['OK', 'D-90', 'D-60', 'D-30', 'D-3', 'D-3', 'VENCIDO']);
  const ultimo = { tipo_vigencia: '4º Aditivo' };
  assert.deepEqual(codigos(ultimo), ['OK', 'D-90', 'D-60', 'D-30', 'D-3', 'D-3', 'VENCIDO']);
  assert.equal(calcAlerta(venceEm(60, ultimo), HOJE).semaforo, 'roxo');
  assert.deepEqual([91, 90, 29].map((d) => calcAlerta(venceEm(d), HOJE).semaforo), ['verde', 'amarelo', 'vermelho']);
  assert.equal(calcAlerta(venceEm(-5, { status: 'Encerrado' }), HOJE).codigo, null);

  const estendido = contrato({
    termino_vigencia: '2025-05-10',
    ciclos: [{ ciclo: 1, inicio: '2025-05-11', termino: '2026-07-31', meses: 12, ta: '1º TA' }],
  });
  assert.equal(calcAlerta(estendido, HOJE).codigo, 'D-60');
  assert.equal(calcAlerta(estendido, '2026-08-01').codigo, 'VENCIDO');
});

test('RN03: D-90 changes the status, except in the last cycle', () => {
  const db = { contratos: [venceEm(80), venceEm(80, { tipo_vigencia: '4º Aditivo' }), venceEm(200)] };
  assert.equal(atualizarStatusAutomatico(db, HOJE), true);
  assert.deepEqual(db.contratos.map((c) => c.status), ['Em renovação', 'Vigente', 'Vigente']);
  assert.equal(atualizarStatusAutomatico(db, HOJE), false);
});

test('severity order for contract alerts and new documents', () => {
  const [a, b, c] = [venceEm(20), venceEm(-1), venceEm(70)];
  c.docs_novos = [{ id: '1', nome: 'Termo Aditivo 01 (999999)' }];
  const tipos = listarPendencias({ contratos: [a, b, c] }, HOJE).map((i) => i.tipo);
  assert.deepEqual(tipos, ['VENCIDO', 'D-30', 'D-90', 'NOVO_DOC']);
});

test('audit log, value/CNPJ history and manual edit tracking', () => {
  const c = contrato({ valor: 100, gestor: 'Ana', cnpj: '11.222.333/0001-81' });
  const db = { contratos: [c] };
  salvarContrato(db, { id: c.id, valor: 120, gestor: 'Beto', cnpj: '11.444.777/0001-61' }, { manual: true, usuario: 'u', doc: '99' });
  const n = db.contratos[0];
  assert.deepEqual(n.log_auditoria.map((l) => l.campo), ['gestor', 'valor']);
  assert.equal(n.log_auditoria[0].doc_sei, '99');
  assert.ok(n.campos_editados.includes('gestor'));
  assert.deepEqual([n.historico_valor[0].de, n.historico_valor[0].para, n.historico_cnpj.length], [100, 120, 1]);
  salvarContrato(db, { id: c.id, objeto: 'x' });
  assert.equal(db.contratos[0].log_auditoria.length, 3);
});

test('auto-merge tracks N° SEI per field and preserves manual edits', () => {
  const base = novoContrato({ sei: '0001.000123/2026-11', gestor: 'Maria Manual', campos_editados: ['gestor'] });
  const r = mesclarExtracaoNoContrato(base, {
    numero_contrato: { valor: '20/2026', trecho: 'Contrato 20/2026' },
    gestor: { valor: 'Outro Gestor', trecho: 'Gestor: Outro Gestor' },
    fiscal: { valor: 'Carlos Fiscal', trecho: 'Fiscal: Carlos Fiscal' },
  }, { id: '701', numero_sei: '7012345', nome: 'Portaria de Designação (7012345)', marcarLido: true });
  assert.equal(r.alterou, true);
  assert.equal(r.contrato.numero_contrato, '20/2026');
  assert.equal(r.contrato.gestor, 'Maria Manual');
  assert.equal(r.contrato.fiscal, 'Carlos Fiscal');
  assert.equal(r.contrato.doc_designacao, '7012345');
  assert.equal(r.contrato.origens_sei.numero_contrato.numero_sei, '7012345');
  assert.equal('trecho' in r.contrato.origens_sei.numero_contrato, false);
  assert.equal(r.contrato.documentos_sei.length, 1);
});

test('unique contract number, CNPJ and missing required fields', () => {
  const c = contrato();
  assert.match(validarContrato({ ...c, id: 'z' }, [c]).erros[0], /Já existe/);
  assert.match(validarContrato({ ...c, cnpj: '11.222.333/0001-80' }, []).erros[0], /CNPJ/);
  assert.match(validarContrato(c, []).avisos.join(), /FORNECEDOR/);
});

test('new amendments in the process tree are reported once', () => {
  const c = contrato();
  const docs = [{ id: '1', nome: 'Termo Aditivo 01 (123)', numero_sei: '123' }, { id: '2', nome: 'Minuta de Termo Aditivo (124)', numero_sei: '124' }, { id: '3', nome: 'Ofício (125)', numero_sei: '125' }];
  assert.equal(registrarArvore(c, docs), true);
  assert.deepEqual(c.docs_novos.map((d) => d.id), ['1']);
  tratarDocumento(c, '1');
  assert.equal(registrarArvore(c, docs), false);
});
