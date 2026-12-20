/* global verifyDocumentPerformance */
export async function openTranslationSidebar(reader, doc, waitFor) {
  const attach = await waitFor(() => reader._iframeWindow.document.querySelector('[data-jadense-action="attach"]'), 'Reader workspace action')
  attach.click()
  const root = await waitFor(() => doc.querySelector(`.jdx-reader-workspace[data-reader-item="${reader.itemID}"]`), 'Reader workspace')
  root.querySelector('.jdx-reader-header-left button').click()
  const option = await waitFor(() => doc.querySelectorAll('.jdx-select-portal [role="option"]')[1], 'Saved translations')
  option.click()
  await waitFor(() => root.dataset.page === 'translation', 'Translation page selection')
  return root
}

export async function verifyTranslationSidebar({ Zotero, reader, jobs, config, assert, waitFor, screenshot, report }) {
  const main = Zotero.getMainWindow()
  const task = await verifyDocumentPerformance({ Zotero, reader, config, assert, report })
  const before = jobs.list().length
  const root = await openTranslationSidebar(reader, main.document, waitFor)
  await waitFor(() => root.querySelector('.jdx-translation-reader .jdx-reading-block:not([hidden])'), 'Saved translation in Reader')
  assert(jobs.list().length === before && task.status === 'complete', 'Opening translation replayed the task')
  assert(root.scrollWidth <= root.clientWidth + 2, 'Translation overflows sidebar')
  await screenshot('translation-sidebar', main)
  report.checks.push('reader-saved-translation', 'reader-no-duplicate-task')
}
