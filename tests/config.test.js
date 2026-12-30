import test from 'node:test';
import assert from 'node:assert/strict';
import { CFG, aplicarAjustes, lerSetor, lerNatureza, sanearAjustes, SETORES_PADRAO_AGE, NATUREZAS_PADRAO_AGE } from '../src/lib/config.js';
import { reconhecerSetor, textoDoSetor } from '../src/lib/setores.js';
import { avaliarRenovacao } from '../src/lib/rulesEngine.js';
import { tiposVigencia } from '../src/lib/constants.js';

test('works with no settings and starts without sectors', () => {
  aplicarAjustes(undefined);
  assert.deepEqual([CFG.setores, CFG.vigencia.limite_meses, tiposVigencia().length], [[], 60, 5]);
  assert.equal(reconhecerSetor('qualquer texto'), null);
});

test('sectors typed by the user are recognized by acronym, name or term', () => {
  aplicarAjustes({ setores: [lerSetor({ sigla: ' XPTO ', nome: 'Gerência de Testes', termos: 'setor xis, Ensaios;' })] });
  assert.deepEqual(CFG.setores[0].termos, ['setor xis', 'Ensaios']);
  for (const t of ['Compra para XPTO/2026', 'gerencia de testes', 'Serviço do Setor Xis - lote 1']) assert.equal(reconhecerSetor(t)?.sigla, 'XPTO');
  assert.equal(reconhecerSetor('XPTOS'), null);
  assert.match(textoDoSetor('xpto'), /Ensaios/);
  aplicarAjustes();
});

test('limits can follow another law; old contracts keep their cycle', () => {
  const c = { data_celebracao: '2020-01-01', termino_vigencia: '2025-12-31', tipo_vigencia: '5º Aditivo' };
  assert.equal(avaliarRenovacao(c).ok, false);
  aplicarAjustes({ vigencia: { limite_meses: 120, ciclo_meses: 12, max_aditivos: 9 } });
  assert.equal(avaliarRenovacao(c).ok, true);
  aplicarAjustes({ vigencia: { limite_meses: 120, ciclo_meses: 12, max_aditivos: 3 } });
  assert.equal(avaliarRenovacao(c).regra, 'RN04');
  aplicarAjustes();
});

test('invalid settings are refused or dropped', () => {
  assert.throws(() => lerSetor({ sigla: ' - ' }), /sigla/);
  assert.throws(() => lerSetor({ sigla: 'A', email: 'a@b.com?bcc=x@y.com' }), /e-mail/);
  const a = sanearAjustes({ setores: [{ sigla: 'A' }, { sigla: 'a', nome: 'n' }, null, { sigla: 5 }], vigencia: { limite_meses: 'x', max_aditivos: -1 } });
  assert.deepEqual(a.setores.map((s) => s.nome), ['n']);
  assert.deepEqual(a.vigencia, { limite_meses: 60, ciclo_meses: 12, max_aditivos: 4 });
});

test('expense nature catalog (1:N) and AGE/PE presets sanitize properly', () => {
  assert.throws(() => lerNatureza({ codigo: '   ' }), /código/);
  assert.deepEqual(lerNatureza({ codigo: ' 3.3.90.39 ', descricao: ' Serviços ' }), { codigo: '3.3.90.39', descricao: 'Serviços' });
  const a = sanearAjustes({
    setores: SETORES_PADRAO_AGE,
    naturezas: [...NATUREZAS_PADRAO_AGE, { codigo: '3.3.90.39', descricao: 'Duplicada' }, { codigo: '' }],
  });
  assert.ok(a.setores.some((s) => s.sigla === 'GERAD'));
  assert.equal(a.naturezas.length, NATUREZAS_PADRAO_AGE.length);
  assert.equal(a.naturezas.find((n) => n.codigo === '3.3.90.39').descricao, 'Duplicada');
});
