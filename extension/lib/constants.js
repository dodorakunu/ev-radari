export const STORAGE_KEYS = {
  SETTINGS: 'evradari_settings_v1',
  LISTINGS: 'evradari_listings_v1',
  PROFILES: 'evradari_profiles_v1',
  NOTIFICATIONS: 'evradari_notifications_v1',
  SEEN_IDS: 'evradari_seen_ids_v1',
  FAVORITES: 'evradari_favorites_v1',
  REGION_CACHE: 'evradari_region_cache_v1',
  LLM_CACHE: 'evradari_llm_cache_v1',
  API_USAGE: 'evradari_api_usage_v1',
  LAST_CHECK: 'evradari_last_check_v1'
};

export const DEFAULT_SETTINGS = {
  // LLM settings
  llmProvider: 'gemini', // 'gemini' | 'openai' | 'ollama' | 'none'
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
  ollamaBaseUrl: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:7b',

  // API Savings & Quota Controls
  enableLlmCache: true,
  smartPreFilterBeforeLlm: true,
  llmOnlyWithDetails: false,
  compactPromptMode: true,
  llmBatchSize: 25,
  maxListingsPerLlmRun: 20,
  dailyLlmCallLimit: 25,
  llmMinCooldownSec: 4,

  // UI & Hotkey
  inPageHotkey: 'Alt+E', // 'Alt+E' | 'Alt+Shift+E' | 'Ctrl+Shift+E' | 'F9'
  showFloatingButton: true,
  showInlineBadges: true,
  theme: 'dark', // 'dark' | 'light'

  // Hybrid Detail Scanning
  detailScanMode: 'auto', // 'auto' (fetch -> fallback tab) | 'tab' (always real tab) | 'fetch'
  detailScanDelayMs: 3500, // polite delay between requests
  detailScanBatchSize: 10,

  // Similar Listing Watcher & Notifications
  autoWatchSearches: true,
  autoCheckOnVisit: true,
  checkCooldownMinutes: 15,
  similarityThreshold: 65,
  enableBrowserNotifications: true,
  enableInPageToasts: true,
  verifyNotificationsWithLlm: false,

  // Default Filter Preferences
  defaultExcludeTopFloor: true,
  defaultExcludePossibleTopFloor: false,
  defaultExcludeGroundFloor: false
};

export const PROVIDER_PRESETS = {
  gemini: {
    label: 'Google Gemini',
    models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash'],
    keyPlaceholder: 'AIza...'
  },
  openai: {
    label: 'OpenAI / Uyumlu API',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    keyPlaceholder: 'sk-...'
  },
  ollama: {
    label: 'Ollama (Yerel / Ücretsiz)',
    models: ['qwen2.5:7b', 'gemma3:12b', 'llama3.1:8b', 'mistral:7b'],
    keyPlaceholder: ''
  },
  none: {
    label: 'Sadece Kural Tabanlı (LLM Kapalı)',
    models: [],
    keyPlaceholder: ''
  }
};

export const MAX_STORED_LISTINGS = 500;
export const MAX_PROFILES = 8;
export const MAX_NOTIFICATIONS = 100;
export const MAX_SEEN_IDS = 3000;
export const REGION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const PROTECTION_MARKERS = [
  'olağan dışı erişim',
  'olagan disi erisim',
  'erişiminiz geçici olarak',
  'just a moment',
  'cf-turnstile',
  'challenge-platform',
  'verify you are human',
  'checking your browser',
  'attention required! | cloudflare',
  'g-recaptcha',
  'hcaptcha'
];

export const TOP_FLOOR_VALUES = [
  'çatı katı',
  'cati kati',
  'en üst kat',
  'en ust kat',
  'teras katı',
  'teras kati',
  'çatı dubleks',
  'cati dubleks',
  'son kat'
];

export const GROUND_OR_BASEMENT_VALUES = [
  'bodrum',
  'kot 1',
  'kot 2',
  'kot 3',
  'kot 4',
  'giriş',
  'giris',
  'yüksek giriş',
  'yuksek giris',
  'düz giriş',
  'duz giris',
  'bahçe katı',
  'bahce kati',
  'zemin',
  'giriş altı',
  'giris alti'
];

export function normalizeTurkish(text = '') {
  return String(text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatTRY(amount, currency = 'TL') {
  if (!Number.isFinite(amount) || amount <= 0) return '-';
  const formatted = Math.round(amount).toLocaleString('tr-TR');
  return `${formatted} ${currency}`;
}
