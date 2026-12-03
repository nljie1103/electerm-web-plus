// The two native navigation surfaces share one setting tab, not two panels.
export const securityTab = 'plusLoginSecurity'
export const accountsTab = 'plusUserManagement'

export function securityAvailable () {
  return !!(window.et?.plusSecuritySettings && window.store?.logined)
}

export function accountsAvailable () {
  return securityAvailable()
}

export function accountsLabel () {
  return /^zh/i.test(String(window.store?.config?.language || navigator.language))
    ? '用户管理'
    : 'User management'
}

export function securityLabel () {
  return /^zh/i.test(String(window.store?.config?.language || navigator.language))
    ? '登录安全'
    : 'Login security'
}

export function withSecuritySidebarIcon (ids, available = securityAvailable(), accounts = available) {
  const result = ids.filter(id => id !== securityTab && id !== accountsTab)
  const additions = [...(available ? [securityTab] : []), ...(accounts ? [accountsTab] : [])]
  const index = result.indexOf('setting')
  result.splice(index < 0 ? result.length : index + 1, 0, ...additions)
  return result
}

function selectPlusTab (store, tab, available, label, { toggle = false, modal } = {}) {
  if (!available()) return
  if (toggle && store.settingTab === tab && store.showModal === modal) {
    store.hideSettingModal()
    return
  }
  store.storeAssign({ settingTab: tab })
  store.setSettingItem({ id: tab, title: label() })
  store.openSettingModal()
  store.settingMobileView = 'content'
}

export function selectSecurityTab (store, options) {
  selectPlusTab(store, securityTab, securityAvailable, securityLabel, options)
}

export function selectAccountsTab (store, options) {
  selectPlusTab(store, accountsTab, accountsAvailable, accountsLabel, options)
}
