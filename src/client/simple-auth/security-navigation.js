// The two native navigation surfaces share one setting tab, not two panels.
export const securityTab = 'plusLoginSecurity'

export function securityAvailable () {
  return !!(window.et?.plusSecuritySettings && window.store?.logined)
}

export function securityLabel () {
  return /^zh/i.test(String(window.store?.config?.language || navigator.language))
    ? '登录安全'
    : 'Login security'
}

export function withSecuritySidebarIcon (ids, available = securityAvailable()) {
  const result = ids.filter(id => id !== securityTab)
  if (!available) return result
  const index = result.indexOf('setting')
  result.splice(index < 0 ? result.length : index + 1, 0, securityTab)
  return result
}

export function selectSecurityTab (store, { toggle = false, modal } = {}) {
  if (!securityAvailable()) return
  if (toggle && store.settingTab === securityTab && store.showModal === modal) {
    store.hideSettingModal()
    return
  }
  store.storeAssign({ settingTab: securityTab })
  store.setSettingItem({ id: securityTab, title: securityLabel() })
  store.openSettingModal()
  store.settingMobileView = 'content'
}
