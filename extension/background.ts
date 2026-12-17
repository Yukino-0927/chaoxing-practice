chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
chrome.tabs.onRemoved.addListener((id) => chrome.storage.session.remove('tab-' + id))
chrome.tabs.onUpdated.addListener((id, info) => {
  if (info.status === 'loading') chrome.storage.session.remove('tab-' + id)
})
