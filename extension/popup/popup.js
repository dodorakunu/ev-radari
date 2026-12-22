const PROVIDER_LABELS = {
  gemini: 'Gemini API',
  openai: 'OpenAI / Uyumlu',
  ollama: 'Ollama (Yerel)',
  none: 'Kural Tabanlı Mod'
};

function escapeHtml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isSahibinden = Boolean(tab?.url && /https?:\/\/([^/]*\.)?sahibinden\.com/i.test(tab.url));

  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (!res?.ok) return;

  const { settings, listings, profiles, notifications } = res;
  const unread = notifications.filter((n) => !n.read);

  document.getElementById('llmStatus').textContent = PROVIDER_LABELS[settings.llmProvider] || 'Hazır';
  document.getElementById('hotkeyBadge').textContent = settings.inPageHotkey || 'Alt+E';
  document.getElementById('statListings').textContent = String(listings.length);
  document.getElementById('statProfiles').textContent = String(profiles.length);
  document.getElementById('statUnread').textContent = String(unread.length);

  const mainBtn = document.getElementById('mainActionBtn');
  const openNotifsBtn = document.getElementById('openNotifsBtn');

  if (isSahibinden) {
    mainBtn.textContent = `EvRadarı Panelini Aç (${settings.inPageHotkey || 'Alt+E'})`;
    mainBtn.addEventListener('click', async () => {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'OPEN_PANEL', tab: 'listings' });
      } catch {
        // Fallback: reload tab if content script wasn't injected yet
        await chrome.tabs.reload(tab.id);
      }
      window.close();
    });

    if (unread.length > 0) {
      openNotifsBtn.style.display = 'block';
      openNotifsBtn.textContent = `${unread.length} Yeni Benzer İlanı Gör`;
      openNotifsBtn.addEventListener('click', async () => {
        try {
          await chrome.tabs.sendMessage(tab.id, { type: 'OPEN_PANEL', tab: 'notifications' });
        } catch {
          // ignore
        }
        window.close();
      });
    }
  } else {
    mainBtn.textContent = "Sahibinden.com'u Aç (Ankara Konut)";
    mainBtn.addEventListener('click', async () => {
      await chrome.tabs.create({ url: 'https://www.sahibinden.com/satilik-daire/ankara' });
      window.close();
    });
  }

  const listEl = document.getElementById('notifList');
  if (notifications.length > 0) {
    listEl.innerHTML = notifications
      .slice(0, 5)
      .map(
        (n) => `
        <a class="notif-item" href="${escapeHtml(n.url)}" data-id="${escapeHtml(n.listingId)}" target="_blank" rel="noopener">
          <div class="notif-top">
            <span class="score-pill">%${n.similarityScore} Benzer${n.read ? '' : ' • YENİ'}</span>
            <span>${escapeHtml(n.priceText || '')}</span>
          </div>
          <div class="notif-title">${escapeHtml(n.title || 'İlan')}</div>
          <div class="notif-meta">${escapeHtml(n.locationText || n.profileName || '')}</div>
        </a>`
      )
      .join('');

    listEl.querySelectorAll('.notif-item').forEach((el) => {
      el.addEventListener('click', () => {
        chrome.runtime.sendMessage({
          type: 'MARK_NOTIFICATIONS_READ',
          notificationId: el.getAttribute('data-id')
        });
      });
    });
  }
}

init();
