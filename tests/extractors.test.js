import test from 'node:test';
import assert from 'node:assert/strict';
import { extrairCamposContrato } from '../src/lib/extractors.js';

test('extracts contract fields and includes source excerpts for manual review', () => {
  const texto = [
    'Contrato nº 020/2026',
    'CNPJ 11.222.333/0001-81',
    'Data da assinatura: 29/12/2026',
    'Valor global: R$ 1.234,56',
    'Cláusula Primeira - Do Objeto: prestação de serviços de apoio técnico para a administração pública.',
    'Cláusula Segunda - Da Vigência: O prazo de vigência será de 12 (doze) meses.',
  ].join(' ');

  const campos = extrairCamposContrato(texto);

  assert.equal(campos.numero_contrato.valor, '020/2026');
  assert.equal(campos.cnpj.valor, '11.222.333/0001-81');
  assert.equal(campos.data_celebracao.valor, '2026-12-29');
  assert.equal(campos.valor.valor, 1234.56);
  assert.equal(campos.vigencia_meses.valor, 12);
  assert.match(campos.objeto.valor, /prestação de serviços de apoio técnico/);
  for (const campo of Object.values(campos)) assert.ok(campo.trecho.length > 0);
});

test('returns only fields found in the document text', () => {
  assert.deepEqual(extrairCamposContrato('Documento sem dados contratuais.'), {});
});
