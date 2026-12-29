import test from 'node:test';
import assert from 'node:assert/strict';
import { aplicarAjustes, sanearAjustes } from '../src/lib/config.js';
import { sanearBanco, mesclarBanco, garantirLogImutavel, dbVazio } from '../src/lib/banco.js';
import { novoContrato } from '../src/lib/contratos.js';
import { csvEscape, linhasInventario, montarEmail, mailtoUrl } from '../src/lib/exportar.js';
import { crc32, gerarXlsx } from '../src/lib/xlsx.js';
import { ehNovo, registrarLista, vistosVazio, descrever, juntarListas } from '../src/lib/novos.js';

const log = (campo) => ({ em: '2026-01-01', usuario: 'u', campo, anterior: '1', novo: '2', doc_sei: '' });

test('version 1 data is migrated without losing fields', () => {
  const db = sanearBanco({
    versao: 1,
    contratos: [{ id: 'a', numero_processo_xyz: 'P-9', valor: 10, naturezas_despesa: '3.3.90.39 - Serviços', contatos: 'a@b.com', objeto_aditado: 'TA 1', log_auditoria: [log('valor')] }],
    filaA: [{ id: 'f', etapas: { publicacao_abc: { concluida: true } }, pad: { envio_abc: { concluido: true } } }],
    filaB: [{ id: 'g', contrato_id: 'a', pad: { aval_abc: { concluido: true } }, checklist: [{ id: 'cndt', status: 'Válido' }] }],
  });
  const c = db.contratos[0];
  assert.equal(c.numero_processo, 'P-9');
  assert.deepEqual(c.naturezas_despesa, [{ codigo: '3.3.90.39', descricao: 'Serviços' }]);
  assert.equal(c.contatos.outros, 'a@b.com');
  assert.equal(c.objeto_aditado[0].resumo, 'TA 1');
  assert.equal(c.log_auditoria.length, 1);
  assert.ok(db.filaA[0].etapas.publicacao.concluida && db.filaA[0].pad.envio_selecao.concluido && db.filaB[0].pad.aval_juridico.concluido);
  assert.deepEqual(sanearBanco(structuredClone(db)), db);
});

test('hostile or broken backups do not break the database', () => {
  assert.throws(() => sanearBanco([]), /inválido/);
  assert.throws(() => sanearBanco({ versao: 99, contratos: [] }), /mais nova/);
  const db = sanearBanco(JSON.parse('{"contratos":[{"id":{},"valor":"abc","status":"x","termino_vigencia":"2026-99-99","log_auditoria":"x","contatos":[],"__proto__":{"p":1}},null,5],"filaA":[{"etapas":[],"pad":{"x":1},"atestado":null}],"filaB":"x"}'));
  assert.equal(db.contratos.length, 1);
  const c = db.contratos[0];
  assert.deepEqual([c.valor, c.status, c.termino_vigencia, c.log_auditoria], ['', 'Vigente', '', []]);
  assert.equal({}.p, undefined);
  assert.equal(db.filaA[0].atestado.status, 'Pendente');
});

test('RF08: the log survives edits and imports', () => {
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

test('RF09.1: 24 columns, no formula injection, decimal comma', () => {
  const linhas = linhasInventario([novoContrato({ numero_contrato: '1/2026', valor: 1234.5, data_celebracao: '2026-01-10' })]);
  assert.deepEqual(linhas.map((l) => l.length), [24, 24]);
  assert.equal(csvEscape('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvEscape(1234.5), '1234,5');
});

test('xlsx is a well-formed zip', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const bytes = new Uint8Array(await gerarXlsx([{ nome: 'A & B', linhas: [['ção', 1.5], ['<x>', '=1+1']] }]).arrayBuffer());
  assert.equal(new DataView(bytes.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(bytes.buffer).getUint32(bytes.length - 22, true), 0x06054b50);
});

test('RF09.3: recipients and encoded subject', () => {
  const c = novoContrato({ numero_contrato: '1/2026', contatos: { gestor: { email: 'g@x.gov.br' }, outros: 'preposto@y.com?bcc=z' } });
  const m = montarEmail({ tipo: 'D-30', dias: 20 }, c);
  assert.deepEqual(m.para, ['g@x.gov.br', 'preposto@y.com']);
  assert.match(m.corpo, /vence em 20 dia/);
  assert.match(mailtoUrl(m), /^mailto:g%40x\.gov\.br,preposto%40y\.com\?subject=Alerta%20D-30/);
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
  aplicarAjustes({ setores: [{ sigla: 'Jurídico' }] });
  const d = descrever({ id: '9', tipo: 'Licitação: Pregão', especificacao: 'Serviço para o Jurídico' });
  assert.deepEqual([d.relacionado, d.setor], [true, 'Jurídico']);
  assert.deepEqual(juntarListas([{ id: 'a', em: 0 }, { id: 'b', em: t0 }], [p('c')], t0).map((x) => x.id), ['b', 'c']);
});
