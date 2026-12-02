/** 为业务测试模拟 Gecko 密码管理器。偏好只保存指针，与账号授权后的宿主状态一致。 */
import { vi } from 'vitest'

const logins = new Map<string, { username: string; password: string }>()

export function browserAccount(token: string, baseUrl = 'https://jadense.cn') {
  const pointer = 'jadense-login:v1:browser:' + crypto.randomUUID()
  const credential = { mode: 'browser', baseUrl, token, scopes: [] }
  logins.set(pointer, { username: pointer, password: JSON.stringify(credential) })
  const { Services } = globalThis as { Services?: Record<string, unknown> }
  vi.stubGlobal('Services', { ...Services, logins: { findLogins: () => Array.from(logins.values()) } })
  return pointer
}
