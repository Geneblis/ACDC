import test from 'node:test';
import assert from 'node:assert/strict';
import { aplicarAjustes, sanearAjustes } from '../src/lib/config.js';
import { sanearBanco, mesclarBanco, garantirLogImutavel, dbVazio } from '../src/lib/banco.js';
import { novoContrato } from '../src/lib/contratos.js';
import { csvEscape, linhasInventario, montarEmail, mailtoUrl } from '../src/lib/exportar.js';
import { crc32, gerarXlsx } from '../src/lib/xlsx.js';
import { ehNovo, registrarLista, vistosVazio, descrever, juntarListas } from '../src/lib/novos.js';

const log = (campo) => ({ em: '2026-01-01', usuario: 'u', campo, anterior: '1', novo: '2', doc_sei: '' });

test('version 1/2 backups migrate cleanly and drop deprecated queues', () => {
  const db = sanearBanco({
    versao: 1,
    contratos: [{
      id: 'a', numero_processo_xyz: 'P-9', valor: 10,
      objeto_aditado: 'TA 1', log_auditoria: [log('valor')],
      documentos_sei: [{ id: '1', numero_sei: '7012345', nome: 'Contrato (7012345)', campos: ['valor'] }],
      ciclos: [{ ciclo: 1, inicio: '2026-01-01', termino: '2026-12-31', meses: 12, ta: '1º TA', doc: '7012345', valor: 1500, tipo: 'Termo Aditivo' }],
      origens_sei: { valor: { numero_sei: '7012345', nome: 'Contrato', trecho: 'R$ 10' } },
      campos_editados: ['valor'],
    }],
    filaA: [{ id: 'f' }],
    filaB: [{ id: 'g' }],
  });
  const c = db.contratos[0];
  assert.equal(c.numero_processo, 'P-9');
  assert.equal(c.objeto_aditado[0].resumo, 'TA 1');
  assert.equal(c.log_auditoria.length, 1);
  assert.equal(c.documentos_sei[0].numero_sei, '7012345');
  assert.equal(c.ciclos[0].doc, '7012345');
  assert.equal(c.ciclos[0].valor, 1500);
  assert.equal(c.ciclos[0].tipo, 'Termo Aditivo');
  assert.equal(c.origens_sei.valor.numero_sei, '7012345');
  assert.equal('trecho' in c.origens_sei.valor, false);
  assert.deepEqual(c.campos_editados, ['valor']);
  assert.equal('filaA' in db, false);
  assert.equal('filaB' in db, false);
  assert.deepEqual(sanearBanco(structuredClone(db)), db);
});

test('hostile or broken backups do not break the database', () => {
  assert.throws(() => sanearBanco([]), /inválido/);
  assert.throws(() => sanearBanco({ versao: 99, contratos: [] }), /mais nova/);
  const db = sanearBanco(JSON.parse('{"contratos":[{"id":{},"valor":true,"data_celebracao":"2026-01-01","vigencia_meses":999999999,"status":"x","termino_vigencia":"2026-99-99","log_auditoria":"x","contatos":[],"origens_sei":{"__proto__":{"p":1},"constructor":{"p":1},"prototype":{"p":1}},"__proto__":{"p":1}},null,5]}'));
  assert.equal(db.contratos.length, 1);
  const c = db.contratos[0];
  assert.deepEqual([c.valor, c.vigencia_meses, c.status, c.termino_vigencia, c.log_auditoria], ['', '', 'Vigente', '', []]);
  assert.deepEqual(Object.keys(c.origens_sei), []);
  assert.equal({}.p, undefined);
});

test('audit log and sectors survive edits and imports', () => {
  const atual = { ...dbVazio(), contratos: [novoContrato({ id: 'a', valor: 2, log_auditoria: [log('valor')] }), novoContrato({ id: 'b' })] };
  const antigo = { ...dbVazio(), contratos: [novoContrato({ id: 'a', valor: 1 }), novoContrato({ id: 'c' })] };
  atual.config = sanearAjustes({ setores: [{ sigla: 'A' }] });
  antigo.config = sanearAjustes({ setores: [{ sigla: 'B' }] });
  const r = mesclarBanco(atual, antigo);
  assert.deepEqual(r.config.setores.map((s) => s.sigla), ['A', 'B']);
  assert.deepEqual(r.contratos.map((c) => c.id), ['a', 'b', 'c']);
  assert.equal(r.contratos[0].valor, 1);
  assert.doesNotThrow(() => garantirLogImutavel(atual, r));
  assert.throws(() => garantirLogImutavel(atual, antigo), /trilha de auditoria/);
  assert.throws(() => garantirLogImutavel(atual, dbVazio()), /trilha de auditoria/);
});

test('22 columns, no formula injection, decimal comma', () => {
  const linhas = linhasInventario([novoContrato({ numero_contrato: '1/2026', valor: 1234.5, data_celebracao: '2026-01-10' })]);
  assert.deepEqual(linhas.map((l) => l.length), [22, 22]);
  assert.equal(csvEscape('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvEscape(' =1+1'), "' =1+1");
  assert.equal(csvEscape(1234.5), '1234,5');
});

test('xlsx is a well-formed zip', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const bytes = new Uint8Array(await gerarXlsx([{ nome: 'A & B', linhas: [['ção', 1.5], ['<x>', '=1+1']] }]).arrayBuffer());
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(bytes.buffer).getUint32(bytes.length - 22, true), 0x06054b50);
});

test('recipients and encoded subject', () => {
  aplicarAjustes({ setores: [{ sigla: 'CONTRATOS', email: 'c@x.gov.br', termos: [], avisos: true }] });
  const c = novoContrato({ numero_contrato: '1/2026', setor_responsavel: 'CONTRATOS' });
  const m = montarEmail({ tipo: 'D-30', dias: 20 }, c);
  assert.deepEqual(m.para, ['c@x.gov.br']);
  assert.match(m.corpo, /vence em 20 dia/);
  assert.match(mailtoUrl(m), /^mailto:c%40x\.gov\.br\?subject=Alerta%20D-30/);
  aplicarAjustes();
});

test('new processes: baseline, red ones and dismissal', () => {
  const t0 = 1_000_000_000_000;
  const DIA = 86_400_000;
  const p = (id, vermelho = false) => ({ id, vermelho });
  let v = registrarLista([p('1'), p('2', true)], vistosVazio(t0), t0);
  assert.deepEqual([ehNovo(p('1'), v), ehNovo(p('2', true), v)], [false, true]);
  v = registrarLista([p('3')], v, t0 + 2 * DIA);
  assert.equal(ehNovo(p('3'), v), true);
  v.ids['2'] = { em: t0, analisado: true };
  assert.equal(ehNovo(p('2', true), v), false);
  v = registrarLista([p('2')], v, t0 + 2 * DIA);
  assert.equal(ehNovo(p('2', true), v), true);
  v = registrarLista([p('1')], v, t0 + 190 * DIA);
  assert.equal(v.ids['1'].em, t0 + 190 * DIA);
  assert.equal(v.ids['3'], undefined);
  aplicarAjustes({ setores: [{ sigla: 'Jurídico' }] });
  const d = descrever({ id: '9', tipo: 'Licitação: Pregão', especificacao: 'Serviço para o Jurídico' });
  assert.deepEqual([d.relacionado, d.setor], [true, 'Jurídico']);
  assert.deepEqual(juntarListas([{ id: 'a', em: 0 }, { id: 'b', em: t0 }], [p('c')], t0).map((x) => x.id), ['b', 'c']);
});
