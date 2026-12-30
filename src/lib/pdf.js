// PDF text extraction in memory with the bundled PDF.js. Nothing is stored or sent.

const MAX_PAGINAS = 200;

export async function textoDoPdfPaginas(base64) {
  const pdfjs = await import('../../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');
  const data = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const tarefa = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useWasm: false,
    enableXfa: false,
    verbosity: pdfjs.VerbosityLevel?.ERRORS ?? 0,
  });
  try {
    const doc = await tarefa.promise;
    const totalPaginas = doc.numPages;
    const limite = Math.min(totalPaginas, MAX_PAGINAS);
    const paginas = [];
    for (let i = 1; i <= limite; i++) {
      const { items } = await (await doc.getPage(i)).getTextContent();
      const texto = items.map((x) => x.str + (x.hasEOL ? '\n' : ' ')).join('').trim();
      paginas.push({ pagina: i, texto });
    }
    return { paginas, totalPaginas, truncado: totalPaginas > limite };
  } finally {
    await tarefa.destroy();
  }
}

export async function textoDoPdf(base64) {
  const { paginas } = await textoDoPdfPaginas(base64);
  return paginas.map((p) => p.texto).join('\n').trim();
}
