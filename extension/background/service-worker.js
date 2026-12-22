import {
  DEFAULT_SETTINGS,
  MAX_NOTIFICATIONS,
  MAX_PROFILES,
  MAX_SEEN_IDS,
  MAX_STORED_LISTINGS,
  REGION_CACHE_TTL_MS,
  STORAGE_KEYS,
  normalizeTurkish
} from '../lib/constants.js';
import { mergeListingRecords } from '../lib/parsers.js';
import { enrichListings } from '../lib/analyzer.js';
import { findNewSimilarMatches } from '../lib/similarity.js';
import {
  compareListingsWithLlm,
  filterListingsWithLlm,
  generateRegionLlmReport,
  listGeminiModels,
  listOllamaModels,
  testLlmConnection
} from '../lib/llm.js';
import { computeRegionStatsFromPool, fetchOsmRegionData } from '../lib/region.js';
import {
  LLM_CACHE_TTL_MS,
  applyUsageDelta,
  buildCompareCacheKey,
  buildListingCacheKey,
  buildRegionCacheKey,
  checkDailyBudget,
  normalizeUsageState,
  planLlmFilterBatch,
  pruneLlmCache
} from '../lib/savings.js';

// Prevents accidental duplicate concurrent LLM calls on double-clicks
const inFlightLlmTasks = new Set();

// Background real-tab detail scanner session (handles Sahibinden WAF when fetch() is blocked)
let tabScanSession = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendTabScanProgress(session) {
  if (!session?.openerTabId) return;
  chrome.tabs
    .sendMessage(session.openerTabId, {
      type: 'TAB_SCAN_PROGRESS',
      progress: {
        running: session.running,
        done: session.done,
        total: session.queue.length,
        statusText: session.statusText,
        warning: session.warning
      }
    })
    .catch(() => {
      // opener tab might be closed
    });
}

function waitForWorkerTabReport(session, expectedId, timeoutMs = 18000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (session.waiter?.expectedId === expectedId) {
        session.waiter = null;
      }
      resolve({ status: 'timeout' });
    }, timeoutMs);

    session.waiter = {
      expectedId: String(expectedId),
      resolve: (payload) => {
        clearTimeout(timer);
        session.waiter = null;
        resolve(payload);
      }
    };
  });
}

async function runTabScanLoop(session) {
  const baseDelay = Math.max(2500, Number(session.delayMs) || 3500);
  let keepWorkerTabOpen = false;

  try {
    for (let i = 0; i < session.queue.length; i++) {
      if (session.aborted) {
        session.warning = session.warning || 'Tarama kullanıcı tarafından durduruldu.';
        break;
      }

      const item = session.queue[i];
      session.statusText = `Sekmede okunuyor (${i + 1}/${session.queue.length}): ${(item.title || '').slice(0, 36)}...`;
      sendTabScanProgress(session);

      const reportPromise = waitForWorkerTabReport(session, item.id, 18000);

      try {
        if (!session.workerTabId) {
          const created = await chrome.tabs.create({ url: item.url, active: false });
          session.workerTabId = created.id;
        } else {
          await chrome.tabs.update(session.workerTabId, { url: item.url });
        }
      } catch {
        // Worker tab may have been closed manually; recreate once if not aborted
        if (session.aborted) break;
        const created = await chrome.tabs.create({ url: item.url, active: false });
        session.workerTabId = created.id;
      }

      const outcome = await reportPromise;
      if (session.aborted) break;

      if (outcome.status === 'detail' && outcome.ok) {
        session.done++;
      } else if (outcome.status === 'challenge') {
        keepWorkerTabOpen = true;
        session.warning =
          'Sahibinden güvenlik doğrulaması açıldı. Tarama duraklatıldı — açılan sekmede doğrulamayı tamamlayıp devam edebilirsiniz.';
        if (session.workerTabId) {
          chrome.tabs.update(session.workerTabId, { active: true }).catch(() => {});
        }
        break;
      } else if (outcome.status === 'tab_closed') {
        session.warning = 'Tarama sekmesi kapatıldığı için işlem durduruldu.';
        break;
      } else {
        session.failed++;
      }

      sendTabScanProgress(session);

      if (i < session.queue.length - 1 && !session.aborted) {
        const jitter = Math.round(baseDelay * (0.9 + Math.random() * 0.35));
        await sleep(jitter);
      }
    }
  } finally {
    const tabToClose = !keepWorkerTabOpen ? session.workerTabId : null;
    session.running = false;
    session.workerTabId = null;
    if (session.done > 0 && !session.warning) {
      session.statusText = `${session.done} ilanın detayı gerçek sekme üzerinden başarıyla okundu.`;
    } else if (session.done === 0 && !session.warning) {
      session.warning =
        'İlan detayı okunamadı (sayfa zaman aşımına uğradı veya giriş/doğrulama gerektiriyor olabilir). İlanı normal sekmede açarak kontrol edebilirsiniz.';
    }
    sendTabScanProgress(session);
    if (tabToClose) {
      chrome.tabs.remove(tabToClose).catch(() => {});
    }
    if (tabScanSession === session) {
      tabScanSession = null;
    }
  }
}

chrome.tabs.onRemoved.addListener((removedTabId) => {
  if (tabScanSession && tabScanSession.workerTabId === removedTabId) {
    tabScanSession.workerTabId = null;
    tabScanSession.aborted = true;
    tabScanSession.waiter?.resolve({ status: 'tab_closed' });
  }
});

async function getStorage(keys) {
  return chrome.storage.local.get(keys);
}

async function setStorage(obj) {
  return chrome.storage.local.set(obj);
}

const DEPRECATED_GEMINI_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash']);

function migrateSettings(raw = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  if (DEPRECATED_GEMINI_MODELS.has((merged.geminiModel || '').trim())) {
    merged.geminiModel = DEFAULT_SETTINGS.geminiModel;
  }
  return merged;
}

async function getSettings() {
  const data = await getStorage([STORAGE_KEYS.SETTINGS]);
  return migrateSettings(data[STORAGE_KEYS.SETTINGS]);
}

async function getAllState() {
  const data = await getStorage([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.LISTINGS,
    STORAGE_KEYS.PROFILES,
    STORAGE_KEYS.NOTIFICATIONS,
    STORAGE_KEYS.SEEN_IDS,
    STORAGE_KEYS.FAVORITES,
    STORAGE_KEYS.LLM_CACHE,
    STORAGE_KEYS.API_USAGE,
    STORAGE_KEYS.LAST_CHECK
  ]);
  const settings = migrateSettings(data[STORAGE_KEYS.SETTINGS]);
  const listingsMap = data[STORAGE_KEYS.LISTINGS] || {};
  const profiles = Array.isArray(data[STORAGE_KEYS.PROFILES]) ? data[STORAGE_KEYS.PROFILES] : [];
  const notifications = Array.isArray(data[STORAGE_KEYS.NOTIFICATIONS]) ? data[STORAGE_KEYS.NOTIFICATIONS] : [];
  const seenIds = Array.isArray(data[STORAGE_KEYS.SEEN_IDS]) ? data[STORAGE_KEYS.SEEN_IDS] : [];
  const favorites = Array.isArray(data[STORAGE_KEYS.FAVORITES]) ? data[STORAGE_KEYS.FAVORITES] : [];
  const llmCache = data[STORAGE_KEYS.LLM_CACHE] || {};
  const apiUsage = normalizeUsageState(data[STORAGE_KEYS.API_USAGE]);
  const lastCheck = data[STORAGE_KEYS.LAST_CHECK] || {};

  return {
    settings,
    listingsMap,
    profiles,
    notifications,
    seenIds,
    favorites,
    llmCache,
    apiUsage,
    lastCheck
  };
}

async function updateBadgeCount(notifications = null) {
  let list = notifications;
  if (!list) {
    const data = await getStorage([STORAGE_KEYS.NOTIFICATIONS]);
    list = Array.isArray(data[STORAGE_KEYS.NOTIFICATIONS]) ? data[STORAGE_KEYS.NOTIFICATIONS] : [];
  }
  const unread = list.filter((n) => !n.read).length;
  try {
    await chrome.action.setBadgeText({ text: unread > 0 ? String(unread > 99 ? '99+' : unread) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
  } catch {
    // ignore
  }
  return unread;
}

function pruneListingsMap(listingsMap, favoritesSet) {
  const entries = Object.values(listingsMap);
  if (entries.length <= MAX_STORED_LISTINGS) return listingsMap;

  // Keep all favorites + most recently updated/captured listings
  entries.sort((a, b) => {
    const favA = favoritesSet.has(a.id) ? 1 : 0;
    const favB = favoritesSet.has(b.id) ? 1 : 0;
    if (favA !== favB) return favB - favA;
    const detailA = a.hasDetail ? 1 : 0;
    const detailB = b.hasDetail ? 1 : 0;
    if (detailA !== detailB) return detailB - detailA;
    return (b.updatedAt || b.capturedAt || 0) - (a.updatedAt || a.capturedAt || 0);
  });

  const pruned = {};
  for (const item of entries.slice(0, MAX_STORED_LISTINGS)) {
    pruned[item.id] = item;
  }
  return pruned;
}

function appendSeenIds(existingSeen = [], newIds = []) {
  const set = new Set(existingSeen);
  for (const id of newIds) {
    if (id) set.add(String(id));
  }
  const arr = Array.from(set);
  return arr.length > MAX_SEEN_IDS ? arr.slice(arr.length - MAX_SEEN_IDS) : arr;
}

async function handleUpsertListings({ listings = [], markAsSeen = true }) {
  if (!Array.isArray(listings) || listings.length === 0) {
    return { ok: true, count: 0 };
  }
  const state = await getAllState();
  const map = { ...state.listingsMap };
  const favSet = new Set(state.favorites);
  const incomingIds = [];

  for (const item of listings) {
    if (!item?.id) continue;
    const id = String(item.id);
    map[id] = mergeListingRecords(map[id], { ...item, id });
    incomingIds.push(id);
  }

  const prunedMap = pruneListingsMap(map, favSet);
  const toSave = {
    [STORAGE_KEYS.LISTINGS]: prunedMap
  };

  if (markAsSeen) {
    toSave[STORAGE_KEYS.SEEN_IDS] = appendSeenIds(state.seenIds, incomingIds);
  }

  await setStorage(toSave);
  return { ok: true, count: incomingIds.length, totalStored: Object.keys(prunedMap).length };
}

async function handleUpsertProfile({ profile }) {
  if (!profile?.id) return { ok: false, error: 'Geçersiz arama profili' };
  const state = await getAllState();
  const profiles = [...state.profiles];

  // Match by id or normalized key
  const idx = profiles.findIndex((p) => p.id === profile.id || (profile.key && p.key === profile.key));
  if (idx >= 0) {
    profiles[idx] = {
      ...profiles[idx],
      ...profile,
      id: profiles[idx].id,
      pinned: profile.pinned ?? profiles[idx].pinned,
      autoWatch: profile.autoWatch ?? profiles[idx].autoWatch,
      lastCheckedAt: profile.lastCheckedAt || profiles[idx].lastCheckedAt || 0,
      updatedAt: Date.now()
    };
  } else {
    profiles.unshift({ ...profile, updatedAt: Date.now() });
  }

  // Sort pinned first, then most recently updated
  profiles.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });

  const trimmed = profiles.slice(0, MAX_PROFILES);
  await setStorage({ [STORAGE_KEYS.PROFILES]: trimmed });
  return { ok: true, profiles: trimmed };
}

async function handleCheckCandidates({ candidates = [], profileIdChecked = null, source = 'visit_check' }) {
  const state = await getAllState();
  const settings = state.settings;
  const seenSet = new Set(state.seenIds);
  const favSet = new Set(state.favorites);
  const likedListings = Object.values(state.listingsMap).filter((l) => favSet.has(l.id));

  // Filter profiles if specific profile checked, otherwise check all watched profiles
  const profilesToMatch = profileIdChecked
    ? state.profiles.filter((p) => p.id === profileIdChecked)
    : state.profiles;

  // Enrich candidates so floor rules apply during similarity check
  const enrichedCandidates = enrichListings(candidates, favSet);

  let newMatches = findNewSimilarMatches({
    candidates: enrichedCandidates,
    profiles: profilesToMatch,
    seenIds: seenSet,
    likedListings,
    threshold: settings.similarityThreshold || 65
  });

  // Optional LLM verification for top newly discovered matches (budget-guarded, max 5 in 1 single call)
  if (
    newMatches.length > 0 &&
    settings.verifyNotificationsWithLlm &&
    settings.llmProvider !== 'none'
  ) {
    const budget = checkDailyBudget(state.apiUsage, settings, 1);
    if (budget.allowed) {
      try {
        const topCandidates = newMatches.slice(0, 5);
        const candidateListings = topCandidates
          .map((m) => enrichedCandidates.find((c) => c.id === m.listingId))
          .filter(Boolean);
        const profilePrompt =
          profilesToMatch.find((p) => p.customPrompt)?.customPrompt ||
          'En üst kat ve bodrum/kot olmayan, kullanıcının son aramasına uygun mantıklı ilanları seç.';
        let calls = 0;
        const llmVerdicts = await filterListingsWithLlm({
          listings: candidateListings,
          userQuery: profilePrompt,
          settings,
          batchSize: 10,
          onApiCall: () => {
            calls++;
          }
        });
        if (calls > 0) {
          const nextUsage = applyUsageDelta(state.apiUsage, { apiCalls: calls });
          await setStorage({ [STORAGE_KEYS.API_USAGE]: nextUsage });
        }
        newMatches = newMatches
          .map((m) => {
            const v = llmVerdicts[m.listingId];
            if (!v) return m;
            return {
              ...m,
              llmScore: v.score,
              llmSummary: v.summary,
              llmMatch: v.match
            };
          })
          .filter((m) => m.llmMatch !== false);
      } catch {
        // Fallback gracefully to rule-based matches if LLM fails
      }
    }
  }

  // Upsert discovered candidate listings into pool too so user can view/filter them immediately
  const map = { ...state.listingsMap };
  for (const item of candidates) {
    if (!item?.id) continue;
    map[item.id] = mergeListingRecords(map[item.id], item);
  }
  const prunedMap = pruneListingsMap(map, favSet);

  // Merge notifications without duplicates
  const existingNotifIds = new Set(state.notifications.map((n) => n.listingId));
  const uniqueNewMatches = newMatches.filter((m) => !existingNotifIds.has(m.listingId));
  const updatedNotifications = [...uniqueNewMatches, ...state.notifications].slice(0, MAX_NOTIFICATIONS);

  // Mark all processed candidate IDs as seen so we don't alert on them repeatedly
  const updatedSeenIds = appendSeenIds(
    state.seenIds,
    candidates.map((c) => c.id)
  );

  // Update lastCheckedAt on checked profile(s)
  const now = Date.now();
  const updatedProfiles = state.profiles.map((p) => {
    if (!profileIdChecked || p.id === profileIdChecked) {
      return { ...p, lastCheckedAt: now };
    }
    return p;
  });

  await setStorage({
    [STORAGE_KEYS.LISTINGS]: prunedMap,
    [STORAGE_KEYS.NOTIFICATIONS]: updatedNotifications,
    [STORAGE_KEYS.SEEN_IDS]: updatedSeenIds,
    [STORAGE_KEYS.PROFILES]: updatedProfiles,
    [STORAGE_KEYS.LAST_CHECK]: { at: now, source, foundCount: uniqueNewMatches.length }
  });

  const unreadCount = await updateBadgeCount(updatedNotifications);

  // Fire Chrome desktop notification if enabled & new matches found
  if (uniqueNewMatches.length > 0 && settings.enableBrowserNotifications) {
    const top = uniqueNewMatches[0];
    const title =
      uniqueNewMatches.length === 1
        ? `EvRadarı: %${top.similarityScore} Benzer Yeni İlan!`
        : `EvRadarı: ${uniqueNewMatches.length} Yeni Benzer İlan Bulundu!`;
    const message = `${top.title || 'Yeni ilan'} — ${top.priceText || ''} (${top.locationText || top.profileName})`;

    try {
      await chrome.notifications.create(`evradari_match_${top.listingId}_${now}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon128.png'),
        title,
        message: message.slice(0, 180),
        priority: 2
      });
    } catch {
      // ignore if notifications disabled at OS level
    }
  }

  return {
    ok: true,
    newMatches: uniqueNewMatches,
    unreadCount,
    notifications: updatedNotifications
  };
}

async function handleLlmFilter({ listingIds = [], userQuery = '', forceRefresh = false }) {
  if (inFlightLlmTasks.has('filter')) {
    return { ok: false, error: 'Önceki LLM filtreleme isteği hâlâ sürüyor, lütfen bekleyin.' };
  }

  inFlightLlmTasks.add('filter');
  try {
    const state = await getAllState();
    const settings = state.settings;
    const favSet = new Set(state.favorites);

    const allEnriched = enrichListings(Object.values(state.listingsMap), favSet);
    const targetSet = new Set(listingIds.map(String));
    const targets =
      targetSet.size > 0 ? allEnriched.filter((l) => targetSet.has(l.id)) : allEnriched.slice(0, 30);

    if (targets.length === 0) {
      return { ok: false, error: 'Analiz edilecek ilan bulunamadı.' };
    }

    const effectiveSettings = forceRefresh ? { ...settings, enableLlmCache: false } : settings;
    const plan = planLlmFilterBatch({
      listings: targets,
      userQuery,
      settings: effectiveSettings,
      llmCache: state.llmCache
    });

    if (plan.toSend.length === 0 && plan.cachedCount === 0 && plan.ruleFilteredCount === 0) {
      return {
        ok: false,
        error:
          plan.skippedNoDetail.length > 0
            ? `Tasarruf modu açık: ${plan.skippedNoDetail.length} ilanın detayı henüz taranmadığı için LLM'e gönderilmedi. Önce detay tarayın veya "Sadece Detaylıları LLM'e Gönder" seçeneğini kapatın.`
            : 'LLM ile değerlendirilecek yeni ilan bulunamadı.'
      };
    }

    let llmResults = {};
    let apiCallsMade = 0;

    if (plan.toSend.length > 0) {
      const budget = checkDailyBudget(state.apiUsage, settings, plan.estimatedApiCalls);
      if (!budget.allowed) {
        return { ok: false, error: budget.reason };
      }

      llmResults = await filterListingsWithLlm({
        listings: plan.toSend,
        userQuery,
        settings,
        batchSize: plan.batchSize,
        onApiCall: () => {
          apiCallsMade++;
        }
      });
    }

    // Merge cached + rule pre-filtered + fresh LLM results
    const combinedResults = {
      ...plan.cachedResults,
      ...plan.ruleResults,
      ...llmResults
    };

    const map = { ...state.listingsMap };
    const nextCache = { ...state.llmCache };

    for (const [id, result] of Object.entries(combinedResults)) {
      if (map[id]) {
        map[id] = { ...map[id], llmAnalysis: result };
      }
      // Cache fresh LLM results for 24h keyed by listing state + query
      if (llmResults[id] && map[id]) {
        const key = buildListingCacheKey(map[id], userQuery);
        nextCache[key] = llmResults[id];
      }
    }

    const nextUsage = applyUsageDelta(state.apiUsage, {
      apiCalls: apiCallsMade,
      cacheHits: plan.cachedCount,
      ruleSaved: plan.ruleFilteredCount
    });

    await setStorage({
      [STORAGE_KEYS.LISTINGS]: map,
      [STORAGE_KEYS.LLM_CACHE]: pruneLlmCache(nextCache),
      [STORAGE_KEYS.API_USAGE]: nextUsage
    });

    return {
      ok: true,
      results: combinedResults,
      evaluatedCount: Object.keys(combinedResults).length,
      freshLlmCount: Object.keys(llmResults).length,
      apiCallsMade,
      cachedCount: plan.cachedCount,
      ruleFilteredCount: plan.ruleFilteredCount,
      skippedNoDetailCount: plan.skippedNoDetail.length,
      deferredCount: plan.deferredCount,
      usage: nextUsage
    };
  } finally {
    inFlightLlmTasks.delete('filter');
  }
}

async function handleRegionReport({
  city = '',
  district = '',
  neighborhood = '',
  coordinates = null,
  listingType = 'satilik',
  userQuery = '',
  forceRefresh = false
}) {
  if (inFlightLlmTasks.has('region')) {
    return { ok: false, error: 'Bölge raporu zaten hazırlanıyor, lütfen bekleyin.' };
  }

  inFlightLlmTasks.add('region');
  try {
    const state = await getAllState();
    const settings = state.settings;
    const favSet = new Set(state.favorites);
    const enriched = enrichListings(Object.values(state.listingsMap), favSet);

    const locationLabel = [city, district, neighborhood].filter(Boolean).join(' / ') || 'Seçili Bölge';
    const marketStats = computeRegionStatsFromPool(enriched, { city, district, neighborhood });

    // Check OSM cache (7-day TTL)
    const cacheData = await getStorage([STORAGE_KEYS.REGION_CACHE]);
    const regionCache = cacheData[STORAGE_KEYS.REGION_CACHE] || {};
    const cacheKey = normalizeTurkish(`${city}|${district}|${neighborhood}`);

    let osmData = null;
    const cachedEntry = regionCache[cacheKey];
    if (
      !forceRefresh &&
      cachedEntry?.osmData?.ok &&
      Date.now() - (cachedEntry.osmData.fetchedAt || 0) < REGION_CACHE_TTL_MS
    ) {
      osmData = cachedEntry.osmData;
    } else {
      osmData = await fetchOsmRegionData({
        city,
        district,
        neighborhood,
        coordinates,
        radiusMeters: 1500
      });
      if (osmData?.ok && cacheKey) {
        regionCache[cacheKey] = { ...(regionCache[cacheKey] || {}), osmData };
        const keys = Object.keys(regionCache);
        if (keys.length > 25) delete regionCache[keys[0]];
        await setStorage({ [STORAGE_KEYS.REGION_CACHE]: regionCache });
      }
    }

    let llmReport = null;
    let llmError = null;
    let llmFromCache = false;
    let apiCallsMade = 0;

    if (settings.llmProvider !== 'none') {
      const llmRegKey = buildRegionCacheKey({ city, district, neighborhood, listingType, userQuery });
      const cachedLlm = settings.enableLlmCache !== false && !forceRefresh ? state.llmCache[llmRegKey] : null;

      if (cachedLlm && Date.now() - (cachedLlm.generatedAt || 0) < LLM_CACHE_TTL_MS) {
        llmReport = cachedLlm;
        llmFromCache = true;
        const nextUsage = applyUsageDelta(state.apiUsage, { cacheHits: 1 });
        await setStorage({ [STORAGE_KEYS.API_USAGE]: nextUsage });
      } else {
        const budget = checkDailyBudget(state.apiUsage, settings, 1);
        if (!budget.allowed) {
          llmError = budget.reason;
        } else {
          try {
            llmReport = await generateRegionLlmReport({
              locationLabel,
              listingType,
              marketStats,
              osmData: osmData?.ok ? osmData : null,
              userQuery,
              settings
            });
            apiCallsMade = 1;
            const nextCache = pruneLlmCache({ ...state.llmCache, [llmRegKey]: llmReport });
            const nextUsage = applyUsageDelta(state.apiUsage, { apiCalls: 1 });
            await setStorage({
              [STORAGE_KEYS.LLM_CACHE]: nextCache,
              [STORAGE_KEYS.API_USAGE]: nextUsage
            });
          } catch (err) {
            llmError = err?.message || 'LLM bölge yorumu oluşturulamadı.';
          }
        }
      }
    }

    return {
      ok: true,
      locationLabel,
      marketStats,
      osmData,
      llmReport,
      llmError,
      llmFromCache,
      apiCallsMade
    };
  } finally {
    inFlightLlmTasks.delete('region');
  }
}

async function handleCompareLlm({ listingIds = [], userQuery = '', forceRefresh = false }) {
  if (inFlightLlmTasks.has('compare')) {
    return { ok: false, error: 'Karşılaştırma isteği hâlâ sürüyor, lütfen bekleyin.' };
  }

  inFlightLlmTasks.add('compare');
  try {
    const state = await getAllState();
    const favSet = new Set(state.favorites);
    const enriched = enrichListings(Object.values(state.listingsMap), favSet);
    const targets = listingIds
      .map((id) => enriched.find((l) => l.id === String(id)))
      .filter(Boolean);

    if (targets.length < 2) {
      return { ok: false, error: 'Karşılaştırma için en az 2 ilan seçin.' };
    }

    const cmpKey = buildCompareCacheKey(targets, userQuery);
    const cached = state.settings.enableLlmCache !== false && !forceRefresh ? state.llmCache[cmpKey] : null;
    if (cached && Date.now() - (cached.generatedAt || 0) < LLM_CACHE_TTL_MS) {
      const nextUsage = applyUsageDelta(state.apiUsage, { cacheHits: 1 });
      await setStorage({ [STORAGE_KEYS.API_USAGE]: nextUsage });
      return { ok: true, comparison: cached, fromCache: true, apiCallsMade: 0 };
    }

    const budget = checkDailyBudget(state.apiUsage, state.settings, 1);
    if (!budget.allowed) {
      return { ok: false, error: budget.reason };
    }

    const comparison = await compareListingsWithLlm({
      listings: targets,
      userQuery,
      settings: state.settings
    });
    const stamped = { ...comparison, generatedAt: Date.now() };
    const nextCache = pruneLlmCache({ ...state.llmCache, [cmpKey]: stamped });
    const nextUsage = applyUsageDelta(state.apiUsage, { apiCalls: 1 });
    await setStorage({
      [STORAGE_KEYS.LLM_CACHE]: nextCache,
      [STORAGE_KEYS.API_USAGE]: nextUsage
    });

    return { ok: true, comparison: stamped, fromCache: false, apiCallsMade: 1 };
  } finally {
    inFlightLlmTasks.delete('compare');
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case 'TAB_SCAN_START': {
          const queue = Array.isArray(message.listings)
            ? message.listings.filter((l) => l?.id && l?.url)
            : [];
          if (queue.length === 0) {
            sendResponse({ ok: false, error: 'Taranacak ilan bulunamadı.' });
            break;
          }
          // Stop any previous scan cleanly
          if (tabScanSession?.running) {
            tabScanSession.aborted = true;
            tabScanSession.waiter?.resolve({ status: 'aborted' });
          }
          const settings = await getSettings();
          const session = {
            running: true,
            aborted: false,
            openerTabId: sender?.tab?.id || null,
            workerTabId: null,
            queue,
            done: 0,
            failed: 0,
            delayMs: message.delayMs || settings.detailScanDelayMs || 3500,
            statusText: `Gerçek sekme taraması başlatılıyor (0/${queue.length})...`,
            warning: '',
            waiter: null
          };
          tabScanSession = session;
          runTabScanLoop(session);
          sendResponse({ ok: true, total: queue.length });
          break;
        }
        case 'TAB_SCAN_STOP': {
          if (tabScanSession) {
            tabScanSession.aborted = true;
            tabScanSession.waiter?.resolve({ status: 'aborted' });
          }
          sendResponse({ ok: true });
          break;
        }
        case 'TAB_SCAN_PAGE_REPORT': {
          const senderTabId = sender?.tab?.id;
          if (tabScanSession && tabScanSession.workerTabId === senderTabId && tabScanSession.waiter) {
            tabScanSession.waiter.resolve({
              status: message.pageType || 'other',
              ok: Boolean(message.ok),
              listingId: message.listingId || null
            });
          }
          sendResponse({ ok: true });
          break;
        }
        case 'GET_STATE': {
          const state = await getAllState();
          sendResponse({
            ok: true,
            settings: state.settings,
            listings: Object.values(state.listingsMap),
            profiles: state.profiles,
            notifications: state.notifications,
            favorites: state.favorites,
            seenIdsCount: state.seenIds.length,
            apiUsage: state.apiUsage,
            llmCacheKeys: Object.keys(state.llmCache),
            lastCheck: state.lastCheck
          });
          break;
        }
        case 'CLEAR_LLM_CACHE': {
          await setStorage({ [STORAGE_KEYS.LLM_CACHE]: {} });
          sendResponse({ ok: true });
          break;
        }
        case 'RESET_DAILY_USAGE': {
          const reset = normalizeUsageState({ date: '' });
          await setStorage({ [STORAGE_KEYS.API_USAGE]: reset });
          sendResponse({ ok: true, apiUsage: reset });
          break;
        }
        case 'SAVE_SETTINGS': {
          const current = await getSettings();
          const merged = { ...current, ...(message.settings || {}) };
          await setStorage({ [STORAGE_KEYS.SETTINGS]: merged });
          sendResponse({ ok: true, settings: merged });
          break;
        }
        case 'UPSERT_LISTINGS': {
          sendResponse(await handleUpsertListings(message));
          break;
        }
        case 'UPSERT_PROFILE': {
          sendResponse(await handleUpsertProfile(message));
          break;
        }
        case 'DELETE_PROFILE': {
          const state = await getAllState();
          const updated = state.profiles.filter((p) => p.id !== message.profileId);
          await setStorage({ [STORAGE_KEYS.PROFILES]: updated });
          sendResponse({ ok: true, profiles: updated });
          break;
        }
        case 'CHECK_CANDIDATE_MATCHES': {
          sendResponse(await handleCheckCandidates(message));
          break;
        }
        case 'MARK_NOTIFICATIONS_READ': {
          const state = await getAllState();
          const targetId = message.notificationId || null;
          const updated = state.notifications.map((n) =>
            !targetId || n.id === targetId || n.listingId === targetId ? { ...n, read: true } : n
          );
          await setStorage({ [STORAGE_KEYS.NOTIFICATIONS]: updated });
          const unreadCount = await updateBadgeCount(updated);
          sendResponse({ ok: true, notifications: updated, unreadCount });
          break;
        }
        case 'CLEAR_NOTIFICATIONS': {
          await setStorage({ [STORAGE_KEYS.NOTIFICATIONS]: [] });
          await updateBadgeCount([]);
          sendResponse({ ok: true, notifications: [], unreadCount: 0 });
          break;
        }
        case 'TOGGLE_FAVORITE': {
          const state = await getAllState();
          const id = String(message.listingId || '');
          const favSet = new Set(state.favorites);
          if (favSet.has(id)) favSet.delete(id);
          else if (id) favSet.add(id);
          const favorites = Array.from(favSet);
          await setStorage({ [STORAGE_KEYS.FAVORITES]: favorites });
          sendResponse({ ok: true, favorites, isFavorite: favSet.has(id) });
          break;
        }
        case 'CLEAR_LISTINGS': {
          const state = await getAllState();
          const keepFavorites = message.keepFavorites !== false;
          const favSet = new Set(state.favorites);
          const nextMap = {};
          if (keepFavorites) {
            for (const [id, item] of Object.entries(state.listingsMap)) {
              if (favSet.has(id)) nextMap[id] = item;
            }
          }
          await setStorage({ [STORAGE_KEYS.LISTINGS]: nextMap });
          sendResponse({ ok: true, remaining: Object.keys(nextMap).length });
          break;
        }
        case 'TEST_LLM': {
          const settings = message.settings ? { ...(await getSettings()), ...message.settings } : await getSettings();
          const result = await testLlmConnection(settings);
          sendResponse({ ok: true, result });
          break;
        }
        case 'LIST_GEMINI_MODELS': {
          const settings = await getSettings();
          const models = await listGeminiModels(message.apiKey || settings.geminiApiKey);
          sendResponse({ ok: true, models });
          break;
        }
        case 'LIST_OLLAMA_MODELS': {
          const settings = await getSettings();
          const models = await listOllamaModels(message.baseUrl || settings.ollamaBaseUrl);
          sendResponse({ ok: true, models });
          break;
        }
        case 'LLM_FILTER_LISTINGS': {
          sendResponse(await handleLlmFilter(message));
          break;
        }
        case 'GENERATE_REGION_REPORT': {
          sendResponse(await handleRegionReport(message));
          break;
        }
        case 'COMPARE_LISTINGS_LLM': {
          sendResponse(await handleCompareLlm(message));
          break;
        }
        case 'EXPORT_DATA': {
          const state = await getAllState();
          // Exclude API keys from export by default for safety
          const safeSettings = { ...state.settings, geminiApiKey: '', openaiApiKey: '' };
          sendResponse({
            ok: true,
            payload: {
              exportedAt: new Date().toISOString(),
              version: '1.0.0',
              settings: safeSettings,
              listings: Object.values(state.listingsMap),
              profiles: state.profiles,
              favorites: state.favorites,
              notifications: state.notifications
            }
          });
          break;
        }
        default:
          sendResponse({ ok: false, error: `Bilinmeyen mesaj tipi: ${message?.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || 'Beklenmeyen bir hata oluştu.' });
    }
  })();
  return true;
});

// Keyboard shortcut command (Alt+Shift+E)
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-assistant') return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id && tab.url && /https?:\/\/([^/]*\.)?sahibinden\.com/i.test(tab.url)) {
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_PANEL' });
    } else {
      await chrome.tabs.create({ url: 'https://www.sahibinden.com/satilik-daire/ankara' });
    }
  } catch {
    // Content script may not be loaded yet on tab
  }
});

// Notification click handler
chrome.notifications.onClicked.addListener(async (notificationId) => {
  const match = notificationId.match(/^evradari_match_(\d+)_/);
  const state = await getAllState();
  if (match) {
    const listingId = match[1];
    const notif = state.notifications.find((n) => n.listingId === listingId);
    if (notif?.url) {
      await chrome.tabs.create({ url: notif.url });
      const updated = state.notifications.map((n) =>
        n.listingId === listingId ? { ...n, read: true } : n
      );
      await setStorage({ [STORAGE_KEYS.NOTIFICATIONS]: updated });
      await updateBadgeCount(updated);
      return;
    }
  }
  await chrome.tabs.create({ url: 'https://www.sahibinden.com/' });
});

chrome.runtime.onInstalled.addListener(() => {
  updateBadgeCount();
});

chrome.runtime.onStartup.addListener(() => {
  updateBadgeCount();
});
