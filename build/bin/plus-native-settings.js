// Apply the small Plus navigation adapter to the fresh upstream UI copy.
// Exact anchors deliberately fail on upstream drift rather than silently
// losing the setting tab or replacing unrelated upstream code.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function integrateNativeSettings (root) {
  const changes = [
    ["components/bookmark-form/form-renderer.jsx", [
      ["    if (res.enableSsh === false && res.enableSftp === false) {", "    if (window.et.memberNativePreview) {\n      if (!props.formData?.plusCanEdit || !props.formData?.plusResourceId) {\n        return message.warning('Bookmark editing denied')\n      }\n      if (!['save', 'submit'].includes(evt)) return message.warning('Use the authorized bookmark to connect')\n      try {\n        const result = await window.et.saveMemberBookmark(props.formData, res)\n        if (result.needsReauthorization) window.alert('Saved. Ask the administrator to reauthorize this bookmark.')\n        window.location.reload()\n      } catch (err) {\n        message.error(err.message)\n      }\n      return\n    }\n    if (res.enableSsh === false && res.enableSftp === false) {"],
      ["  const tabs = typeof config.tabs === 'function' ? (config.tabs() || []) : (config.tabs || [])", "  const member = window.et.memberNativePreview\n  const canEdit = props.formData?.plusCanEdit === true && !!props.formData?.plusResourceId\n  const allTabs = typeof config.tabs === 'function' ? (config.tabs() || []) : (config.tabs || [])\n  const tabs = member ? allTabs.filter(tab => tab.key === 'auth').map(tab => ({ ...tab, fields: tab.fields.filter(f => ['title', 'host', 'username', 'authType', '__auth__', 'port'].includes(f.name)) })) : allTabs\n  if (member && !canEdit) {\n    return <p role='status' className='pd1x'>{window.store.config.language === 'zh_cn' ? '没有此书签的编辑权限，或该操作尚未开放。' : 'Bookmark editing is not permitted or not yet available.'}</p>\n  }"],
      ["      <SubmitButtons\n", "      {member && <p className='pd1x'>{window.store.config.language === 'zh_cn' ? '仅支持基本 SSH 连接设置，留空凭据可在连接地址和认证方式不变时保留原凭据。' : 'Basic SSH settings only. Leave credentials blank to preserve them when the endpoint and authentication type are unchanged.'}</p>}\n      {member ? <button type='submit' className='ant-btn ant-btn-primary'>{window.translate('save')}</button> : <SubmitButtons\n"],
      ["        onTestConnection={testConnection}\n      />", "        onTestConnection={testConnection}\n      />}"]
    ]],
    ["components/tree-list/tree-item-op.jsx", [
      ["  const buttons = []", "  const buttons = []\n  if (window.et.memberNativePreview) {\n    if (isGroup) return staticList ? <FolderOpenOutlined onClick={handleOpenAll} /> : null\n    return item.plusCanEdit ? <EditOutlined title={e('edit')} className='edit-icon' onClick={handleEditItem} /> : null\n  }"]
    ]],
    ["components/tree-list/tree-list.jsx", [
      ["  editItem = (e, item, isGroup) => {\n    e.stopPropagation()", "  editItem = (e, item, isGroup) => {\n    e.stopPropagation()\n    if (window.et.memberNativePreview && (isGroup || !item.plusCanEdit)) return"],
      ["              : this.renderNewButtons()", "              : window.et.memberNativePreview ? null : this.renderNewButtons()"]
    ]],
    ["components/tree-list/tree-list-item.jsx", [
      ["    draggable: true,", "    draggable: !window.et.memberNativePreview,"]
    ]],
    ["components/bookmark-form/index.jsx", [
      ["            {this.renderAIButton(isNew)}\n            {this.renderCopy()}", "            {!window.et.memberNativePreview && this.renderAIButton(isNew)}\n            {!window.et.memberNativePreview && this.renderCopy()}"],
      ["          {this.renderTypes(bookmarkType, isNew, keys)}", "          {!window.et.memberNativePreview && this.renderTypes(bookmarkType, isNew, keys)}"]
    ]],
    ['components/sidebar/left-sidebar-icons.jsx', [
      ['  SettingOutlined,', '  SettingOutlined,\n  SafetyOutlined,\n  TeamOutlined,'],
      ["import { defaultLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'", "import { defaultLeftSideBarIcons } from '../../common/left-sidebar-icon-defs'\nimport { modals } from '../../common/constants'\nimport { securityTab, securityLabel, selectSecurityTab, withSecuritySidebarIcon, accountsTab, accountsLabel, selectAccountsTab } from '../../../simple-auth/security-navigation.js'"],
      ['    settingSync: (', "    [securityTab]: (\n      <SideIcon key={securityTab} title={securityLabel()} active={props.securityActive}>\n        <SafetyOutlined role='button' tabIndex={0} aria-label={securityLabel()} className='iblock font20 control-icon plus-login-security-icon'\n          onClick={() => selectSecurityTab(window.store, { toggle: true, modal: modals.setting })}\n          onKeyDown={event => {\n            if (event.key === 'Enter' || event.key === ' ') {\n              event.preventDefault()\n              selectSecurityTab(window.store, { toggle: true, modal: modals.setting })\n            }\n          }}\n        />\n      </SideIcon>\n    ),\n    [accountsTab]: (\n      <SideIcon key={accountsTab} title={accountsLabel()} active={props.accountsActive}>\n        <TeamOutlined role='button' tabIndex={0} aria-label={accountsLabel()} className='iblock font20 control-icon plus-user-management-icon'\n          onClick={() => selectAccountsTab(window.store, { toggle: true, modal: modals.setting })}\n          onKeyDown={event => {\n            if (event.key === 'Enter' || event.key === ' ') {\n              event.preventDefault()\n              selectAccountsTab(window.store, { toggle: true, modal: modals.setting })\n            }\n          }}\n        />\n      </SideIcon>\n    ),\n    settingSync: ("],
      ['return ids.map(id => registry[id] || null)', 'return withSecuritySidebarIcon(ids).map(id => registry[id] || null)']
    ]],
    ['components/sidebar/index.jsx', [
      ["import LeftSidebarIcons from './left-sidebar-icons'", "import LeftSidebarIcons from './left-sidebar-icons'\nimport { securityTab, accountsTab } from '../../../simple-auth/security-navigation.js'"],
      ['          settingActive={settingActive}', '          settingActive={settingActive}\n          securityActive={showSetting && settingTab === securityTab}\n          accountsActive={showSetting && settingTab === accountsTab}']
    ]],
    ['components/setting-panel/setting-modal.jsx', [
      ["import ResponsiveTabs from '../common/responsive-tabs'", "import ResponsiveTabs from '../common/responsive-tabs'\nimport { securityAvailable, securityLabel, securityTab, selectSecurityTab, accountsAvailable, accountsLabel, accountsTab, selectAccountsTab } from '../../../simple-auth/security-navigation.js'"],
      ["const TabThemes = lazy(() => import('./tab-themes'))", "const TabThemes = lazy(() => import('./tab-themes'))\nconst TabLoginSecurity = lazy(() => import('../../../simple-auth/plus-security-settings.jsx'))\nconst TabUserManagement = lazy(() => import('../../../simple-auth/plus-user-management.jsx'))"],
      ['const list = settingTab === settingMap.bookmarks', 'const list = settingTab === settingMap.bookmarks || settingTab === securityTab || settingTab === accountsTab'],
      ['    if (!isAIDisabled()) {', '    if (securityAvailable()) {\n      items.splice(2, 0, { key: securityTab, label: securityLabel(), children: null })\n    }\n    if (accountsAvailable()) {\n      items.splice(securityAvailable() ? 3 : 2, 0, { key: accountsTab, label: accountsLabel(), children: null })\n    }\n    if (!isAIDisabled()) {'],
      ['      onChange: store.handleChangeSettingTab,', '      onChange: key => key === securityTab ? selectSecurityTab(store) : key === accountsTab ? selectAccountsTab(store) : store.handleChangeSettingTab(key),'],
      ['            <TabThemes', '            {settingTab === securityTab && securityAvailable() && <TabLoginSecurity />}\n            {settingTab === accountsTab && accountsAvailable() && <TabUserManagement />}\n            <TabThemes']
    ]]
  ]
  const output = changes.map(([file, edits]) => {
    const path = resolve(root, file)
    let source = readFileSync(path, 'utf8')
    for (const [before, after] of edits) {
      if (source.split(before).length !== 2) {
        throw new Error('Plus native UI integration: upstream anchor changed in ' + file)
      }
      source = source.replace(before, after)
    }
    return [path, source]
  })
  for (const [path, source] of output) writeFileSync(path, source)
}
