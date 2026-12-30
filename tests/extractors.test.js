import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extrairCamposContrato, extrairRecebimento, extrairValidade, extrairNumeroSeiDoc,
  extrairVigenciasEAditivos, extrairCandidatosDocumento, classificarDocumento,
  mascararDadosSensiveis, parseTooltip,
} from '../src/lib/extractors.js';

test('extracts multiple renewals/amendments and classifies documents', () => {
  assert.equal(classificarDocumento('1º Termo Aditivo (700111)'), 'Termo Aditivo');
  assert.equal(classificarDocumento('Minuta de Aditivo (700112)'), 'Ignorar');
  assert.equal(classificarDocumento('DDO 12/2026 (700113)'), 'DDO');
  const txt = [
    '1º Termo Aditivo: prorrogação por mais 12 (doze) meses, a contar de 01/01/2025 até 31/12/2025.',
    '2º Termo Aditivo: vigência com início em 01/01/2026 e término em 31/12/2026, valor R$ 5.000,00.',
  ].join(' ');
  const lista = extrairVigenciasEAditivos(txt, { numero_sei: '7012345', nome_doc: 'Histórico Aditivos (7012345)', pagina: 3 });
  assert.ok(lista.length >= 2);
  assert.ok(lista.some((x) => x.inicio === '2025-01-01' && x.termino === '2025-12-31'));
  assert.ok(lista.some((x) => x.inicio === '2026-01-01' && x.termino === '2026-12-31' && x.pagina === 3));
  const cand = extrairCandidatosDocumento(txt, { numero_sei: '7012345', nome_doc: 'Histórico', pagina: 3 });
  assert.ok(cand.prorrogacoes.length >= 2);
});

test('extracts SEI document number, gestor, fiscal and publication date without leaking CPF or next line', () => {
  assert.equal(extrairNumeroSeiDoc('Contrato Administrativo 020/2026 (7012345)'), '7012345');
  assert.equal(extrairNumeroSeiDoc('Termo Aditivo 7098765'), '7098765');
  const c = extrairCamposContrato('Gestor: João Silva, CPF 529.982.247-25\nFiscal Técnico: Maria Souza\nPublicado no DOE em 15/03/2026.');
  assert.equal(c.gestor.valor, 'João Silva');
  assert.equal(c.fiscal.valor, 'Maria Souza');
  assert.equal(c.data_publicacao.valor, '2026-03-15');
  assert.doesNotMatch(c.gestor.trecho, /529\.982\.247-25/);
  assert.equal(extrairCamposContrato('Publicado no DOU em 10/04/2026.').data_publicacao.valor, '2026-04-10');
  assert.equal(extrairCamposContrato('Publicado no DOE-SP em 11/04/2026.').data_publicacao.valor, '2026-04-11');
  assert.equal(extrairCamposContrato('Publicado no Diário Oficial em 12/04/2026.').data_publicacao.valor, '2026-04-12');
  assert.equal(extrairCamposContrato('Contratada: Pessoa Exemplo CPF 529.982.247-25').fornecedor.valor, 'Pessoa Exemplo');
});

test('mascararDadosSensiveis masks valid CPFs only and preserves SEI/CNPJ numbers', () => {
  assert.equal(mascararDadosSensiveis('CPF 529.982.247-25'), 'CPF [CPF OMITIDO]');
  assert.equal(mascararDadosSensiveis('CPF: 52998224725'), 'CPF: [CPF OMITIDO]');
  assert.equal(mascararDadosSensiveis('SEI 52998224725'), 'SEI 52998224725');
  assert.equal(mascararDadosSensiveis('CNPJ 11.222.333/0001-81'), 'CNPJ 11.222.333/0001-81');
});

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
    Vigência de 01/02/2026 a 31/01/2027.
    Local, 5 de janeiro de 2026.
    Documento assinado eletronicamente por Fulano de Tal, Diretor, em 06/01/2026, às 10:00`);
  assert.equal(c.numero_processo.valor, '45/2026');
  assert.equal(c.modalidade.valor, 'PREGÃO ELETRÔNICO 12/2026');
  assert.equal(c.fornecedor.valor, 'Empresa Modelo Ltda');
  assert.equal(c.cnpj.valor, '11.222.333/0001-81');
  assert.deepEqual([c.inicio_vigencia.valor, c.termino_vigencia.valor], ['2026-02-01', '2027-01-31']);
  assert.equal(c.data_celebracao.valor, '2026-01-06');
});

test('extrairVigenciasEAditivos inherits TA value/signature and computes missing termino/meses', () => {
  const txt = '2º Termo Aditivo. Valor global R$ 12.345,67. Assinado em 10/01/2026. Vigência de 01/02/2026 a 31/01/2027.';
  const lista = extrairVigenciasEAditivos(txt, { numero_sei: '7012346', nome_doc: '2º Termo Aditivo (7012346)' });
  assert.equal(lista[0].valor, 12345.67);
  assert.equal(lista[0].data_assinatura, '2026-01-10');
  assert.equal(lista[0].meses, 12);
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
