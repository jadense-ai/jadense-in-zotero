/* global ChromeUtils, Services */
/** 在隔离验收 profile 建立合成设备授权。此函数随夹具序列化到 Gecko，生产插件不加载。 */
export async function seedBrowserAccountFixture(host, baseUrl, token) {
  const realm = 'jadense-account-v1'
  const origin = 'chrome://jadense-in-zotero'
  const pointer = 'jadense-login:v1:browser:isolated-smoke-device'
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
  host.Prefs.set('extensions.jadenseInZotero.token', pointer)
}
