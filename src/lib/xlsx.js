// Minimal .xlsx writer: plain sheets with text and numbers, stored (uncompressed) zip. No dependency needed.

const enc = new TextEncoder();
const CAB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const TABELA = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (const b of bytes) c = TABELA[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function zip(arquivos) {
  const partes = [];
  const central = [];
  let pos = 0;
  const cabecalho = (assinatura, campos) => {
    const v = new DataView(new ArrayBuffer(4 + campos.reduce((s, [t]) => s + t, 0)));
    v.setUint32(0, assinatura, true);
    let o = 4;
    for (const [t, n] of campos) { if (t === 2) v.setUint16(o, n, true); else v.setUint32(o, n, true); o += t; }
    return new Uint8Array(v.buffer);
  };
  for (const [nome, texto] of arquivos) {
    const n = enc.encode(nome);
    const d = enc.encode(texto);
    // version, flags (UTF-8), method 0, time, date (1980-01-01), crc, sizes, name length, extra length
    const comum = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc32(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    const local = cabecalho(0x04034b50, comum);
    central.push(cabecalho(0x02014b50, [[2, 20], ...comum, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]]), n);
    partes.push(local, n, d);
    pos += local.length + n.length + d.length;
  }
  const tam = central.reduce((s, x) => s + x.length, 0);
  const fim = cabecalho(0x06054b50, [[2, 0], [2, 0], [2, arquivos.length], [2, arquivos.length], [4, tam], [4, pos], [2, 0]]);
  return new Blob([...partes, ...central, fim], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const xml = (s) => String(s)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function coluna(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const celula = (v, l, c) => {
  if (v == null || v === '') return '';
  const ref = `${coluna(c)}${l + 1}`;
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
  // 32767 is Excel's cell limit.
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(String(v).slice(0, 32767))}</t></is></c>`;
};

// planilhas: [{ nome, linhas: [[...]] }]
export function gerarXlsx(planilhas) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    ['[Content_Types].xml', `${CAB}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${tipo}.sheet.main+xml"/>${planilhas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${tipo}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${CAB}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${CAB}<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${planilhas.map((p, i) => `<sheet name="${xml(p.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${CAB}<Relationships xmlns="${pkg}/relationships">${planilhas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...planilhas.map((p, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${CAB}<worksheet xmlns="${ns}"><sheetData>${p.linhas.map((l, n) => `<row r="${n + 1}">${l.map((v, c) => celula(v, n, c)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ]);
}
