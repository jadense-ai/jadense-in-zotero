/** Use Zotero's actual search translator sandbox on a synthetic offline record. */
export async function verifyItemManagementTranslator({ Zotero, task, paper, doi, title, assert, report }) {
  const translatorID = '51300466-43d7-4e65-a802-05a8f05c8e98'
  const metadata = {
    translatorID,
    translatorType: 8,
    label: 'Jadense synthetic DOI lookup',
    creator: 'Jadense',
    target: '',
    minVersion: '8.0',
    maxVersion: '',
    priority: 100,
    inRepository: false,
    browserSupport: 'g',
    lastUpdated: '2020-01-01 00:00:00',
  }
  const code = `
    function detectSearch(item) { return item.DOI === ${JSON.stringify(doi)}; }
    function doSearch(item) {
      if (!detectSearch(item)) return;
      const result = new Zotero.Item('journalArticle');
      result.title = ${JSON.stringify(title)};
      result.DOI = item.DOI;
      result.date = '2024';
      result.creators.push({ creatorType: 'author', firstName: 'Ada', lastName: 'Fixture' });
      result.attachments.push({ title: 'Synthetic attachment', url: 'https://example.invalid/synthetic.pdf', mimeType: 'application/pdf' });
      result.complete();
    }
  `
  await Zotero.Translators.save(metadata, code)
  await Zotero.Translators.reinit()
  const translator = await Zotero.Translators.get(translatorID)
  assert(translator?.translatorID === translatorID, 'Synthetic DOI translator is unavailable')

  const countItems = () => Zotero.DB.valueQueryAsync('SELECT COUNT(*) FROM items WHERE libraryID = ?', [paper.libraryID])
  const before = await countItems()
  const prototype = Zotero.Translate.Search.prototype
  const originalDetect = prototype.getTranslators
  const originalTranslate = prototype.translate
  const ownTranslate = Object.hasOwn(prototype, 'translate')
  let calls = 0
  prototype.getTranslators = async () => [translator]
  prototype.translate = function (options) {
    calls++
    assert(options.libraryID === false && options.saveAttachments === false, 'Zotero DOI search used import options')
    return originalTranslate.call(this, options)
  }
  try {
    await task.lookup({ useTranslator: true })
    const item = task.getState().plan.items.find(row => row.snapshot.itemKey === paper.key)
    assert(calls === 1 && item?.lookup?.statuses.some(status => status.provider === 'zotero' && status.status === 'found'),
      'Zotero did not complete the synthetic DOI translation')
    assert(item.candidates.some(match => match.candidate.doi === doi && match.candidate.origins.some(origin => origin.provider === 'zotero')),
      'Synthetic translator metadata did not reach the candidate preview')
    assert(Number(await countItems()) === Number(before), 'DOI translation created an item or attachment')
    report.checks.push('native-translator-without-import')
  } finally {
    prototype.getTranslators = originalDetect
    if (ownTranslate) prototype.translate = originalTranslate
    else delete prototype.translate
  }
}
