globalThis.__jadenseLoadOutlinePDF = native => native
  ? import('resource://zotero/reader/pdf/build/pdf.mjs')
  : import('./pdfjs/pdf.mjs')
