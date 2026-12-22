import { PROVIDER_PRESETS, formatTRY } from '../lib/constants.js';
import { applyStructuredFilters } from '../lib/analyzer.js';
import { planLlmFilterBatch } from '../lib/savings.js';
import { SHADOW_CSS } from './styles.js';

function esc(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function relativeTimeTr(ts) {
  if (!ts) return 'Henüz yok';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Az önce';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} sa önce`;
  return `${Math.floor(diffHr / 24)} gün önce`;
}

const PROMPT_PRESETS = [
  'En üst kat ve giriş/bodrum olmayan, ara kat, asansörlü, güney cephe, krediye uygun aile evi',
  'Metroya veya raylı sisteme yakın, piyasa ortalamasının altında fırsat daire',
  'Yeni bina (0-10 yaş), kombili, otoparklı, masrafsız, kiracısız'
];

export class EvRadariUI {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.host = null;
    this.shadow = null;
    this.openState = false;
    this.activeTab = 'listings';
    this.compareIds = new Set();

    this.state = {
      settings: {},
      pageType: 'other',
      pageLocation: { city: '', district: '', neighborhood: '' },
      currentPageIds: new Set(),
      enrichedListings: [],
      profiles: [],
      notifications: [],
      apiUsage: { apiCallsToday: 0, cacheHitsToday: 0, ruleSavedToday: 0 },
      llmCacheKeys: [],
      filters: {
        scope: 'page', // 'page' | 'all'
        excludeTopFloor: true,
        excludePossibleTopFloor: false,
        excludeGroundFloor: false,
        hideHighRedFlags: false,
        onlyDeals: false,
        onlyWithDetails: false,
        onlyFavorites: false,
        onlyLlmMatches: false,
        minPrice: null,
        maxPrice: null,
        minSqm: null,
        rooms: 'all',
        textQuery: '',
        sortBy: 'smart',
        llmQuery: ''
      },
      scanProgress: { running: false, done: 0, total: 0, statusText: '', warning: '' },
      llmState: { loading: false, error: '', info: '' },
      regionInput: { city: '', district: '', neighborhood: '', userQuery: '' },
      regionState: { loading: false, error: '', data: null },
      compareState: { loading: false, error: '', llmResult: null },
      watcherState: { checking: false, statusText: '' },
      settingsStatus: { type: '', text: '', ollamaModels: [], geminiModels: [] }
    };
  }

  mount() {
    if (this.host) return;
    this.host = document.createElement('div');
    this.host.id = 'evradari-extension-root';
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = SHADOW_CSS;
    this.shadow.appendChild(styleEl);

    const container = document.createElement('div');
    container.id = 'er-app-shell';
    container.innerHTML = `
      <div class="er-toast-stack" id="er-toasts"></div>
      <button class="er-fab" id="er-fab" title="EvRadarı Emlak Asistanı">
        <span class="er-fab-dot"></span>
        <span>EvRadarı</span>
        <span class="er-fab-kbd" id="er-fab-kbd">Alt+E</span>
        <span class="er-fab-badge" id="er-fab-badge" style="display:none">0</span>
      </button>
      <aside class="er-drawer" id="er-drawer" aria-label="EvRadarı Emlak Asistanı">
        <header class="er-header">
          <div class="er-brand">
            <div class="er-logo">ER</div>
            <div>
              <div class="er-brand-title">EvRadarı</div>
              <div class="er-brand-sub" id="er-subtitle">LLM Destekli Emlak Asistanı</div>
            </div>
          </div>
          <div class="er-header-actions">
            <button class="er-icon-btn" id="er-theme-btn" title="Tema Değiştir">◐</button>
            <button class="er-icon-btn" id="er-close-btn" title="Kapat (Esc)">✕</button>
          </div>
        </header>
        <nav class="er-tabs" id="er-tabs"></nav>
        <main class="er-body" id="er-body"></main>
      </aside>
    `;
    this.shadow.appendChild(container);
    document.documentElement.appendChild(this.host);

    this.shadow.getElementById('er-fab').addEventListener('click', () => this.toggle());
    this.shadow.getElementById('er-close-btn').addEventListener('click', () => this.close());
    this.shadow.getElementById('er-theme-btn').addEventListener('click', () => {
      const nextTheme = this.state.settings.theme === 'light' ? 'dark' : 'light';
      this.handlers.onSaveSettings?.({ theme: nextTheme });
    });

    this.renderChrome();
    this.renderBody();
  }

  isOpen() {
    return this.openState;
  }

  open(tabName = null) {
    if (tabName) this.activeTab = tabName;
    this.openState = true;
    this.shadow?.getElementById('er-drawer')?.classList.add('open');
    this.renderChrome();
    this.renderBody();
  }

  close() {
    this.openState = false;
    this.shadow?.getElementById('er-drawer')?.classList.remove('open');
  }

  toggle() {
    if (this.openState) this.close();
    else this.open();
  }

  setState(patch = {}, { rerenderBody = true } = {}) {
    Object.assign(this.state, patch);
    if (this.host) {
      this.host.setAttribute('data-theme', this.state.settings?.theme || 'dark');
    }
    this.renderChrome();
    if (rerenderBody && this.openState) {
      this.renderBody();
    }
  }

  showToast({ title, body = '', variant = 'info', actionLabel = '', onAction = null, durationMs = 7000 }) {
    const stack = this.shadow?.getElementById('er-toasts');
    if (!stack) return;

    const toast = document.createElement('div');
    toast.className = `er-toast ${variant}`;
    toast.innerHTML = `
      <div class="er-toast-head">
        <div class="er-toast-title">${esc(title)}</div>
        <button class="er-icon-btn er-btn-sm" data-close>✕</button>
      </div>
      ${body ? `<div class="er-toast-body">${esc(body)}</div>` : ''}
      ${actionLabel ? `<div class="er-toast-actions"><button class="er-btn er-btn-primary er-btn-sm" data-action>${esc(actionLabel)}</button></div>` : ''}
    `;

    const dismiss = () => toast.remove();
    toast.querySelector('[data-close]')?.addEventListener('click', dismiss);
    toast.querySelector('[data-action]')?.addEventListener('click', () => {
      dismiss();
      onAction?.();
    });

    stack.appendChild(toast);
    if (durationMs > 0) {
      setTimeout(dismiss, durationMs);
    }
  }

  getUnreadCount() {
    return (this.state.notifications || []).filter((n) => !n.read).length;
  }

  getScopedListings() {
    const all = this.state.enrichedListings || [];
    if (this.state.filters.scope === 'page' && this.state.currentPageIds.size > 0) {
      return all.filter((l) => this.state.currentPageIds.has(l.id));
    }
    return all;
  }

  renderChrome() {
    if (!this.shadow) return;
    const settings = this.state.settings || {};
    const unread = this.getUnreadCount();

    const fab = this.shadow.getElementById('er-fab');
    if (fab) {
      fab.style.display = settings.showFloatingButton === false ? 'none' : 'flex';
    }
    const kbd = this.shadow.getElementById('er-fab-kbd');
    if (kbd) kbd.textContent = settings.inPageHotkey || 'Alt+E';

    const badge = this.shadow.getElementById('er-fab-badge');
    if (badge) {
      badge.style.display = unread > 0 ? 'inline-flex' : 'none';
      badge.textContent = unread > 99 ? '99+' : String(unread);
    }

    const sub = this.shadow.getElementById('er-subtitle');
    if (sub) {
      const prov = PROVIDER_PRESETS[settings.llmProvider]?.label || 'Kural Tabanlı';
      const usage = this.state.apiUsage || {};
      const limit = Number(settings.dailyLlmCallLimit ?? 25);
      const savedToday = (usage.cacheHitsToday || 0) + (usage.ruleSavedToday || 0);
      const quotaText =
        settings.llmProvider === 'ollama' || settings.llmProvider === 'none'
          ? `${this.state.enrichedListings.length} ilan`
          : `Bugün ${usage.apiCallsToday || 0}${limit > 0 ? `/${limit}` : ''} API${savedToday > 0 ? ` • ${savedToday} tasarruf` : ''}`;
      sub.textContent = `${prov} • ${quotaText}`;
    }

    const tabsEl = this.shadow.getElementById('er-tabs');
    if (!tabsEl) return;

    const tabs = [
      { id: 'listings', label: 'İlanlar & Filtre', count: this.getScopedListings().length },
      { id: 'region', label: 'Bölge Raporu' },
      { id: 'notifications', label: 'Bildirimler', count: unread, alert: unread > 0 },
      { id: 'compare', label: 'Karşılaştır', count: this.compareIds.size },
      { id: 'settings', label: 'Ayarlar' }
    ];

    tabsEl.innerHTML = tabs
      .map(
        (t) => `
        <button class="er-tab ${this.activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">
          <span>${esc(t.label)}</span>
          ${t.count > 0 ? `<span class="er-tab-count ${t.alert ? 'alert' : ''}">${t.count}</span>` : ''}
        </button>`
      )
      .join('');

    tabsEl.querySelectorAll('.er-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.getAttribute('data-tab');
        this.renderChrome();
        this.renderBody();
      });
    });
  }

  renderBody() {
    const body = this.shadow?.getElementById('er-body');
    if (!body) return;

    if (this.activeTab === 'listings') this.renderListingsTab(body);
    else if (this.activeTab === 'region') this.renderRegionTab(body);
    else if (this.activeTab === 'notifications') this.renderNotificationsTab(body);
    else if (this.activeTab === 'compare') this.renderCompareTab(body);
    else if (this.activeTab === 'settings') this.renderSettingsTab(body);
  }

  computeLlmPreview(filteredListings, query) {
    const fakeCache = {};
    const now = Date.now();
    for (const k of this.state.llmCacheKeys || []) {
      fakeCache[k] = { evaluatedAt: now };
    }
    return planLlmFilterBatch({
      listings: filteredListings,
      userQuery: query,
      settings: this.state.settings,
      llmCache: fakeCache,
      now
    });
  }

  formatLlmBtnLabel(plan, isLoading) {
    if (isLoading) return '⏳ LLM Analiz Ediyor...';
    if (plan.estimatedApiCalls === 0) {
      if (plan.cachedCount + plan.ruleFilteredCount > 0) {
        return '⚡ Önbellek / Kural Uygula (0 API)';
      }
      return '✨ LLM ile Filtrele (0 ilan)';
    }
    return `✨ LLM ile Filtrele (${plan.toSend.length} ilan • ${plan.estimatedApiCalls} API çağrısı)`;
  }

  formatLlmPreviewSummary(plan) {
    const parts = [];
    if (plan.estimatedApiCalls > 0) parts.push(`${plan.estimatedApiCalls} API çağrısı (${plan.toSend.length} ilan)`);
    else parts.push('0 API çağrısı');
    if (plan.cachedCount > 0) parts.push(`${plan.cachedCount} önbellekten`);
    if (plan.ruleFilteredCount > 0) parts.push(`${plan.ruleFilteredCount} kural ön elemesi`);
    if (plan.skippedNoDetail.length > 0) parts.push(`${plan.skippedNoDetail.length} detaysız atlandı`);
    if (plan.deferredCount > 0) parts.push(`${plan.deferredCount} limit dışı`);
    return parts.join(' • ');
  }

  renderListingsTab(body) {
    const f = this.state.filters;
    const scoped = this.getScopedListings();
    const filtered = applyStructuredFilters(scoped, f);
    const withDetailsCount = scoped.filter((l) => l.hasDetail).length;
    const missingDetails = scoped.filter((l) => !l.hasDetail);
    const scan = this.state.scanProgress;
    const llm = this.state.llmState;
    const distinctRooms = Array.from(new Set(scoped.map((l) => l.rooms).filter(Boolean))).sort();
    const previewPlan = this.computeLlmPreview(filtered, f.llmQuery);
    const usage = this.state.apiUsage || {};
    const dailyLimit = Number(this.state.settings.dailyLlmCallLimit ?? 25);

    body.innerHTML = `
      <!-- LLM Natural Language Filter -->
      <div class="er-box">
        <div class="er-box-title">
          <span>✨ LLM Doğal Dil Filtresi</span>
          <span class="er-badge er-badge-green" title="Bugün harcanan LLM API çağrısı">
            API: ${usage.apiCallsToday || 0}${dailyLimit > 0 && this.state.settings.llmProvider !== 'ollama' ? `/${dailyLimit}` : ''}
          </span>
        </div>
        <textarea class="er-textarea" id="er-llm-query" placeholder="Örn: Ankara Çankaya'da en üst kat ve giriş katı olmayan, ara kat, asansörlü, güney cephe, metroya yakın, masrafsız 3+1 daire arıyorum...">${esc(f.llmQuery)}</textarea>
        <div class="er-chips" style="margin: 7px 0;">
          ${PROMPT_PRESETS.map(
            (p, idx) =>
              `<button class="er-chip prompt-preset" data-preset="${idx}">${esc(p.slice(0, 44))}...</button>`
          ).join('')}
        </div>
        <div class="er-row" style="margin-bottom:6px">
          <button class="er-btn er-btn-violet" id="er-run-llm-btn" ${llm.loading || filtered.length === 0 ? 'disabled' : ''}>
            ${esc(this.formatLlmBtnLabel(previewPlan, llm.loading))}
          </button>
          <button class="er-btn" id="er-save-watch-btn" title="Bu arama ve filtreleri takip profili olarak kaydet">
            🔔 Aramayı Takibe Al
          </button>
        </div>
        <div class="er-row" style="justify-content:space-between">
          <span class="er-hint" id="er-llm-preview">💰 Tasarruf planı: ${esc(this.formatLlmPreviewSummary(previewPlan))}</span>
          <button class="er-chip ${this.state.settings.llmOnlyWithDetails ? 'active' : ''}" id="er-toggle-only-det-llm" title="Detayı çekilmemiş ilanları LLM'e gönderme (büyük API tasarrufu)">
            💰 Sadece Detaylılar
          </button>
        </div>
        ${llm.error ? `<div class="er-alert er-alert-error" style="margin-top:8px">${esc(llm.error)}</div>` : ''}
        ${llm.info ? `<div class="er-alert er-alert-success" style="margin-top:8px">${esc(llm.info)}</div>` : ''}
      </div>

      <!-- Hybrid Detail Scanner -->
      <div class="er-box">
        <div class="er-box-title">
          <span>🔍 Hibrit Detay Tarama (En Üst Kat & Açıklama)</span>
          <span class="er-badge ${missingDetails.length === 0 ? 'er-badge-green' : 'er-badge-amber'}">
            ${withDetailsCount}/${scoped.length} detay hazır
          </span>
        </div>
        <div class="er-hint" style="margin-bottom:8px">
          Sahibinden arama listesinde kat sayısı ve açıklama gizlidir. Gezdiğin ilanlar otomatik kaydedilir; eksik olanları güvenli hızda (${((this.state.settings.detailScanDelayMs || 3500) / 1000).toFixed(1)} sn arayla) tarayabilirsin.
        </div>
        <div class="er-row">
          ${
            scan.running
              ? `<button class="er-btn er-btn-danger" id="er-stop-scan-btn">⏹ Taramayı Durdur (${scan.done}/${scan.total})</button>`
              : `<button class="er-btn er-btn-primary" id="er-start-scan-btn" ${missingDetails.length === 0 ? 'disabled' : ''}>
                  ▶ Eksik Detayları Tara (${Math.min(missingDetails.length, this.state.settings.detailScanBatchSize || 10)})
                </button>
                <button class="er-btn" id="er-start-tab-scan-btn" ${missingDetails.length === 0 ? 'disabled' : ''} title="Arka planda tek bir gerçek sekme açıp okuyarak Sahibinden fetch engeline takılmaz">
                  🗂️ Sekmede Tara
                </button>`
          }
          <select class="er-select" id="er-scope-select" style="width:auto">
            <option value="page" ${f.scope === 'page' ? 'selected' : ''}>Bu Sayfa (${this.state.currentPageIds.size})</option>
            <option value="all" ${f.scope === 'all' ? 'selected' : ''}>Tüm Havuz (${this.state.enrichedListings.length})</option>
          </select>
        </div>
        ${
          scan.running || scan.statusText
            ? `<div class="er-hint" style="margin-top:6px">${esc(scan.statusText)}</div>
               ${
                 scan.total > 0
                   ? `<div class="er-progress-wrap"><div class="er-progress-bar" style="width:${Math.round((scan.done / scan.total) * 100)}%"></div></div>`
                   : ''
               }`
            : ''
        }
        ${scan.warning ? `<div class="er-alert er-alert-warn" style="margin-top:8px">${esc(scan.warning)}</div>` : ''}
      </div>

      <!-- Instant Structured Filters -->
      <div class="er-box">
        <div class="er-box-title">
          <span>⚡ Anlık Akıllı Filtreler (Ücretsiz / API Gerektirmez)</span>
          <span class="er-badge er-badge-blue">${filtered.length} sonuç</span>
        </div>
        <div class="er-chips" style="margin-bottom:8px">
          <button class="er-chip ${f.excludeTopFloor ? 'active' : ''}" data-toggle="excludeTopFloor">🚫 En Üst Katı Gizle</button>
          <button class="er-chip ${f.excludePossibleTopFloor ? 'active' : ''}" data-toggle="excludePossibleTopFloor">❓ Şüpheli Son Kat (N-1/N)</button>
          <button class="er-chip ${f.excludeGroundFloor ? 'active' : ''}" data-toggle="excludeGroundFloor">⬇️ Giriş / Bodrum Gizle</button>
          <button class="er-chip ${f.hideHighRedFlags ? 'active' : ''}" data-toggle="hideHighRedFlags">🚩 Yüksek Riskli Gizle</button>
          <button class="er-chip ${f.onlyDeals ? 'active' : ''}" data-toggle="onlyDeals">🔥 Sadece Fırsatlar</button>
          <button class="er-chip ${f.onlyWithDetails ? 'active' : ''}" data-toggle="onlyWithDetails">📄 Detayı Olanlar</button>
          <button class="er-chip ${f.onlyFavorites ? 'active' : ''}" data-toggle="onlyFavorites">★ Favoriler</button>
          <button class="er-chip ${f.onlyLlmMatches ? 'active' : ''}" data-toggle="onlyLlmMatches">✨ LLM Uyanlar</button>
        </div>
        <div class="er-grid-4">
          <input class="er-input" id="er-f-maxprice" type="number" placeholder="Max Fiyat" value="${f.maxPrice || ''}" />
          <input class="er-input" id="er-f-minsqm" type="number" placeholder="Min m²" value="${f.minSqm || ''}" />
          <select class="er-select" id="er-f-rooms">
            <option value="all">Oda: Tümü</option>
            ${distinctRooms.map((r) => `<option value="${esc(r)}" ${f.rooms === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          </select>
          <select class="er-select" id="er-f-sort">
            <option value="smart" ${f.sortBy === 'smart' ? 'selected' : ''}>Akıllı Skor</option>
            <option value="llm" ${f.sortBy === 'llm' ? 'selected' : ''}>LLM Skoru</option>
            <option value="pps_asc" ${f.sortBy === 'pps_asc' ? 'selected' : ''}>TL/m² Artan</option>
            <option value="price_asc" ${f.sortBy === 'price_asc' ? 'selected' : ''}>Fiyat Artan</option>
            <option value="price_desc" ${f.sortBy === 'price_desc' ? 'selected' : ''}>Fiyat Azalan</option>
          </select>
        </div>
        <input class="er-input" id="er-f-text" style="margin-top:8px" placeholder="Metin içi hızlı ara (örn: güney, metro, kombi, site...)" value="${esc(f.textQuery)}" />
      </div>

      <!-- Listing Cards -->
      <div class="er-listing-list">
        ${
          filtered.length === 0
            ? `<div class="er-empty">
                Mevcut filtrelere uyan ilan bulunamadı.<br/>
                Sahibinden.com'da bir arama sayfası açtığınızda ilanlar otomatik buraya düşer.
              </div>`
            : filtered.slice(0, 60).map((item) => this.renderListingCardHtml(item)).join('')
        }
      </div>
    `;

    // Bind events
    const llmQueryEl = body.querySelector('#er-llm-query');
    const runLlmBtn = body.querySelector('#er-run-llm-btn');
    const previewEl = body.querySelector('#er-llm-preview');

    const updateLivePreview = () => {
      const nextPlan = this.computeLlmPreview(filtered, this.state.filters.llmQuery);
      if (runLlmBtn && !llm.loading) {
        runLlmBtn.textContent = this.formatLlmBtnLabel(nextPlan, false);
      }
      if (previewEl) {
        previewEl.textContent = `💰 Tasarruf planı: ${this.formatLlmPreviewSummary(nextPlan)}`;
      }
    };

    llmQueryEl?.addEventListener('input', (e) => {
      this.state.filters.llmQuery = e.target.value;
      updateLivePreview();
    });

    body.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-preset'));
        this.state.filters.llmQuery = PROMPT_PRESETS[idx] || '';
        if (llmQueryEl) llmQueryEl.value = this.state.filters.llmQuery;
        updateLivePreview();
      });
    });

    body.querySelector('#er-toggle-only-det-llm')?.addEventListener('click', () => {
      this.handlers.onSaveSettings?.({ llmOnlyWithDetails: !this.state.settings.llmOnlyWithDetails });
    });

    body.querySelector('#er-run-llm-btn')?.addEventListener('click', () => {
      const ids = filtered.map((l) => l.id);
      this.handlers.onRunLlmFilter?.(this.state.filters.llmQuery, ids);
    });

    body.querySelector('#er-save-watch-btn')?.addEventListener('click', () => {
      this.handlers.onSaveCurrentSearchProfile?.(this.state.filters);
    });

    body.querySelector('#er-start-scan-btn')?.addEventListener('click', () => {
      const batch = missingDetails.slice(0, this.state.settings.detailScanBatchSize || 10).map((l) => l.id);
      this.handlers.onScanDetails?.(batch);
    });
    body.querySelector('#er-start-tab-scan-btn')?.addEventListener('click', () => {
      const batch = missingDetails.slice(0, this.state.settings.detailScanBatchSize || 10).map((l) => l.id);
      this.handlers.onScanDetails?.(batch, 'tab');
    });
    body.querySelector('#er-stop-scan-btn')?.addEventListener('click', () => {
      this.handlers.onStopScan?.();
    });

    body.querySelector('#er-scope-select')?.addEventListener('change', (e) => {
      this.state.filters.scope = e.target.value;
      this.renderChrome();
      this.renderBody();
    });

    body.querySelectorAll('[data-toggle]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.getAttribute('data-toggle');
        this.state.filters[key] = !this.state.filters[key];
        this.handlers.onFilterChange?.(this.state.filters);
        this.renderBody();
      });
    });

    const bindNumericFilter = (sel, key) => {
      body.querySelector(sel)?.addEventListener('change', (e) => {
        const v = Number(e.target.value);
        this.state.filters[key] = Number.isFinite(v) && v > 0 ? v : null;
        this.renderBody();
      });
    };
    bindNumericFilter('#er-f-maxprice', 'maxPrice');
    bindNumericFilter('#er-f-minsqm', 'minSqm');

    body.querySelector('#er-f-rooms')?.addEventListener('change', (e) => {
      this.state.filters.rooms = e.target.value;
      this.renderBody();
    });
    body.querySelector('#er-f-sort')?.addEventListener('change', (e) => {
      this.state.filters.sortBy = e.target.value;
      this.renderBody();
    });
    body.querySelector('#er-f-text')?.addEventListener('change', (e) => {
      this.state.filters.textQuery = e.target.value;
      this.renderBody();
    });

    // Card button listeners
    body.querySelectorAll('[data-fetch-detail]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onFetchSingleDetail?.(btn.getAttribute('data-fetch-detail'));
      });
    });
    body.querySelectorAll('[data-fav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onToggleFavorite?.(btn.getAttribute('data-fav'));
      });
    });
    body.querySelectorAll('[data-compare]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-compare');
        if (this.compareIds.has(id)) this.compareIds.delete(id);
        else if (this.compareIds.size < 5) this.compareIds.add(id);
        else this.showToast({ title: 'En fazla 5 ilan karşılaştırılabilir', variant: 'warn' });
        this.renderChrome();
        this.renderBody();
      });
    });
  }

  renderListingCardHtml(item) {
    const floor = item.analysis?.floor || {};
    const market = item.analysis?.market || {};
    const redFlags = item.analysis?.redFlags || [];
    const greenFlags = item.analysis?.greenFlags || [];
    const llm = item.llmAnalysis;

    let floorBadgeClass = 'er-badge-muted';
    if (floor.isTopFloor === 'yes') floorBadgeClass = 'er-badge-rose';
    else if (floor.isTopFloor === 'possible' || floor.isGroundOrBasement === 'yes') floorBadgeClass = 'er-badge-amber';
    else if (floor.isMiddleFloor === 'yes') floorBadgeClass = 'er-badge-green';

    let dealBadgeClass = 'er-badge-muted';
    if (market.dealBadge === 'firsat' || market.dealBadge === 'uygun') dealBadgeClass = 'er-badge-green';
    else if (market.dealBadge === 'pahali') dealBadgeClass = 'er-badge-rose';

    const cardExtra = floor.isTopFloor === 'yes' ? 'top-floor' : market.dealBadge === 'firsat' ? 'good-deal' : '';
    const isCompared = this.compareIds.has(item.id);

    return `
      <article class="er-card ${cardExtra}">
        <div class="er-card-top">
          ${item.thumbnail ? `<img class="er-thumb" src="${esc(item.thumbnail)}" alt="" loading="lazy" />` : ''}
          <div class="er-card-main">
            <a class="er-card-title" href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.title || 'İsimsiz İlan')}</a>
            <div class="er-card-meta">
              ${esc(item.locationText || '')}
              ${item.rooms ? ` • ${esc(item.rooms)}` : ''}
              ${market.sqmUsed ? ` • ${market.sqmUsed} m² (${market.sqmType})` : ''}
              ${item.buildingAge ? ` • ${esc(item.buildingAge)} yaş` : ''}
            </div>
          </div>
        </div>

        <div class="er-price-row">
          <div>
            <span class="er-price">${esc(item.priceText || formatTRY(item.priceNum, item.currency))}</span>
            ${market.pricePerSqm ? `<span class="er-pps"> (${market.pricePerSqm.toLocaleString('tr-TR')} TL/m²)</span>` : ''}
          </div>
          <div class="er-row" style="gap:4px">
            <span class="er-badge ${floorBadgeClass}" title="${esc(floor.reason || '')}">${esc(floor.label || 'Detay Gerekli')}</span>
            ${market.dealLabel ? `<span class="er-badge ${dealBadgeClass}" title="${esc(market.benchmarkScope)} medyan: ${market.benchmarkMedian?.toLocaleString('tr-TR')} TL/m²">${esc(market.dealLabel)}</span>` : ''}
            <span class="er-badge er-badge-blue" title="Fırsat & Kalite Skoru">Skor ${market.opportunityScore ?? '-'}</span>
          </div>
        </div>

        ${
          redFlags.length > 0 || greenFlags.length > 0
            ? `<div class="er-chips">
                ${redFlags.map((r) => `<span class="er-badge ${r.severity === 'high' ? 'er-badge-rose' : 'er-badge-amber'}" title="${esc(r.detail)}">🚩 ${esc(r.label)}</span>`).join('')}
                ${greenFlags.slice(0, 4).map((g) => `<span class="er-badge er-badge-green">✓ ${esc(g.label)}</span>`).join('')}
              </div>`
            : ''
        }

        ${
          llm
            ? `<div class="er-llm-box">
                <div class="er-llm-head">
                  <span>✨ LLM Değerlendirmesi ${llm.match ? '• UYUMLU' : '• UYUMSUZ'}</span>
                  <span>%${llm.score} • En Üst Kat: ${esc(llm.topFloorVerdict)}</span>
                </div>
                <div>${esc(llm.summary)}</div>
                ${
                  llm.hiddenRisks?.length
                    ? `<div style="margin-top:4px;color:var(--rose)"><strong>Gizli Risk:</strong> ${esc(llm.hiddenRisks.join(' • '))}</div>`
                    : ''
                }
              </div>`
            : ''
        }

        <div class="er-card-actions">
          <div class="er-row" style="gap:5px">
            <a class="er-btn er-btn-sm" href="${esc(item.url)}" target="_blank" rel="noopener">↗ İlanı Aç</a>
            ${
              !item.hasDetail
                ? `<button class="er-btn er-btn-sm er-btn-primary" data-fetch-detail="${esc(item.id)}">🔍 Detay Çek</button>`
                : `<span class="er-badge er-badge-muted">✓ Detaylı</span>`
            }
          </div>
          <div class="er-row" style="gap:5px">
            <button class="er-btn er-btn-sm ${isCompared ? 'er-btn-violet' : ''}" data-compare="${esc(item.id)}">
              ${isCompared ? '✓ Kıyasla' : '⚖️ Kıyasla'}
            </button>
            <button class="er-btn er-btn-sm ${item.isFavorite ? 'er-btn-primary' : ''}" data-fav="${esc(item.id)}" title="Favorilere ekle (benzer ilan önerilerini güçlendirir)">
              ${item.isFavorite ? '★' : '☆'}
            </button>
          </div>
        </div>
      </article>
    `;
  }

  renderRegionTab(body) {
    const loc = this.state.regionInput;
    const rs = this.state.regionState;
    const data = rs.data;

    body.innerHTML = `
      <div class="er-box">
        <div class="er-box-title">
          <span>📍 Bölge & Semt Raporu</span>
          <span class="er-badge er-badge-blue">OSM + Piyasa + LLM</span>
        </div>
        <div class="er-grid-3" style="margin-bottom:8px">
          <input class="er-input" id="er-reg-city" placeholder="İl (örn: Ankara)" value="${esc(loc.city)}" />
          <input class="er-input" id="er-reg-district" placeholder="İlçe (örn: Çankaya)" value="${esc(loc.district)}" />
          <input class="er-input" id="er-reg-neigh" placeholder="Mahalle (opsiyonel)" value="${esc(loc.neighborhood)}" />
        </div>
        <input class="er-input" id="er-reg-note" style="margin-bottom:8px" placeholder="Özel odak (örn: çocuklu aile, metro ulaşımı, kira getirisi...)" value="${esc(loc.userQuery)}" />
        <div class="er-row">
          <button class="er-btn er-btn-primary" id="er-gen-region-btn" ${rs.loading ? 'disabled' : ''}>
            ${rs.loading ? '⏳ Rapor Hazırlanıyor...' : '📊 Bölge Raporu Oluştur'}
          </button>
          ${
            data
              ? `<button class="er-btn" id="er-refresh-region-btn" ${rs.loading ? 'disabled' : ''}>↻ Yenile</button>`
              : ''
          }
        </div>
        ${rs.error ? `<div class="er-alert er-alert-error" style="margin-top:8px">${esc(rs.error)}</div>` : ''}
      </div>

      ${data ? this.renderRegionResultHtml(data) : `<div class="er-empty">Aradığınız il / ilçe / mahalleyi seçip <strong>Bölge Raporu Oluştur</strong>'a basın.<br/>Taranan ilanların m² fiyat istatistikleri, OpenStreetMap ulaşım/okul/hastane/park verisi ve LLM semt yorumu tek raporda birleşir.</div>`}
    `;

    const syncInputs = () => {
      this.state.regionInput = {
        city: body.querySelector('#er-reg-city')?.value.trim() || '',
        district: body.querySelector('#er-reg-district')?.value.trim() || '',
        neighborhood: body.querySelector('#er-reg-neigh')?.value.trim() || '',
        userQuery: body.querySelector('#er-reg-note')?.value.trim() || ''
      };
    };

    body.querySelector('#er-gen-region-btn')?.addEventListener('click', () => {
      syncInputs();
      this.handlers.onGenerateRegionReport?.({ ...this.state.regionInput, forceRefresh: false });
    });
    body.querySelector('#er-refresh-region-btn')?.addEventListener('click', () => {
      syncInputs();
      this.handlers.onGenerateRegionReport?.({ ...this.state.regionInput, forceRefresh: true });
    });
  }

  renderRegionResultHtml(data) {
    const ms = data.marketStats || {};
    const osm = data.osmData;
    const llm = data.llmReport;
    const maxPps = Math.max(...(ms.neighborhoodBreakdown || []).map((n) => n.medianPricePerSqm || 0), 1);

    const poiItems = osm?.ok
      ? [
          { icon: '🚇', label: 'Metro / Raylı', data: osm.summary.rail },
          { icon: '🚌', label: 'Otobüs Durağı', data: osm.summary.bus },
          { icon: '🏫', label: 'Okul / Eğitim', data: osm.summary.school },
          { icon: '🏥', label: 'Hastane / Sağlık', data: osm.summary.health },
          { icon: '🌳', label: 'Park / Yeşil', data: osm.summary.park },
          { icon: '🛒', label: 'Market / AVM', data: osm.summary.market }
        ]
      : [];

    return `
      <!-- Market KPIs -->
      <div class="er-box">
        <div class="er-box-title">
          <span>💰 Piyasa Özeti — ${esc(data.locationLabel)}</span>
          <span class="er-badge er-badge-muted">${ms.totalListings || 0} ilan</span>
        </div>
        <div class="er-grid-2">
          <div class="er-kpi">
            <div class="er-kpi-val">${ms.medianPrice ? esc(formatTRY(ms.medianPrice)) : '-'}</div>
            <div class="er-kpi-lbl">Medyan Fiyat</div>
          </div>
          <div class="er-kpi">
            <div class="er-kpi-val">${ms.medianPricePerSqm ? `${ms.medianPricePerSqm.toLocaleString('tr-TR')} TL/m²` : '-'}</div>
            <div class="er-kpi-lbl">Medyan m² Birim Fiyat</div>
          </div>
          <div class="er-kpi">
            <div class="er-kpi-val">${ms.topFloorRate !== null && ms.topFloorRate !== undefined ? `%${ms.topFloorRate}` : 'Detay Gerekli'}</div>
            <div class="er-kpi-lbl">En Üst Kat Oranı (${ms.topFloorCount || 0}/${ms.floorKnownCount || 0})</div>
          </div>
          <div class="er-kpi">
            <div class="er-kpi-val">%${ms.redFlagRate ?? 0}</div>
            <div class="er-kpi-lbl">Kırmızı Bayrak Oranı</div>
          </div>
        </div>

        ${
          ms.neighborhoodBreakdown?.length > 0
            ? `<div style="margin-top:12px">
                <div class="er-label" style="margin-bottom:6px">Mahalle Bazlı Medyan TL/m²</div>
                ${ms.neighborhoodBreakdown
                  .map(
                    (n) => `
                  <div class="er-bar-row">
                    <div class="er-bar-label">
                      <span>${esc(n.name)} (${n.count})</span>
                      <strong>${n.medianPricePerSqm ? `${n.medianPricePerSqm.toLocaleString('tr-TR')} TL/m²` : '-'}</strong>
                    </div>
                    <div class="er-bar-track">
                      <div class="er-bar-fill" style="width:${Math.max(8, Math.round((n.medianPricePerSqm / maxPps) * 100))}%"></div>
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>

      <!-- OpenStreetMap POI Section -->
      <div class="er-box">
        <div class="er-box-title">
          <span>🗺️ OpenStreetMap Çevre Analizi (1.5 km Çap)</span>
          ${osm?.ok ? `<span class="er-badge er-badge-green">Yaşam Skoru: ${osm.livabilityScore}/100</span>` : ''}
        </div>
        ${
          osm?.ok
            ? `<div class="er-grid-2">
                ${poiItems
                  .map(
                    (p) => `
                  <div class="er-kpi">
                    <div class="er-kpi-val">${p.icon} ${p.data.count}</div>
                    <div class="er-kpi-lbl">${esc(p.label)}</div>
                    ${
                      p.data.nearest?.length
                        ? `<div class="er-hint" style="margin-top:4px">${p.data.nearest
                            .slice(0, 2)
                            .map((x) => `${esc(x.name)} (${x.distanceMeters}m)`)
                            .join(', ')}</div>`
                        : ''
                    }
                  </div>`
                  )
                  .join('')}
              </div>`
            : `<div class="er-alert er-alert-warn">${esc(osm?.error || 'Çevre verisi alınamadı.')}</div>`
        }
      </div>

      <!-- LLM Qualitative Region Report -->
      ${
        llm
          ? `<div class="er-box">
              <div class="er-box-title">
                <span>✨ ${esc(llm.headline)}</span>
                <div class="er-row" style="gap:4px">
                  ${data.llmFromCache ? `<span class="er-badge er-badge-green">⚡ Önbellek (0 API)</span>` : ''}
                  <span class="er-badge er-badge-violet">${llm.overallScore}/100</span>
                </div>
              </div>
              <p style="font-size:12.5px;line-height:1.5;margin:0 0 8px">${esc(llm.profileSummary)}</p>
              ${llm.targetAudience ? `<div class="er-alert er-alert-info" style="margin-bottom:8px"><strong>Kimler İçin Uygun:</strong> ${esc(llm.targetAudience)}</div>` : ''}
              ${llm.transportAnalysis ? `<div style="margin-bottom:8px;font-size:12px;line-height:1.5"><strong>🚇 Ulaşım:</strong> ${esc(llm.transportAnalysis)}</div>` : ''}
              ${llm.marketAnalysis ? `<div style="margin-bottom:8px;font-size:12px;line-height:1.5"><strong>📈 Piyasa & Değer:</strong> ${esc(llm.marketAnalysis)}</div>` : ''}
              <div class="er-grid-2" style="margin-top:8px">
                <div>
                  <div class="er-label" style="color:var(--accent)">✓ Artılar</div>
                  <ul class="er-list-ul">${(llm.pros || []).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
                </div>
                <div>
                  <div class="er-label" style="color:var(--rose)">⚠ Eksiler</div>
                  <ul class="er-list-ul">${(llm.cons || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
                </div>
              </div>
              ${
                llm.buyerTips?.length
                  ? `<div style="margin-top:10px">
                      <div class="er-label" style="color:var(--amber)">💡 Bu Bölgede Ev Bakarken İpuçları</div>
                      <ul class="er-list-ul">${llm.buyerTips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
                    </div>`
                  : ''
              }
            </div>`
          : data.llmError
            ? `<div class="er-alert er-alert-warn">LLM Yorumu: ${esc(data.llmError)}</div>`
            : `<div class="er-alert er-alert-info">Ayarlar'dan bir LLM (Gemini / OpenAI / Ollama) bağladığınızda burada uzman semt yaşam ve yatırım analizi de görünür.</div>`
      }
    `;
  }

  renderNotificationsTab(body) {
    const notifs = this.state.notifications || [];
    const profiles = this.state.profiles || [];
    const ws = this.state.watcherState;
    const unread = this.getUnreadCount();

    body.innerHTML = `
      <div class="er-box">
        <div class="er-box-title">
          <span>🔔 Benzer Yeni İlan Takibi</span>
          <span class="er-badge ${this.state.settings.autoCheckOnVisit ? 'er-badge-green' : 'er-badge-muted'}">
            ${this.state.settings.autoCheckOnVisit ? 'Siteye Girişte Aktif' : 'Manuel Mod'}
          </span>
        </div>
        <div class="er-hint" style="margin-bottom:8px">
          Sahibinden.com'a her girdiğinde, son aramalarına ve favori ilanlarına benzeyen yeni düşen ilanları otomatik kontrol edip bildirim düşürür.
        </div>
        <div class="er-row">
          <button class="er-btn er-btn-primary" id="er-check-now-btn" ${ws.checking || profiles.length === 0 ? 'disabled' : ''}>
            ${ws.checking ? '⏳ Benzer İlanlar Aranıyor...' : '🔍 Şimdi Benzer İlan Ara'}
          </button>
          <button class="er-btn" id="er-pin-current-btn">📌 Bu Aramayı Takibe Al</button>
          ${unread > 0 ? `<button class="er-btn er-btn-sm" id="er-mark-all-read">✓ Tümünü Okundu Yap</button>` : ''}
        </div>
        ${ws.statusText ? `<div class="er-alert er-alert-info" style="margin-top:8px">${esc(ws.statusText)}</div>` : ''}
      </div>

      <!-- Notifications List -->
      <div class="er-box">
        <div class="er-box-title">
          <span>✨ Yeni Benzer İlan Bildirimleri (${notifs.length})</span>
          ${notifs.length > 0 ? `<button class="er-btn er-btn-sm" id="er-clear-notifs">Temizle</button>` : ''}
        </div>
        ${
          notifs.length === 0
            ? `<div class="er-empty">Henüz yeni benzer ilan bildirimi yok.<br/>Bir arama yaptığında profil otomatik kaydolur; siteye sonraki girişlerinde benzer yeni ilanlar buraya ve bildirim olarak düşer.</div>`
            : `<div class="er-listing-list">
                ${notifs
                  .map(
                    (n) => `
                  <div class="er-card ${n.read ? '' : 'good-deal'}">
                    <div class="er-price-row">
                      <span class="er-badge er-badge-green">%${n.similarityScore} Benzer ${n.read ? '' : '• YENİ'}</span>
                      <span class="er-hint">${esc(relativeTimeTr(n.foundAt))}</span>
                    </div>
                    <a class="er-card-title" href="${esc(n.url)}" target="_blank" rel="noopener" data-open-notif="${esc(n.listingId)}">${esc(n.title || 'İlan')}</a>
                    <div class="er-card-meta">
                      <strong>${esc(n.priceText || '')}</strong>
                      ${n.rooms ? ` • ${esc(n.rooms)}` : ''}
                      ${n.sqm ? ` • ${n.sqm} m²` : ''}
                      ${n.locationText ? ` • ${esc(n.locationText)}` : ''}
                    </div>
                    <div class="er-hint">Profil: ${esc(n.profileName || '')}</div>
                    ${
                      n.matchedReasons?.length
                        ? `<div class="er-chips">${n.matchedReasons.map((r) => `<span class="er-badge er-badge-blue">${esc(r)}</span>`).join('')}</div>`
                        : ''
                    }
                    ${n.llmSummary ? `<div class="er-llm-box">${esc(n.llmSummary)}</div>` : ''}
                    <div class="er-card-actions">
                      <a class="er-btn er-btn-sm er-btn-primary" href="${esc(n.url)}" target="_blank" rel="noopener" data-open-notif="${esc(n.listingId)}">↗ İlanı Aç</a>
                      ${!n.read ? `<button class="er-btn er-btn-sm" data-read-notif="${esc(n.listingId)}">Görüldü</button>` : `<span class="er-hint">Okundu</span>`}
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      </div>

      <!-- Watched Search Profiles -->
      <div class="er-box">
        <div class="er-box-title">
          <span>🎯 Son Aramalarım & Takip Profilleri (${profiles.length})</span>
        </div>
        ${
          profiles.length === 0
            ? `<div class="er-hint">Henüz kayıtlı arama profili yok. Sahibinden.com'da bir arama sayfası açtığınızda otomatik eklenir.</div>`
            : `<div class="er-listing-list">
                ${profiles
                  .map(
                    (p) => `
                  <div class="er-card">
                    <div class="er-price-row">
                      <strong style="font-size:12.5px;color:var(--text-strong)">${p.pinned ? '📌 ' : ''}${esc(p.name)}</strong>
                      <span class="er-badge ${p.autoWatch ? 'er-badge-green' : 'er-badge-muted'}">${p.autoWatch ? 'İzleniyor' : 'Duraklatıldı'}</span>
                    </div>
                    <div class="er-card-meta">
                      ${p.priceMax ? `Max ${esc(formatTRY(p.priceMax))} • ` : p.targetMedianPrice ? `Hedef ~${esc(formatTRY(p.targetMedianPrice))} • ` : ''}
                      ${p.excludeTopFloor ? 'En üst kat hariç • ' : ''}
                      Son kontrol: ${esc(relativeTimeTr(p.lastCheckedAt))}
                    </div>
                    ${p.customPrompt ? `<div class="er-hint">Kriter: "${esc(p.customPrompt.slice(0, 90))}"</div>` : ''}
                    <div class="er-card-actions">
                      <div class="er-row" style="gap:5px">
                        <button class="er-btn er-btn-sm" data-toggle-prof="${esc(p.id)}" data-watch="${p.autoWatch ? '0' : '1'}">
                          ${p.autoWatch ? '⏸ Duraklat' : '▶ İzle'}
                        </button>
                        <button class="er-btn er-btn-sm" data-pin-prof="${esc(p.id)}">${p.pinned ? 'Sabiti Kaldır' : '📌 Sabitle'}</button>
                      </div>
                      <button class="er-btn er-btn-sm er-btn-danger" data-del-prof="${esc(p.id)}">Sil</button>
                    </div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      </div>
    `;

    body.querySelector('#er-check-now-btn')?.addEventListener('click', () => {
      this.handlers.onRunSimilarCheckNow?.();
    });
    body.querySelector('#er-pin-current-btn')?.addEventListener('click', () => {
      this.handlers.onSaveCurrentSearchProfile?.(this.state.filters, true);
    });
    body.querySelector('#er-mark-all-read')?.addEventListener('click', () => {
      this.handlers.onMarkAllRead?.();
    });
    body.querySelector('#er-clear-notifs')?.addEventListener('click', () => {
      this.handlers.onClearNotifications?.();
    });

    body.querySelectorAll('[data-open-notif], [data-read-notif]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-open-notif') || el.getAttribute('data-read-notif');
        this.handlers.onMarkNotificationRead?.(id);
      });
    });
    body.querySelectorAll('[data-toggle-prof]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onToggleProfileWatch?.(
          btn.getAttribute('data-toggle-prof'),
          btn.getAttribute('data-watch') === '1'
        );
      });
    });
    body.querySelectorAll('[data-pin-prof]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onPinProfile?.(btn.getAttribute('data-pin-prof'));
      });
    });
    body.querySelectorAll('[data-del-prof]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.handlers.onDeleteProfile?.(btn.getAttribute('data-del-prof'));
      });
    });
  }

  renderCompareTab(body) {
    const selected = this.state.enrichedListings.filter((l) => this.compareIds.has(l.id));
    const cs = this.state.compareState;

    if (selected.length < 2) {
      body.innerHTML = `
        <div class="er-empty">
          <strong>İlan Karşılaştırma</strong><br/><br/>
          İlanlar sekmesinden en az 2 (en fazla 5) ilanda <strong>⚖️ Kıyasla</strong> butonuna basarak yan yana karşılaştırma tablosu ve LLM seçimi oluşturabilirsiniz.<br/><br/>
          Şu an seçili: <strong>${selected.length} ilan</strong>
        </div>
      `;
      return;
    }

    const rows = [
      { label: 'Fiyat', fn: (l) => `<strong>${esc(l.priceText || formatTRY(l.priceNum, l.currency))}</strong>` },
      { label: 'TL / m²', fn: (l) => (l.analysis.market.pricePerSqm ? `${l.analysis.market.pricePerSqm.toLocaleString('tr-TR')} TL` : '-') },
      { label: 'Piyasa Farkı', fn: (l) => esc(l.analysis.market.dealLabel || '-') },
      { label: 'Alan / Oda', fn: (l) => `${l.analysis.market.sqmUsed || '-'} m² • ${esc(l.rooms || '-')}` },
      { label: 'Kat / Üst Kat', fn: (l) => esc(l.analysis.floor.label) },
      { label: 'Bina Yaşı', fn: (l) => esc(l.buildingAge || '-') },
      { label: 'Isıtma', fn: (l) => esc(l.heating || '-') },
      { label: 'Asansör', fn: (l) => esc(l.elevator || '-') },
      { label: 'Kırmızı Bayrak', fn: (l) => (l.analysis.redFlags.length ? l.analysis.redFlags.map((r) => `🚩 ${esc(r.label)}`).join('<br/>') : '✓ Yok') },
      { label: 'Fırsat Skoru', fn: (l) => `<strong>${l.analysis.market.opportunityScore}/100</strong>` }
    ];

    body.innerHTML = `
      <div class="er-box">
        <div class="er-box-title">
          <span>⚖️ Yan Yana Karşılaştırma (${selected.length} İlan)</span>
          <button class="er-btn er-btn-sm" id="er-clear-cmp">Seçimi Temizle</button>
        </div>
        <div class="er-row" style="margin-bottom:10px">
          <button class="er-btn er-btn-violet" id="er-run-cmp-llm" ${cs.loading ? 'disabled' : ''}>
            ${cs.loading ? '⏳ LLM Karşılaştırıyor...' : '✨ Hangisini Seçmeliyim? (LLM Yorumu)'}
          </button>
        </div>
        ${cs.error ? `<div class="er-alert er-alert-error" style="margin-bottom:8px">${esc(cs.error)}</div>` : ''}
        ${
          cs.llmResult
            ? `<div class="er-llm-box" style="margin-bottom:10px">
                <div class="er-llm-head"><span>🏆 LLM Karşılaştırma Kararı</span></div>
                <div>${esc(cs.llmResult.verdict || '')}</div>
                ${
                  cs.llmResult.ranking?.length
                    ? `<ul class="er-list-ul">${cs.llmResult.ranking
                        .map((r) => {
                          const item = selected.find((x) => x.id === String(r.id));
                          return `<li><strong>#${r.rank} ${esc(item?.title?.slice(0, 42) || r.id)}</strong> (${esc(r.bestFor || '')}): ${esc(r.summary || '')}</li>`;
                        })
                        .join('')}</ul>`
                    : ''
                }
              </div>`
            : ''
        }
        <div class="er-table-wrap">
          <table class="er-table">
            <thead>
              <tr>
                <th>Kriter</th>
                ${selected.map((l) => `<th><a href="${esc(l.url)}" target="_blank" style="color:var(--accent);text-decoration:none">${esc((l.title || '').slice(0, 32))}...</a></th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (r) => `<tr><th>${r.label}</th>${selected.map((l) => `<td>${r.fn(l)}</td>`).join('')}</tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    body.querySelector('#er-clear-cmp')?.addEventListener('click', () => {
      this.compareIds.clear();
      this.state.compareState.llmResult = null;
      this.renderChrome();
      this.renderBody();
    });
    body.querySelector('#er-run-cmp-llm')?.addEventListener('click', () => {
      this.handlers.onCompareLlm?.(
        selected.map((l) => l.id),
        this.state.filters.llmQuery
      );
    });
  }

  renderSettingsTab(body) {
    const s = this.state.settings || {};
    const st = this.state.settingsStatus || {};

    body.innerHTML = `
      <div class="er-box">
        <div class="er-box-title"><span>🤖 LLM (Yapay Zeka) Ayarları</span></div>

        <div class="er-field">
          <label class="er-label">LLM Sağlayıcı</label>
          <select class="er-select" id="er-s-provider">
            <option value="gemini" ${s.llmProvider === 'gemini' ? 'selected' : ''}>Google Gemini API (Önerilen)</option>
            <option value="openai" ${s.llmProvider === 'openai' ? 'selected' : ''}>OpenAI / Uyumlu API (OpenRouter, Groq vb.)</option>
            <option value="ollama" ${s.llmProvider === 'ollama' ? 'selected' : ''}>Ollama (Yerel / Ücretsiz)</option>
            <option value="none" ${s.llmProvider === 'none' ? 'selected' : ''}>Sadece Kural Tabanlı (LLM Kapalı)</option>
          </select>
        </div>

        <div id="er-prov-gemini" style="display:${s.llmProvider === 'gemini' ? 'block' : 'none'}">
          <div class="er-field">
            <label class="er-label">Gemini API Anahtarı (Google AI Studio)</label>
            <input class="er-input" type="password" id="er-s-gemini-key" placeholder="AIza..." value="${esc(s.geminiApiKey || '')}" />
          </div>
          <div class="er-field">
            <label class="er-label">Gemini Modeli</label>
            <div class="er-row">
              <input class="er-input" style="flex:1" id="er-s-gemini-model" list="er-gemini-models" value="${esc(s.geminiModel || 'gemini-3.5-flash-lite')}" />
              <button class="er-btn er-btn-sm" id="er-fetch-gemini-btn">Modelleri Getir</button>
            </div>
            <datalist id="er-gemini-models">
              ${[...new Set([...(st.geminiModels || []), ...PROVIDER_PRESETS.gemini.models])].map((m) => `<option value="${esc(m)}">`).join('')}
            </datalist>
            <div class="er-hint">Önerilen: <code>gemini-3.5-flash-lite</code> veya <code>gemini-3.5-flash</code>. Hesabınızda açık modelleri görmek için "Modelleri Getir"e tıklayın.</div>
          </div>
        </div>

        <div id="er-prov-openai" style="display:${s.llmProvider === 'openai' ? 'block' : 'none'}">
          <div class="er-field">
            <label class="er-label">API Anahtarı</label>
            <input class="er-input" type="password" id="er-s-openai-key" placeholder="sk-..." value="${esc(s.openaiApiKey || '')}" />
          </div>
          <div class="er-field">
            <label class="er-label">Base URL</label>
            <input class="er-input" id="er-s-openai-url" value="${esc(s.openaiBaseUrl || 'https://api.openai.com/v1')}" />
          </div>
          <div class="er-field">
            <label class="er-label">Model</label>
            <input class="er-input" id="er-s-openai-model" list="er-openai-models" value="${esc(s.openaiModel || 'gpt-4o-mini')}" />
            <datalist id="er-openai-models">
              ${PROVIDER_PRESETS.openai.models.map((m) => `<option value="${m}">`).join('')}
            </datalist>
          </div>
        </div>

        <div id="er-prov-ollama" style="display:${s.llmProvider === 'ollama' ? 'block' : 'none'}">
          <div class="er-field">
            <label class="er-label">Ollama Adresi</label>
            <input class="er-input" id="er-s-ollama-url" value="${esc(s.ollamaBaseUrl || 'http://localhost:11434')}" />
          </div>
          <div class="er-field">
            <label class="er-label">Yerel Model</label>
            <div class="er-row">
              <input class="er-input" style="flex:1" id="er-s-ollama-model" list="er-ollama-models" value="${esc(s.ollamaModel || 'qwen2.5:7b')}" />
              <button class="er-btn er-btn-sm" id="er-fetch-ollama-btn">Modelleri Getir</button>
            </div>
            <datalist id="er-ollama-models">
              ${[...new Set([...(st.ollamaModels || []), ...PROVIDER_PRESETS.ollama.models])].map((m) => `<option value="${esc(m)}">`).join('')}
            </datalist>
            <div class="er-hint">403 CORS hatası alırsanız PowerShell'de <code>setx OLLAMA_ORIGINS "*"</code> çalıştırıp Ollama'yı yeniden başlatın.</div>
          </div>
        </div>

        <div class="er-row" style="margin-top:8px">
          <button class="er-btn er-btn-primary" id="er-save-settings-btn">💾 Ayarları Kaydet</button>
          <button class="er-btn" id="er-test-llm-btn">🔌 Bağlantıyı Test Et</button>
        </div>
        ${st.text ? `<div class="er-alert er-alert-${st.type || 'info'}" style="margin-top:8px">${esc(st.text)}</div>` : ''}
      </div>

      <div class="er-box">
        <div class="er-box-title">
          <span>💰 API Tasarruf & Kota Kontrolü</span>
          <span class="er-badge er-badge-green">Bugün: ${(this.state.apiUsage?.apiCallsToday || 0)}${Number(s.dailyLlmCallLimit ?? 25) > 0 ? `/${s.dailyLlmCallLimit ?? 25}` : ''}</span>
        </div>
        <div class="er-grid-3" style="margin-bottom:10px">
          <div class="er-kpi">
            <div class="er-kpi-val">${this.state.apiUsage?.apiCallsToday || 0}</div>
            <div class="er-kpi-lbl">Bugün API Çağrısı</div>
          </div>
          <div class="er-kpi">
            <div class="er-kpi-val" style="color:var(--accent)">${this.state.apiUsage?.cacheHitsToday || 0}</div>
            <div class="er-kpi-lbl">Önbellek Tasarrufu</div>
          </div>
          <div class="er-kpi">
            <div class="er-kpi-val" style="color:var(--blue)">${this.state.apiUsage?.ruleSavedToday || 0}</div>
            <div class="er-kpi-lbl">Kural Ön Eleme</div>
          </div>
        </div>

        <div class="er-grid-2">
          <div class="er-field">
            <label class="er-label">Günlük API Çağrı Limiti (0 = limitsiz)</label>
            <input class="er-input" type="number" min="0" max="500" id="er-s-daily-limit" value="${s.dailyLlmCallLimit ?? 25}" />
          </div>
          <div class="er-field">
            <label class="er-label">Tek Çağrıda Maks. İlan (Batch)</label>
            <input class="er-input" type="number" min="10" max="40" id="er-s-batch-size" value="${s.llmBatchSize || 25}" />
          </div>
          <div class="er-field">
            <label class="er-label">Tek Tıklamada Maks. İlan</label>
            <input class="er-input" type="number" min="5" max="60" id="er-s-max-run" value="${s.maxListingsPerLlmRun || 20}" />
          </div>
          <div class="er-field">
            <label class="er-label">İstekler Arası Bekleme (sn)</label>
            <input class="er-input" type="number" min="0" max="60" id="er-s-cooldown" value="${s.llmMinCooldownSec ?? 4}" />
          </div>
        </div>

        <label class="er-switch-row">
          <span>24 saatlik LLM önbelleğini kullan (aynı ilanı tekrar sorma)</span>
          <input type="checkbox" id="er-s-llm-cache" ${s.enableLlmCache !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Kural ön elemesi (kesin uymayanları 0 API ile ele)</span>
          <input type="checkbox" id="er-s-prefilter" ${s.smartPreFilterBeforeLlm !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Sadece detayı taranmış ilanları LLM'e gönder</span>
          <input type="checkbox" id="er-s-only-det-llm" ${s.llmOnlyWithDetails ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Sıkıştırılmış kısa prompt modu (~%50 daha az token)</span>
          <input type="checkbox" id="er-s-compact-prompt" ${s.compactPromptMode !== false ? 'checked' : ''} />
        </label>

        <div class="er-row" style="margin-top:8px">
          <button class="er-btn er-btn-primary er-btn-sm" id="er-save-settings-btn-2">💾 Tasarruf Ayarlarını Kaydet</button>
          <button class="er-btn er-btn-sm" id="er-clear-llm-cache-btn">🧹 Önbelleği Temizle (${(this.state.llmCacheKeys || []).length})</button>
          <button class="er-btn er-btn-sm" id="er-reset-usage-btn">↺ Sayacı Sıfırla</button>
        </div>
      </div>

      <div class="er-box">
        <div class="er-box-title"><span>⌨️ Kısayol, Tarama ve Bildirim Ayarları</span></div>

        <div class="er-grid-2">
          <div class="er-field">
            <label class="er-label">Sayfa İçi Açılış Kısayolu</label>
            <select class="er-select" id="er-s-hotkey">
              ${['Alt+E', 'Alt+Shift+E', 'Ctrl+Shift+E', 'F9'].map((k) => `<option value="${k}" ${s.inPageHotkey === k ? 'selected' : ''}>${k}</option>`).join('')}
            </select>
          </div>
          <div class="er-field">
            <label class="er-label">Tema</label>
            <select class="er-select" id="er-s-theme">
              <option value="dark" ${s.theme !== 'light' ? 'selected' : ''}>Koyu Tema</option>
              <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Açık Tema</option>
            </select>
          </div>
          <div class="er-field">
            <label class="er-label">Detay Tarama Yöntemi</label>
            <select class="er-select" id="er-s-scan-mode">
              <option value="auto" ${(s.detailScanMode || 'auto') === 'auto' ? 'selected' : ''}>Otomatik (Önce Hızlı, Engellenirse Sekmede)</option>
              <option value="tab" ${s.detailScanMode === 'tab' ? 'selected' : ''}>Her Zaman Gerçek Sekmede Tara (En Güvenilir)</option>
              <option value="fetch" ${s.detailScanMode === 'fetch' ? 'selected' : ''}>Sadece Arka Plan Fetch</option>
            </select>
          </div>
          <div class="er-field">
            <label class="er-label">Detay Tarama Gecikmesi (ms)</label>
            <input class="er-input" type="number" min="2000" max="10000" step="500" id="er-s-delay" value="${s.detailScanDelayMs || 3500}" />
          </div>
          <div class="er-field">
            <label class="er-label">Benzerlik Eşiği (%)</label>
            <input class="er-input" type="number" min="40" max="95" step="5" id="er-s-sim" value="${s.similarityThreshold || 65}" />
          </div>
        </div>

        <label class="er-switch-row">
          <span>Sahibinden'e her girişte son aramalar için yeni ilan ara</span>
          <input type="checkbox" id="er-s-autocheck" ${s.autoCheckOnVisit !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Arama yaptıkça profili otomatik takip listesine ekle</span>
          <input type="checkbox" id="er-s-autowatch" ${s.autoWatchSearches !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Sahibinden liste satırlarına anlık rozet ekle</span>
          <input type="checkbox" id="er-s-badges" ${s.showInlineBadges !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Sağ alttaki hızlı açma düğmesini göster</span>
          <input type="checkbox" id="er-s-fab" ${s.showFloatingButton !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Tarayıcı masaüstü bildirimlerini aç</span>
          <input type="checkbox" id="er-s-desktop-notif" ${s.enableBrowserNotifications !== false ? 'checked' : ''} />
        </label>
        <label class="er-switch-row">
          <span>Yeni bulunan benzer ilanları LLM ile doğrula</span>
          <input type="checkbox" id="er-s-llm-verify" ${s.verifyNotificationsWithLlm ? 'checked' : ''} />
        </label>
      </div>

      <div class="er-box">
        <div class="er-box-title"><span>🗄️ Veri Yönetimi</span></div>
        <div class="er-hint" style="margin-bottom:8px">
          API anahtarlarınız yalnızca kendi tarayıcınızda (<code>chrome.storage.local</code>) saklanır.
        </div>
        <div class="er-row">
          <button class="er-btn" id="er-export-btn">⬇ JSON Dışa Aktar</button>
          <button class="er-btn er-btn-danger" id="er-clear-pool-btn">🗑 Havuzu Temizle (Favoriler Kalır)</button>
        </div>
      </div>
    `;

    const provSelect = body.querySelector('#er-s-provider');
    provSelect?.addEventListener('change', (e) => {
      const val = e.target.value;
      body.querySelector('#er-prov-gemini').style.display = val === 'gemini' ? 'block' : 'none';
      body.querySelector('#er-prov-openai').style.display = val === 'openai' ? 'block' : 'none';
      body.querySelector('#er-prov-ollama').style.display = val === 'ollama' ? 'block' : 'none';
    });

    const readFormSettings = () => ({
      llmProvider: body.querySelector('#er-s-provider')?.value || 'gemini',
      geminiApiKey: body.querySelector('#er-s-gemini-key')?.value.trim() || '',
      geminiModel: body.querySelector('#er-s-gemini-model')?.value.trim() || 'gemini-3.5-flash-lite',
      openaiApiKey: body.querySelector('#er-s-openai-key')?.value.trim() || '',
      openaiBaseUrl: body.querySelector('#er-s-openai-url')?.value.trim() || 'https://api.openai.com/v1',
      openaiModel: body.querySelector('#er-s-openai-model')?.value.trim() || 'gpt-4o-mini',
      ollamaBaseUrl: body.querySelector('#er-s-ollama-url')?.value.trim() || 'http://localhost:11434',
      ollamaModel: body.querySelector('#er-s-ollama-model')?.value.trim() || 'qwen2.5:7b',
      dailyLlmCallLimit: Math.max(0, Number(body.querySelector('#er-s-daily-limit')?.value ?? 25)),
      llmBatchSize: Math.max(10, Math.min(40, Number(body.querySelector('#er-s-batch-size')?.value) || 25)),
      maxListingsPerLlmRun: Math.max(5, Math.min(60, Number(body.querySelector('#er-s-max-run')?.value) || 20)),
      llmMinCooldownSec: Math.max(0, Number(body.querySelector('#er-s-cooldown')?.value ?? 4)),
      enableLlmCache: Boolean(body.querySelector('#er-s-llm-cache')?.checked),
      smartPreFilterBeforeLlm: Boolean(body.querySelector('#er-s-prefilter')?.checked),
      llmOnlyWithDetails: Boolean(body.querySelector('#er-s-only-det-llm')?.checked),
      compactPromptMode: Boolean(body.querySelector('#er-s-compact-prompt')?.checked),
      inPageHotkey: body.querySelector('#er-s-hotkey')?.value || 'Alt+E',
      theme: body.querySelector('#er-s-theme')?.value || 'dark',
      detailScanMode: body.querySelector('#er-s-scan-mode')?.value || 'auto',
      detailScanDelayMs: Math.max(2000, Number(body.querySelector('#er-s-delay')?.value) || 3500),
      similarityThreshold: Math.max(40, Math.min(95, Number(body.querySelector('#er-s-sim')?.value) || 65)),
      autoCheckOnVisit: Boolean(body.querySelector('#er-s-autocheck')?.checked),
      autoWatchSearches: Boolean(body.querySelector('#er-s-autowatch')?.checked),
      showInlineBadges: Boolean(body.querySelector('#er-s-badges')?.checked),
      showFloatingButton: Boolean(body.querySelector('#er-s-fab')?.checked),
      enableBrowserNotifications: Boolean(body.querySelector('#er-s-desktop-notif')?.checked),
      verifyNotificationsWithLlm: Boolean(body.querySelector('#er-s-llm-verify')?.checked)
    });

    body.querySelector('#er-save-settings-btn')?.addEventListener('click', () => {
      this.handlers.onSaveSettings?.(readFormSettings());
    });
    body.querySelector('#er-save-settings-btn-2')?.addEventListener('click', () => {
      this.handlers.onSaveSettings?.(readFormSettings());
    });
    body.querySelector('#er-test-llm-btn')?.addEventListener('click', () => {
      const draft = readFormSettings();
      this.state.settings = { ...this.state.settings, ...draft };
      this.handlers.onTestLlm?.(draft);
    });
    body.querySelector('#er-fetch-gemini-btn')?.addEventListener('click', () => {
      const draft = readFormSettings();
      this.state.settings = { ...this.state.settings, ...draft };
      this.handlers.onListGeminiModels?.(draft.geminiApiKey);
    });
    body.querySelector('#er-fetch-ollama-btn')?.addEventListener('click', () => {
      const draft = readFormSettings();
      this.state.settings = { ...this.state.settings, ...draft };
      this.handlers.onListOllamaModels?.(draft.ollamaBaseUrl);
    });
    body.querySelector('#er-clear-llm-cache-btn')?.addEventListener('click', () => {
      this.handlers.onClearLlmCache?.();
    });
    body.querySelector('#er-reset-usage-btn')?.addEventListener('click', () => {
      this.handlers.onResetDailyUsage?.();
    });
    body.querySelector('#er-export-btn')?.addEventListener('click', () => {
      this.handlers.onExportData?.();
    });
    body.querySelector('#er-clear-pool-btn')?.addEventListener('click', () => {
      this.handlers.onClearPool?.(true);
    });
  }
}
