/* global ChromeUtils, Services */
/** 在隔离验收 profile 建立合成设备授权。此函数随夹具序列化到 Gecko，生产插件不加载。 */
export async function seedBrowserAccountFixture(host, baseUrl, token) {
  const realm = 'jadense-account-v1'
  const origin = 'chrome://jadense-in-zotero'
  const pointer = 'jadense-login:v1:browser:7e51b1d2-2e6a-4d9d-9e99-0d3f34c7a1e6'
  const manager = (host.getMainWindow().Services ?? Services).logins
  const saved = manager.findLogins(origin, null, realm).find(login => login.username === pointer)
  const password = JSON.stringify({ mode: 'browser', baseUrl, token, scopes: [] })
  if (saved?.password !== password) {
    if (saved) manager.removeLogin(saved)
    const { nsLoginInfo } = ChromeUtils.importESModule('resource://gre/modules/LoginInfo.sys.mjs')
    const login = new nsLoginInfo()
    login.init(origin, null, realm, pointer, password, '', '')
    await manager.addLoginAsync(login)
  }
  const tokenKey = 'extensions.jadenseInZotero.token'
  const baseUrlKey = 'extensions.jadenseInZotero.baseUrl'
  const store = host.__jadenseSettingsStore
  if (store?.status === 'ready') await store.setMany([
    { key: tokenKey, value: pointer },
    { key: baseUrlKey, value: baseUrl },
  ])
  else {
    host.Prefs.set(tokenKey, pointer)
    host.Prefs.set(baseUrlKey, baseUrl)
  }
}
