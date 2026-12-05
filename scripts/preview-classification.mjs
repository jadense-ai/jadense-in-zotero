/** 浏览器合成分类 fixture，模拟对话模型，不访问真实提供商。 */
/* global window, document */
export function installClassificationPreview() {
  if (window.location.pathname !== '/classification.xhtml' && !new URLSearchParams(window.location.search).has('classification')) return
  const host = window.Zotero, originalGet = host.Items.get, originalFetch = window.fetch.bind(window)
  const folders = [
    { id: 101, key: 'AEROSOL', libraryID: 1, name: 'Aerosol' },
    { id: 102, key: 'INVERSE', libraryID: 1, name: '反演', parentID: 101 },
    { id: 103, key: 'AERONET', libraryID: 1, name: 'AERONET', parentID: 102 },
    { id: 104, key: 'GPT', libraryID: 1, name: 'GPT' },
    { id: 105, key: 'READING', libraryID: 1, name: '待读 / 待核对' },
  ]
  const titles = ['Accuracy assessment of aerosol optical properties retrieved from Aerosol Robotic Network (AERONET) Sun and sky radiance measurements', 'On the general theory of control systems', 'Detecting hallucinations in large language models using semantic entropy']
  const papers = titles.map((title, i) => {
    let memberships = [105]
    return { id: 201 + i, key: `PAPER${i}`, libraryID: 1, isRegularItem: () => true, isEditable: () => true,
      getField: field => field === 'title' ? title : 'Synthetic abstract', getTags: () => [],
      getCollections: () => [...memberships], setCollections: ids => { memberships = [...ids] }, saveTx: async () => {}, reload: async () => {} }
  })
  host.Items.get = id => papers.find(paper => paper.id === Number(id)) || originalGet(id)
  host.Collections.getByLibrary = () => folders
  const baseUrl = 'https://classification-fixture.invalid/v1'
  host.Prefs.set('extensions.jadenseInZotero.byokConfig', JSON.stringify({
    version: 2, activeProviderId: 'classification', activeModelId: 'classification',
    providers: [{ id: 'classification', name: 'Classification fixture', protocol: 'openai-chat-completions', baseUrl, apiKey: 'synthetic' }],
    models: [{ id: 'classification', providerId: 'classification', model: 'classification-fixture', maxOutputTokens: 2048 }],
  }))
  host.Prefs.set('extensions.jadenseInZotero.aiModelSettings', JSON.stringify({ version: 1, followChatModel: true, models: { chat: { route: 'byok', modelId: 'classification' } } }), true)
  window.JadenseClassification = { zotero: host, itemIDs: papers.map(paper => paper.id), openSettings: () => window.open('/manager.xhtml?section=settings-features', '_blank') }
  let mode = 'success'
  window.fetch = async (url, init) => {
    if (String(url) !== `${baseUrl}/chat/completions`) return originalFetch(url, init)
    if (mode === 'error') return new Response('synthetic error', { status: 401 })
    if (mode === 'slow') await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 10_000)
      init.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')) }, { once: true })
    })
    const body = JSON.parse(init.body)
    const { paper, candidates } = JSON.parse(body.messages[0].content.split('\n')[1])
    const preferred = paper.title.includes('aerosol') ? 'collection_103' : paper.title.includes('hallucinations') ? 'collection_104' : 'none'
    const choice = candidates.some(candidate => candidate.id === preferred) ? preferred : 'none'
    const content = JSON.stringify({ choice, confidence: choice === 'none' ? .96 : choice === 'collection_103' ? .70 : .47 })
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\n`)
  }
  window.addEventListener('DOMContentLoaded', () => {
    const bar = document.getElementById('fixture-counters')?.parentElement || document.body
    for (const value of ['success', 'error', 'slow']) {
      const button = document.createElement('button'); button.textContent = `分类 ${value}`
      button.onclick = () => { mode = value; window.receiveClassificationItems?.(papers.map(paper => paper.id)) }
      bar.append(button)
    }
  }, { once: true })
}
