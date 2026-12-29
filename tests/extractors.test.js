import test from 'node:test';
import assert from 'node:assert/strict';
import { extrairCamposContrato, extrairRecebimento, extrairValidade, parseTooltip } from '../src/lib/extractors.js';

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

test('contract header, period, expense codes and contacts', () => {
  const c = extrairCamposContrato(`PROCESSO ADMINISTRATIVO Nº 45/2026. PREGÃO ELETRÔNICO Nº 12/2026.
    CONTRATANTE: Órgão Exemplo, CNPJ 11.444.777/0001-61. CONTRATADA: Empresa Modelo Ltda, CNPJ 11.222.333/0001-81.
    Vigência de 01/02/2026 a 31/01/2027. Natureza da despesa: 3.3.90.39 - Serviços de terceiros; 4.4.90.52.
    Contato: preposto@modelo.com.br (81) 99999-1234. Local, 5 de janeiro de 2026.
    Documento assinado eletronicamente por Fulano de Tal, Diretor, em 06/01/2026, às 10:00`);
  assert.equal(c.numero_processo.valor, '45/2026');
  assert.equal(c.modalidade.valor, 'PREGÃO ELETRÔNICO 12/2026');
  assert.equal(c.fornecedor.valor, 'Empresa Modelo Ltda');
  assert.equal(c.cnpj.valor, '11.222.333/0001-81');
  assert.deepEqual([c.inicio_vigencia.valor, c.termino_vigencia.valor], ['2026-02-01', '2027-01-31']);
  assert.deepEqual(c.naturezas_despesa.valor.map((n) => n.codigo), ['3.3.90.39', '4.4.90.52']);
  assert.equal(c.data_celebracao.valor, '2026-01-06');
  assert.match(c.contatos.valor, /preposto@modelo\.com\.br; \(81\) 99999-1234/);
});

test('process data screen (label: value)', () => {
  const c = extrairCamposContrato('Especificação: Serviço de limpeza predial\nInteressados: Empresa Modelo Ltda (11.222.333/0001-81)');
  assert.equal(c.objeto.valor, 'Serviço de limpeza predial');
  assert.equal(c.fornecedor.valor, 'Empresa Modelo Ltda');
  assert.equal(c.cnpj.valor, '11.222.333/0001-81');
});

test('history screen: latest receipt and its sender', () => {
  const r = extrairRecebimento(`Data/Hora\tUnidade\tUsuário\tDescrição
29/12/2026 14:35\tCONTRATOS\tana\tProcesso recebido na unidade
29/12/2026 09:10\tCONTRATOS\tbeto\tProcesso remetido pela unidade COMPRAS
01/12/2026 08:00\tCONTRATOS\tana\tProcesso recebido na unidade`);
  assert.deepEqual(r.valor, { data: '2026-12-29', hora: '14:35', dia_semana: 'terça-feira', unidade_remetente: 'COMPRAS' });
  assert.equal(extrairRecebimento('nada'), null);
});

test('certificate expiry date', () => {
  assert.equal(extrairValidade('Certidão emitida em 01/06/2026. Válida até 28/11/2026.').valor, '2026-11-28');
  assert.equal(extrairValidade('Validade: 10/06/2026 a 09/07/2026').valor, '2026-07-09');
  assert.equal(extrairValidade('sem data'), null);
});

test('hostile text does not hang the extractors', () => {
  const t0 = performance.now();
  for (const s of ['a', 'contrato ', 'vigência ', 'objeto: ', 'R$ 1.', '1', 'interessados: a', '01/01/2026 10:00 ', 'assinado eletronicamente por x, ', "infraTooltipMostrar('\\\\"]) {
    const texto = s.repeat(Math.ceil(400_000 / s.length));
    extrairCamposContrato(texto);
    extrairValidade(texto);
    parseTooltip(texto);
  }
  assert.ok(performance.now() - t0 < 8000, `${performance.now() - t0} ms`);
});

test('SEI tooltip', () => {
  assert.deepEqual(parseTooltip("return infraTooltipMostrar('Compra d\\'água','Licitação: Pregão');"), { especificacao: "Compra d'água", tipo: 'Licitação: Pregão' });
  assert.equal(parseTooltip('x'), null);
});
