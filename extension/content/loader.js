(async () => {
  if (window.__EVRADARI_LOADED__) return;
  window.__EVRADARI_LOADED__ = true;

  try {
    const mainUrl = chrome.runtime.getURL('content/main.js');
    const mod = await import(mainUrl);
    if (typeof mod.initEvRadari === 'function') {
      await mod.initEvRadari();
    }
  } catch (err) {
    console.error('[EvRadarı] Başlatma hatası:', err);
  }
})();
