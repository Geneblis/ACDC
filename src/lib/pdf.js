// RF04.3 — PDF text extraction in memory with the bundled PDF.js. Nothing is stored or sent.

const MAX_PAGINAS = 80;

export async function textoDoPdf(base64) {
  const pdfjs = await import('../../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');
  const data = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const tarefa = pdfjs.getDocument({ data, isEvalSupported: false, useWasm: false, enableXfa: false });
  try {
    const doc = await tarefa.promise;
    const paginas = [];
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGINAS); i++) {
      const { items } = await (await doc.getPage(i)).getTextContent();
      paginas.push(items.map((x) => x.str + (x.hasEOL ? '\n' : ' ')).join(''));
    }
    return paginas.join('\n').trim();
  } finally {
    await tarefa.destroy();
  }
}
