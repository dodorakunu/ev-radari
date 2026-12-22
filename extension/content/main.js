import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../lib/constants.js';
import {
  detectPageType,
  parseDetailPageDocument,
  parseHtmlString,
  parseSearchPageDocument
} from '../lib/parsers.js';
import { enrichListings } from '../lib/analyzer.js';
import { buildProfileFromSearch } from '../lib/similarity.js';
import { INLINE_PAGE_CSS } from './styles.js';
import { EvRadariUI } from './ui.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendMsg(payload) {
  return chrome.runtime.sendMessage(payload);
}

function matchesHotkey(event, hotkeyStr = 'Alt+E') {
  if (!hotkeyStr) return false;
  if (hotkeyStr === 'F9') {
    return event.key === 'F9' && !event.ctrlKey && !event.altKey && !event.shiftKey;
  }
  const parts = hotkeyStr.toLowerCase().split('+');
  const needAlt = parts.includes('alt');
  const needCtrl = parts.includes('ctrl');
  const needShift = parts.includes('shift');
  const key = parts[parts.length - 1];

  return (
    event.altKey === needAlt &&
    event.ctrlKey === needCtrl &&
    event.shiftKey === needShift &&
    (event.key.toLowerCase() === key || event.code.toLowerCase() === `key${key}`)
  );
}

class EvRadariController {
  constructor() {
    this.settings = { ...DEFAULT_SETTINGS };
    this.listings = [];
    this.enrichedListings = [];
    this.profiles = [];
    this.notifications = [];
    this.favoritesSet = new Set();
    this.currentPageIds = new Set();
    this.lastSearchData = null;
    this.currentPageType = 'other';
    this.currentCoordinates = null;
    this.scanAborted = false;
    this.lastHref = location.href;
    this.visitCheckRan = false;

    this.ui = new EvRadariUI({
      onFilterChange: () => this.renderInlineBadges(),
      onRunLlmFilter: (query, ids) => this.runLlmFilter(query, ids),
      onScanDetails: (ids, modeOverride) => this.scanListingDetails(ids, modeOverride),
      onStopScan: () => {
        this.scanAborted = true;
        sendMsg({ type: 'TAB_SCAN_STOP' }).catch(() => {});
      },
      onFetchSingleDetail: (id) => this.scanListingDetails([id]),
      onToggleFavorite: (id) => this.toggleFavorite(id),
      onCompareLlm: (ids, query) => this.compareListingsLlm(ids, query),
      onGenerateRegionReport: (params) => this.generateRegionReport(params),
      onRunSimilarCheckNow: () => this.checkWatchedProfiles({ force: true }),
      onSaveCurrentSearchProfile: (filters, pinned = true) => this.saveCurrentSearchProfile(filters, pinned),
      onToggleProfileWatch: (id, enabled) => this.updateProfileFlag(id, { autoWatch: enabled }),
      onPinProfile: (id) => {
        const p = this.profiles.find((x) => x.id === id);
        if (p) this.updateProfileFlag(id, { pinned: !p.pinned });
      },
      onDeleteProfile: (id) => this.deleteProfile(id),
      onMarkNotificationRead: (id) => this.markNotificationsRead(id),
      onMarkAllRead: () => this.markNotificationsRead(null),
      onClearNotifications: () => this.clearNotifications(),
      onSaveSettings: (patch) => this.saveSettings(patch),
      onTestLlm: (draftSettings) => this.testLlm(draftSettings),
      onListGeminiModels: (apiKey) => this.listGeminiModels(apiKey),
      onListOllamaModels: (baseUrl) => this.listOllamaModels(baseUrl),
      onClearLlmCache: () => this.clearLlmCache(),
      onResetDailyUsage: () => this.resetDailyUsage(),
      onExportData: () => this.exportData(),
      onClearPool: (keepFavs) => this.clearPool(keepFavs)
    });
  }

  async init() {
    this.injectInlineCss();
    this.ui.mount();
    this.bindGlobalEvents();

    await this.syncStateFromBackground();
    await this.captureCurrentPage();

    // Gentle auto-check on Sahibinden visit (delayed so page loads smoothly)
    setTimeout(() => {
      this.runOnVisitCheck();
    }, 1800);

    // Watch for SPA/filter navigation changes on Sahibinden
    setInterval(() => {
      if (location.href !== this.lastHref) {
        this.lastHref = location.href;
        setTimeout(() => this.captureCurrentPage(), 900);
      }
    }, 1200);
  }

  injectInlineCss() {
    if (document.getElementById('evradari-inline-css')) return;
    const style = document.createElement('style');
    style.id = 'evradari-inline-css';
    style.textContent = INLINE_PAGE_CSS;
    document.head.appendChild(style);
  }

  bindGlobalEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.ui.isOpen()) {
        this.ui.close();
        return;
      }
      if (matchesHotkey(e, this.settings.inPageHotkey || 'Alt+E')) {
        e.preventDefault();
        e.stopPropagation();
        this.ui.toggle();
      }
    });

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'TOGGLE_PANEL') {
        this.ui.toggle();
        sendResponse({ ok: true });
      } else if (msg?.type === 'OPEN_PANEL') {
        this.ui.open(msg.tab || 'listings');
        sendResponse({ ok: true });
      } else if (msg?.type === 'TAB_SCAN_PROGRESS' && msg.progress) {
        this.ui.setState({ scanProgress: msg.progress });
        if (!msg.progress.running || msg.progress.done > 0) {
          this.syncStateFromBackground().then(() => this.renderInlineBadges());
        }
        sendResponse({ ok: true });
      }
    });

    // Live cross-tab sync: if any other tab captures a listing detail, update this tab immediately!
    let syncTimer = null;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (
        changes[STORAGE_KEYS.LISTINGS] ||
        changes[STORAGE_KEYS.NOTIFICATIONS] ||
        changes[STORAGE_KEYS.FAVORITES] ||
        changes[STORAGE_KEYS.SETTINGS] ||
        changes[STORAGE_KEYS.API_USAGE]
      ) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(async () => {
          await this.syncStateFromBackground();
          this.renderInlineBadges();
        }, 250);
      }
    });
  }

  async syncStateFromBackground() {
    const res = await sendMsg({ type: 'GET_STATE' });
    if (!res?.ok) return;

    this.settings = { ...DEFAULT_SETTINGS, ...(res.settings || {}) };
    this.listings = res.listings || [];
    this.profiles = res.profiles || [];
    this.notifications = res.notifications || [];
    this.favoritesSet = new Set(res.favorites || []);
    this.enrichedListings = enrichListings(this.listings, this.favoritesSet);

    // Sync default filter preference on first load
    this.ui.setState(
      {
        settings: this.settings,
        enrichedListings: this.enrichedListings,
        profiles: this.profiles,
        notifications: this.notifications,
        apiUsage: res.apiUsage || { apiCallsToday: 0, cacheHitsToday: 0, ruleSavedToday: 0 },
        llmCacheKeys: res.llmCacheKeys || [],
        currentPageIds: this.currentPageIds
      },
      { rerenderBody: this.ui.isOpen() }
    );
  }

  async captureCurrentPage() {
    let pageType = detectPageType(document, location.href);

    // If URL is a detail page but DOM hasn't finished hydrating yet, wait briefly
    if (pageType === 'other' && /\/ilan\/.*\/detay/i.test(location.pathname)) {
      for (let attempt = 0; attempt < 10; attempt++) {
        await sleep(250);
        pageType = detectPageType(document, location.href);
        if (pageType !== 'other') break;
      }
    }

    this.currentPageType = pageType;

    if (pageType === 'challenge') {
      sendMsg({ type: 'TAB_SCAN_PAGE_REPORT', pageType: 'challenge', ok: false }).catch(() => {});
      return;
    }

    if (pageType === 'search') {
      const searchData = parseSearchPageDocument(document, location.href);
      this.lastSearchData = searchData;
      this.currentPageIds = new Set(searchData.listings.map((l) => l.id));

      // Auto-populate region tab inputs with current search area (prefer accented DOM labels)
      const loc = searchData.locationContext || {};
      const firstLoc = searchData.listings[0] || {};
      const detectedLoc = {
        city: firstLoc.city || loc.city || '',
        district: firstLoc.district || loc.district || '',
        neighborhood: loc.neighborhood || ''
      };

      // First check if any listings on THIS page match previously watched profiles (before marking them seen)
      const hadExistingProfiles = this.profiles.length > 0;
      if (hadExistingProfiles && searchData.listings.length > 0) {
        const matchRes = await sendMsg({
          type: 'CHECK_CANDIDATE_MATCHES',
          candidates: searchData.listings,
          source: 'search_page_passive'
        });
        if (matchRes?.ok && matchRes.newMatches?.length > 0) {
          this.notifyNewMatchesInPage(matchRes.newMatches);
        }
      } else if (searchData.listings.length > 0) {
        await sendMsg({
          type: 'UPSERT_LISTINGS',
          listings: searchData.listings,
          markAsSeen: true
        });
      }

      // Auto-record search profile if enabled
      if (this.settings.autoWatchSearches && searchData.listings.length > 0) {
        const profile = buildProfileFromSearch(searchData, this.ui.state.filters);
        await sendMsg({ type: 'UPSERT_PROFILE', profile });
      }

      await this.syncStateFromBackground();
      this.ui.setState(
        {
          pageType,
          pageLocation: detectedLoc,
          regionInput: {
            ...this.ui.state.regionInput,
            city: detectedLoc.city || this.ui.state.regionInput.city,
            district: detectedLoc.district || this.ui.state.regionInput.district,
            neighborhood: detectedLoc.neighborhood || this.ui.state.regionInput.neighborhood
          }
        },
        { rerenderBody: this.ui.isOpen() }
      );
      this.renderInlineBadges();
    } else if (pageType === 'detail') {
      const detailData = parseDetailPageDocument(document, location.href);
      if (detailData.listing?.id && detailData.listing?.hasDetail) {
        this.currentPageIds = new Set([detailData.listing.id]);
        this.currentCoordinates = detailData.listing.coordinates || null;

        await sendMsg({
          type: 'UPSERT_LISTINGS',
          listings: [detailData.listing],
          markAsSeen: true
        });
        sendMsg({
          type: 'TAB_SCAN_PAGE_REPORT',
          pageType: 'detail',
          ok: true,
          listingId: detailData.listing.id
        }).catch(() => {});
        await this.syncStateFromBackground();

        const enriched = this.enrichedListings.find((l) => l.id === detailData.listing.id);
        this.ui.setState(
          {
            pageType,
            regionInput: {
              ...this.ui.state.regionInput,
              city: detailData.listing.city || this.ui.state.regionInput.city,
              district: detailData.listing.district || this.ui.state.regionInput.district,
              neighborhood: detailData.listing.neighborhood || this.ui.state.regionInput.neighborhood
            }
          },
          { rerenderBody: this.ui.isOpen() }
        );

        // Show subtle quick insight toast on detail page if top floor or high red flags!
        if (enriched && this.settings.enableInPageToasts) {
          const floor = enriched.analysis?.floor;
          const highFlags = (enriched.analysis?.redFlags || []).filter((r) => r.severity === 'high');
          if (floor?.isTopFloor === 'yes' || highFlags.length > 0) {
            this.ui.showToast({
              title: `EvRadarı Uyarısı: ${floor?.isTopFloor === 'yes' ? floor.label : highFlags[0].label}`,
              body: highFlags.map((f) => `${f.label}: ${f.detail}`).join(' • '),
              variant: 'warn',
              actionLabel: 'Detayı Panelde Gör',
              onAction: () => this.ui.open('listings'),
              durationMs: 7000
            });
          }
        }
      } else {
        sendMsg({ type: 'TAB_SCAN_PAGE_REPORT', pageType: 'other', ok: false }).catch(() => {});
      }
    } else if (/\/ilan\/.*\/detay/i.test(location.pathname)) {
      sendMsg({ type: 'TAB_SCAN_PAGE_REPORT', pageType: 'other', ok: false }).catch(() => {});
    }
  }

  renderInlineBadges() {
    if (this.currentPageType !== 'search') return;

    // Remove previous badges
    document.querySelectorAll('.er-inline-badges').forEach((el) => el.remove());
    if (this.settings.showInlineBadges === false) return;

    const byId = new Map(this.enrichedListings.map((l) => [l.id, l]));
    const rows = document.querySelectorAll('tr.searchResultsItem[data-id], tr[data-id]');

    rows.forEach((row) => {
      const id = row.getAttribute('data-id');
      const item = byId.get(id);
      if (!item) return;

      const titleTd = row.querySelector('td.searchResultsTitleValue');
      if (!titleTd) return;

      const floor = item.analysis?.floor || {};
      const market = item.analysis?.market || {};
      const redFlags = item.analysis?.redFlags || [];
      const llm = item.llmAnalysis;

      const wrap = document.createElement('div');
      wrap.className = 'er-inline-badges';

      // Floor badge or quick fetch trigger
      if (item.hasDetail || floor.isTopFloor !== 'unknown') {
        const cls =
          floor.isTopFloor === 'yes'
            ? 'er-ib-rose'
            : floor.isTopFloor === 'possible' || floor.isGroundOrBasement === 'yes'
              ? 'er-ib-amber'
              : floor.isMiddleFloor === 'yes'
                ? 'er-ib-green'
                : 'er-ib-muted';
        const span = document.createElement('span');
        span.className = `er-ib ${cls}`;
        span.textContent = floor.label;
        span.title = floor.reason || '';
        wrap.appendChild(span);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'er-ib er-ib-muted';
        btn.textContent = '🔍 Kat/Detay Çek';
        btn.title = 'Bu ilanın kat ve açıklama detayını EvRadarı ile tara';
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          btn.textContent = '⏳ Taranıyor...';
          this.scanListingDetails([id]);
        });
        wrap.appendChild(btn);
      }

      // Deal badge
      if (market.dealLabel && market.dealBadge !== 'piyasa') {
        const span = document.createElement('span');
        span.className = `er-ib ${market.dealBadge === 'pahali' ? 'er-ib-rose' : 'er-ib-green'}`;
        span.textContent = market.dealBadge === 'firsat' ? `🔥 ${market.dealLabel}` : market.dealLabel;
        span.title = `${market.benchmarkScope} medyan: ${market.benchmarkMedian?.toLocaleString('tr-TR')} TL/m²`;
        wrap.appendChild(span);
      }

      // Red flags count
      if (redFlags.length > 0) {
        const span = document.createElement('span');
        span.className = 'er-ib er-ib-rose';
        span.textContent = `🚩 ${redFlags.length} Risk`;
        span.title = redFlags.map((r) => `${r.label}: ${r.detail}`).join('\n');
        wrap.appendChild(span);
      }

      // LLM Score
      if (llm) {
        const span = document.createElement('span');
        span.className = 'er-ib er-ib-violet';
        span.textContent = `✨ %${llm.score}`;
        span.title = llm.summary || '';
        wrap.appendChild(span);
      }

      titleTd.appendChild(wrap);
    });
  }

  async startRealTabScan(queue = []) {
    if (!queue.length) return;
    this.ui.setState({
      scanProgress: {
        running: true,
        done: 0,
        total: queue.length,
        statusText: `Gerçek sekme üzerinden tarama başlatılıyor (0/${queue.length})...`,
        warning: ''
      }
    });
    const res = await sendMsg({
      type: 'TAB_SCAN_START',
      listings: queue.map((l) => ({ id: l.id, url: l.url, title: l.title })),
      delayMs: this.settings.detailScanDelayMs || 3500
    });
    if (!res?.ok) {
      this.ui.setState({
        scanProgress: {
          running: false,
          done: 0,
          total: queue.length,
          statusText: '',
          warning: res?.error || 'Sekme taraması başlatılamadı.'
        }
      });
    }
  }

  async scanListingDetails(listingIds = [], modeOverride = null) {
    if (!listingIds.length) return;
    this.scanAborted = false;

    const byId = new Map(this.listings.map((l) => [l.id, l]));
    const queue = listingIds.map((id) => byId.get(String(id))).filter((l) => l?.url);
    if (queue.length === 0) return;

    const mode = modeOverride || this.settings.detailScanMode || 'auto';

    // Direct real-tab navigation mode (most reliable on Sahibinden WAF)
    if (mode === 'tab') {
      await this.startRealTabScan(queue);
      return;
    }

    this.ui.setState({
      scanProgress: {
        running: true,
        done: 0,
        total: queue.length,
        statusText: `0 / ${queue.length} ilan hızlı taranıyor...`,
        warning: ''
      }
    });

    let done = 0;
    let warning = '';
    const baseDelay = Math.max(2000, this.settings.detailScanDelayMs || 3500);

    for (let i = 0; i < queue.length; i++) {
      if (this.scanAborted) {
        warning = 'Tarama kullanıcı tarafından durduruldu.';
        break;
      }

      const item = queue[i];
      this.ui.setState({
        scanProgress: {
          running: true,
          done,
          total: queue.length,
          statusText: `Taranıyor (${i + 1}/${queue.length}): ${(item.title || '').slice(0, 38)}...`,
          warning: ''
        }
      });

      try {
        const res = await fetch(item.url, {
          credentials: 'include',
          headers: { Accept: 'text/html,application/xhtml+xml' }
        });
        const html = await res.text();
        const parsed = parseHtmlString(html, item.url, null, res.status);

        if (parsed.pageType === 'detail' && parsed.listing?.id && parsed.listing?.hasDetail) {
          await sendMsg({
            type: 'UPSERT_LISTINGS',
            listings: [parsed.listing],
            markAsSeen: true
          });
          done++;
          await this.syncStateFromBackground();
          this.renderInlineBadges();
        } else {
          // Sahibinden blocked background fetch() (e.g. HTTP 403 / navigation check) -> auto-fallback to real tab!
          if (mode === 'auto' && !this.scanAborted) {
            const remaining = queue.slice(i);
            this.ui.setState({
              scanProgress: {
                running: true,
                done,
                total: queue.length,
                statusText: `Hızlı okuma engellendi (HTTP ${res.status}), otomatik gerçek sekme moduna geçiliyor...`,
                warning: ''
              }
            });
            await this.startRealTabScan(remaining);
            return;
          }
          warning = `Arka plan isteği reddedildi (HTTP ${res.status}). "Sekmede Tara" butonunu kullanarak gerçek tarayıcı sekmesinden okuyabilirsiniz.`;
          break;
        }
      } catch (err) {
        if (mode === 'auto' && !this.scanAborted) {
          await this.startRealTabScan(queue.slice(i));
          return;
        }
        warning = `İlan okunurken ağ hatası: ${err?.message || 'Bağlantı kesildi'}`;
        break;
      }

      if (i < queue.length - 1 && !this.scanAborted) {
        const jitter = Math.round(baseDelay * (0.85 + Math.random() * 0.35));
        await sleep(jitter);
      }
    }

    this.ui.setState({
      scanProgress: {
        running: false,
        done,
        total: queue.length,
        statusText: done > 0 ? `${done} ilanın detayı başarıyla analiz edildi.` : '',
        warning
      }
    });
    this.renderInlineBadges();
  }

  async runOnVisitCheck() {
    if (this.visitCheckRan || this.currentPageType === 'challenge' || document.visibilityState === 'hidden') return;
    this.visitCheckRan = true;

    // Remind user once if there are already unread matches waiting
    const unread = this.notifications.filter((n) => !n.read);
    if (unread.length > 0 && this.settings.enableInPageToasts) {
      const top = unread[0];
      this.ui.showToast({
        title: `🔔 ${unread.length} Okunmamış Benzer İlan Bildirimi`,
        body: `En yüksek eşleşme (%${top.similarityScore}): ${top.title} — ${top.priceText || ''}`,
        actionLabel: 'Bildirimleri Gör',
        onAction: () => this.ui.open('notifications'),
        durationMs: 7500
      });
    }

    if (!this.settings.autoCheckOnVisit) return;
    await this.checkWatchedProfiles({ force: false });
  }

  async checkWatchedProfiles({ force = false } = {}) {
    const watched = this.profiles.filter((p) => p.autoWatch !== false && p.checkUrl);
    if (watched.length === 0) {
      if (force) {
        this.ui.setState({
          watcherState: {
            checking: false,
            statusText: 'İzlenecek kayıtlı arama profili bulunamadı. Önce bir arama sayfası açın.'
          }
        });
      }
      return;
    }

    const cooldownMs = Math.max(1, this.settings.checkCooldownMinutes || 10) * 60 * 1000;
    const now = Date.now();
    const dueProfiles = watched
      .filter((p) => force || now - (p.lastCheckedAt || 0) >= cooldownMs)
      .slice(0, 2); // polite cap: max 2 most recent profiles per visit

    if (dueProfiles.length === 0) {
      return;
    }

    this.ui.setState({
      watcherState: {
        checking: true,
        statusText: `${dueProfiles.length} son arama profili için yeni ilanlar kontrol ediliyor...`
      }
    });

    let totalNew = [];
    let stoppedReason = '';

    for (let i = 0; i < dueProfiles.length; i++) {
      const prof = dueProfiles[i];
      try {
        const res = await fetch(prof.checkUrl, {
          credentials: 'include',
          headers: { Accept: 'text/html,application/xhtml+xml' }
        });
        const html = await res.text();
        const parsed = parseHtmlString(html, prof.checkUrl, null, res.status);
        if (parsed.pageType === 'challenge') {
          stoppedReason = `Sahibinden arka plan kontrolünü engelledi (HTTP ${res.status}); arama sayfasını normal açtığınızda kontrol otomatik devam eder.`;
          break;
        }

        if (parsed.pageType === 'search' && parsed.listings.length > 0) {
          const checkRes = await sendMsg({
            type: 'CHECK_CANDIDATE_MATCHES',
            candidates: parsed.listings,
            profileIdChecked: prof.id,
            source: force ? 'manual_check' : 'visit_auto_check'
          });
          if (checkRes?.ok && checkRes.newMatches?.length > 0) {
            totalNew = totalNew.concat(checkRes.newMatches);
          }
        }
      } catch {
        stoppedReason = 'Kontrol sırasında geçici ağ hatası oluştu.';
        break;
      }

      if (i < dueProfiles.length - 1) {
        await sleep(2600);
      }
    }

    await this.syncStateFromBackground();

    if (totalNew.length > 0) {
      this.notifyNewMatchesInPage(totalNew);
    }

    this.ui.setState({
      watcherState: {
        checking: false,
        statusText: stoppedReason
          ? stoppedReason
          : totalNew.length > 0
            ? `🎉 ${totalNew.length} yeni benzer ilan bulundu!`
            : `Son aramalar kontrol edildi, şu an yeni eşleşen ilan yok (${new Date().toLocaleTimeString('tr-TR')}).`
      }
    });
  }

  notifyNewMatchesInPage(newMatches = []) {
    if (!newMatches.length || !this.settings.enableInPageToasts) return;
    const top = newMatches[0];
    this.ui.showToast({
      title:
        newMatches.length === 1
          ? `🔔 Yeni Benzer İlan (%${top.similarityScore} Eşleşme)`
          : `🔔 Son Aramana Benzer ${newMatches.length} Yeni İlan!`,
      body: `${top.title || 'İlan'} — ${top.priceText || ''} (${top.locationText || top.profileName})`,
      actionLabel: 'Bildirimleri Aç',
      onAction: () => this.ui.open('notifications'),
      durationMs: 9000
    });
  }

  async saveCurrentSearchProfile(filters = {}, pinned = true) {
    if (!this.lastSearchData && this.currentPageType !== 'search') {
      this.ui.showToast({
        title: 'Arama sayfası gerekli',
        body: 'Takip profili oluşturmak için Sahibinden.com üzerinde bir arama sonuç sayfası açın.',
        variant: 'warn'
      });
      return;
    }

    const searchData = this.lastSearchData || parseSearchPageDocument(document, location.href);
    const profile = buildProfileFromSearch(searchData, {
      ...filters,
      customPrompt: filters.llmQuery || ''
    });
    profile.pinned = pinned;
    profile.autoWatch = true;

    const res = await sendMsg({ type: 'UPSERT_PROFILE', profile });
    if (res?.ok) {
      await this.syncStateFromBackground();
      this.ui.showToast({
        title: '📌 Arama Takibe Alındı',
        body: `"${profile.name}" — siteye her girişinde benzer yeni ilanlar kontrol edilecek.`
      });
    }
  }

  async updateProfileFlag(profileId, patch) {
    const existing = this.profiles.find((p) => p.id === profileId);
    if (!existing) return;
    await sendMsg({ type: 'UPSERT_PROFILE', profile: { ...existing, ...patch } });
    await this.syncStateFromBackground();
  }

  async deleteProfile(profileId) {
    await sendMsg({ type: 'DELETE_PROFILE', profileId });
    await this.syncStateFromBackground();
  }

  async markNotificationsRead(notificationId) {
    await sendMsg({ type: 'MARK_NOTIFICATIONS_READ', notificationId });
    await this.syncStateFromBackground();
  }

  async clearNotifications() {
    await sendMsg({ type: 'CLEAR_NOTIFICATIONS' });
    await this.syncStateFromBackground();
  }

  async toggleFavorite(listingId) {
    await sendMsg({ type: 'TOGGLE_FAVORITE', listingId });
    await this.syncStateFromBackground();
    this.renderInlineBadges();
  }

  async runLlmFilter(userQuery, listingIds) {
    this.ui.setState({ llmState: { loading: true, error: '', info: '' } });

    // Also reflect the user's latest natural-language criteria into their active search profile
    if (this.settings.autoWatchSearches && this.lastSearchData && userQuery?.trim()) {
      const updatedProfile = buildProfileFromSearch(this.lastSearchData, {
        ...this.ui.state.filters,
        customPrompt: userQuery.trim()
      });
      await sendMsg({ type: 'UPSERT_PROFILE', profile: updatedProfile });
    }

    const res = await sendMsg({
      type: 'LLM_FILTER_LISTINGS',
      listingIds,
      userQuery
    });

    if (!res?.ok) {
      this.ui.setState({
        llmState: { loading: false, error: res?.error || 'LLM filtreleme başarısız.', info: '' }
      });
      return;
    }

    await this.syncStateFromBackground();
    this.ui.state.filters.sortBy = 'llm';
    const summaryParts = [`${res.evaluatedCount} ilan değerlendirildi`];
    summaryParts.push(`${res.apiCallsMade || 0} API çağrısı`);
    if (res.cachedCount > 0) summaryParts.push(`${res.cachedCount} önbellekten`);
    if (res.ruleFilteredCount > 0) summaryParts.push(`${res.ruleFilteredCount} kural ön elemesi`);
    if (res.deferredCount > 0) summaryParts.push(`${res.deferredCount} ilan limit nedeniyle bekletildi`);
    this.ui.setState({
      llmState: {
        loading: false,
        error: '',
        info: summaryParts.join(' • ')
      }
    });
    this.renderInlineBadges();
  }

  async generateRegionReport({ city, district, neighborhood, userQuery, forceRefresh }) {
    if (!city && !district && !neighborhood) {
      this.ui.setState({
        regionState: {
          loading: false,
          error: 'Lütfen en az bir İl veya İlçe adı girin (örn: Ankara / Çankaya).',
          data: this.ui.state.regionState.data
        }
      });
      return;
    }

    this.ui.setState({
      regionState: { loading: true, error: '', data: this.ui.state.regionState.data }
    });

    const listingType = this.lastSearchData?.listingType || this.enrichedListings[0]?.listingType || 'satilik';
    const res = await sendMsg({
      type: 'GENERATE_REGION_REPORT',
      city,
      district,
      neighborhood,
      coordinates: this.currentCoordinates,
      listingType,
      userQuery,
      forceRefresh
    });

    if (!res?.ok) {
      this.ui.setState({
        regionState: { loading: false, error: res?.error || 'Bölge raporu oluşturulamadı.', data: null }
      });
      return;
    }

    await this.syncStateFromBackground();
    this.ui.setState({
      regionState: { loading: false, error: '', data: res }
    });
  }

  async compareListingsLlm(listingIds, userQuery) {
    this.ui.setState({ compareState: { loading: true, error: '', llmResult: null } });
    const res = await sendMsg({ type: 'COMPARE_LISTINGS_LLM', listingIds, userQuery });
    if (!res?.ok) {
      this.ui.setState({
        compareState: { loading: false, error: res?.error || 'Karşılaştırma başarısız.', llmResult: null }
      });
      return;
    }
    await this.syncStateFromBackground();
    this.ui.setState({
      compareState: { loading: false, error: '', llmResult: res.comparison }
    });
  }

  async saveSettings(patch) {
    const res = await sendMsg({ type: 'SAVE_SETTINGS', settings: patch });
    if (res?.ok) {
      this.settings = res.settings;
      this.ui.setState({
        settings: this.settings,
        settingsStatus: {
          ...this.ui.state.settingsStatus,
          type: 'success',
          text: 'Ayarlar kaydedildi.'
        }
      });
      this.renderInlineBadges();
    }
  }

  async testLlm(draftSettings) {
    this.ui.setState({
      settingsStatus: {
        ...this.ui.state.settingsStatus,
        type: 'info',
        text: 'Bağlantı test ediliyor...'
      }
    });
    const res = await sendMsg({ type: 'TEST_LLM', settings: draftSettings });
    if (res?.ok) {
      this.ui.setState({
        settingsStatus: {
          ...this.ui.state.settingsStatus,
          type: 'success',
          text: `Bağlantı başarılı! (${res.result.provider} / ${res.result.model} — ${res.result.latencyMs} ms)`
        }
      });
    } else {
      this.ui.setState({
        settingsStatus: {
          ...this.ui.state.settingsStatus,
          type: 'error',
          text: res?.error || 'Bağlantı başarısız.'
        }
      });
    }
  }

  async listGeminiModels(apiKey) {
    this.ui.setState({
      settingsStatus: {
        ...this.ui.state.settingsStatus,
        type: 'info',
        text: 'Gemini modelleri getiriliyor...'
      }
    });
    const res = await sendMsg({ type: 'LIST_GEMINI_MODELS', apiKey });
    if (res?.ok) {
      this.ui.setState({
        settingsStatus: {
          ...this.ui.state.settingsStatus,
          type: 'success',
          text: `${res.models.length} Gemini modeli bulundu: ${res.models.slice(0, 6).join(', ')}${res.models.length > 6 ? '...' : ''}`,
          geminiModels: res.models
        }
      });
    } else {
      this.ui.setState({
        settingsStatus: {
          ...this.ui.state.settingsStatus,
          type: 'error',
          text: res?.error || 'Gemini modelleri alınamadı.'
        }
      });
    }
  }

  async listOllamaModels(baseUrl) {
    const res = await sendMsg({ type: 'LIST_OLLAMA_MODELS', baseUrl });
    if (res?.ok) {
      this.ui.setState({
        settingsStatus: {
          type: 'success',
          text: `${res.models.length} Ollama modeli bulundu: ${res.models.join(', ') || 'Yok'}`,
          ollamaModels: res.models
        }
      });
    } else {
      this.ui.setState({
        settingsStatus: {
          ...this.ui.state.settingsStatus,
          type: 'error',
          text: res?.error || 'Ollama modelleri alınamadı.'
        }
      });
    }
  }

  async clearLlmCache() {
    await sendMsg({ type: 'CLEAR_LLM_CACHE' });
    await this.syncStateFromBackground();
    this.ui.showToast({ title: 'LLM önbelleği temizlendi', body: 'Sonraki analizler taze veriyle yapılacaktır.' });
  }

  async resetDailyUsage() {
    await sendMsg({ type: 'RESET_DAILY_USAGE' });
    await this.syncStateFromBackground();
    this.ui.showToast({ title: 'Günlük API sayacı sıfırlandı' });
  }

  async exportData() {
    const res = await sendMsg({ type: 'EXPORT_DATA' });
    if (!res?.ok) return;
    const blob = new Blob([JSON.stringify(res.payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `evradari-yedek-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async clearPool(keepFavorites) {
    await sendMsg({ type: 'CLEAR_LISTINGS', keepFavorites });
    await this.syncStateFromBackground();
    this.renderInlineBadges();
    this.ui.showToast({ title: 'İlan havuzu temizlendi', body: 'Favori ilanlarınız korundu.' });
  }
}

export async function initEvRadari() {
  const controller = new EvRadariController();
  await controller.init();
}
