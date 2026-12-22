import { normalizeTurkish } from './constants.js';
import { analyzeFloor } from './analyzer.js';

export const LLM_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_LLM_CACHE_ENTRIES = 600;

export function getTodayKey(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeQueryKey(query = '') {
  return normalizeTurkish(query || 'varsayilan_filtre').slice(0, 200);
}

export function buildListingCacheKey(listing = {}, userQuery = '') {
  const qKey = normalizeQueryKey(userQuery);
  const id = String(listing.id || '');
  const price = listing.priceNum || 0;
  const hasDetail = listing.hasDetail ? 1 : 0;
  const floorSig = `${listing.floorRaw || ''}/${listing.totalFloorsNum || ''}`;
  return `lf|${id}|${price}|${hasDetail}|${floorSig}|${qKey}`;
}

export function buildRegionCacheKey({ city = '', district = '', neighborhood = '', listingType = 'satilik', userQuery = '' }) {
  return `reg|${normalizeTurkish(city)}|${normalizeTurkish(district)}|${normalizeTurkish(neighborhood)}|${normalizeTurkish(listingType)}|${normalizeQueryKey(userQuery)}`;
}

export function buildCompareCacheKey(listings = [], userQuery = '') {
  const sig = listings
    .map((l) => `${l.id}:${l.priceNum || 0}:${l.hasDetail ? 1 : 0}`)
    .sort()
    .join(',');
  return `cmp|${sig}|${normalizeQueryKey(userQuery)}`;
}

export function detectQueryHardRules(userQuery = '') {
  const norm = normalizeTurkish(userQuery);
  return {
    excludeTopFloor:
      /(en ust kat olmasin|en ust kat haric|son kat olmasin|cati kati olmasin|en ust kat istemiyorum|en ust kat degil)/.test(
        norm
      ),
    excludeGroundFloor:
      /(giris kati olmasin|giris olmasin|bodrum olmasin|kot olmasin|zemin olmasin|giris\/bodrum olmasin|giris ve bodrum olmasin)/.test(
        norm
      ),
    requireCredit: /(krediye uygun|kredi cek|kredili)/.test(norm),
    excludeTenant: /(kiracisiz|kiraci olmasin|bos daire|bos olsun)/.test(norm),
    requireElevator: /(asansorlu|asansor olsun|asansor sart)/.test(norm)
  };
}

export function evaluateRulePreFilter(listing = {}, rules = {}) {
  const floor = listing.analysis?.floor || analyzeFloor(listing);
  const reasons = [];

  if (rules.excludeTopFloor && floor.isTopFloor === 'yes') {
    reasons.push(`En üst kat (${floor.label})`);
  }
  if (rules.excludeGroundFloor && floor.isGroundOrBasement === 'yes') {
    reasons.push(`Giriş/Bodrum (${floor.label})`);
  }
  if (rules.requireCredit && normalizeTurkish(listing.creditEligible || '') === 'hayir') {
    reasons.push('Krediye uygun değil');
  }
  if (rules.excludeTenant && normalizeTurkish(listing.usageStatus || '').includes('kiracili')) {
    reasons.push('Kiracılı');
  }
  if (
    rules.requireElevator &&
    normalizeTurkish(listing.elevator || '') === 'yok' &&
    floor.floorNum !== null &&
    floor.floorNum >= 2
  ) {
    reasons.push('Asansör yok');
  }

  if (reasons.length === 0) return null;

  return {
    match: false,
    score: 12,
    topFloorVerdict:
      floor.isTopFloor === 'yes'
        ? 'evet'
        : floor.isTopFloor === 'no'
          ? 'hayir'
          : floor.isTopFloor === 'possible'
            ? 'supheli'
            : 'bilinmiyor',
    summary: `API Tasarruf Ön Elemesi: ${reasons.join(', ')} nedeniyle LLM çağrısı yapılmadan elendi.`,
    pros: [],
    cons: reasons,
    hiddenRisks: [],
    source: 'rule_prefilter',
    evaluatedAt: Date.now()
  };
}

export function getEffectiveBatchSize(settings = {}) {
  const provider = settings.llmProvider || 'gemini';
  if (provider === 'ollama') {
    return Math.max(4, Math.min(15, Number(settings.ollamaBatchSize) || 10));
  }
  return Math.max(10, Math.min(40, Number(settings.llmBatchSize) || 25));
}

export function planLlmFilterBatch({
  listings = [],
  userQuery = '',
  settings = {},
  llmCache = {},
  now = Date.now()
}) {
  const cachedResults = {};
  const ruleResults = {};
  const skippedNoDetail = [];
  const pendingCandidates = [];

  const useCache = settings.enableLlmCache !== false;
  const usePreFilter = settings.smartPreFilterBeforeLlm !== false;
  const onlyDetailed = Boolean(settings.llmOnlyWithDetails);
  const hardRules = usePreFilter ? detectQueryHardRules(userQuery) : {};
  const qKey = normalizeQueryKey(userQuery);

  for (const item of listings) {
    if (!item?.id) continue;

    // 1. Check persistent cache OR existing matching llmAnalysis on the listing
    if (useCache) {
      const cacheKey = buildListingCacheKey(item, userQuery);
      const cached = llmCache[cacheKey];
      if (cached && now - (cached.evaluatedAt || 0) < LLM_CACHE_TTL_MS) {
        cachedResults[item.id] = { ...cached, fromCache: true };
        continue;
      }
      if (
        item.llmAnalysis &&
        normalizeQueryKey(item.llmAnalysis.query || '') === qKey &&
        now - (item.llmAnalysis.evaluatedAt || 0) < LLM_CACHE_TTL_MS &&
        (!item.hasDetail || (item.detailFetchedAt || 0) <= (item.llmAnalysis.evaluatedAt || 0))
      ) {
        cachedResults[item.id] = { ...item.llmAnalysis, fromCache: true };
        continue;
      }
    }

    // 2. Skip listings without details if user enabled detail-only LLM mode
    if (onlyDetailed && !item.hasDetail) {
      skippedNoDetail.push(item.id);
      continue;
    }

    // 3. Deterministic rule pre-filter (saves API calls on obvious rejections)
    if (usePreFilter) {
      const ruleHit = evaluateRulePreFilter(item, hardRules);
      if (ruleHit) {
        ruleResults[item.id] = { ...ruleHit, query: userQuery };
        continue;
      }
    }

    pendingCandidates.push(item);
  }

  // 4. Prioritize top opportunity candidates and cap per run to avoid runaway API bursts
  const maxPerRun = Math.max(1, Math.min(60, Number(settings.maxListingsPerLlmRun) || 20));
  pendingCandidates.sort(
    (a, b) => (b.analysis?.market?.opportunityScore || 50) - (a.analysis?.market?.opportunityScore || 50)
  );

  const toSend = pendingCandidates.slice(0, maxPerRun);
  const deferredCount = Math.max(0, pendingCandidates.length - toSend.length);
  const batchSize = getEffectiveBatchSize(settings);
  const estimatedApiCalls = toSend.length === 0 ? 0 : Math.ceil(toSend.length / batchSize);

  return {
    toSend,
    cachedResults,
    ruleResults,
    skippedNoDetail,
    deferredCount,
    batchSize,
    estimatedApiCalls,
    cachedCount: Object.keys(cachedResults).length,
    ruleFilteredCount: Object.keys(ruleResults).length
  };
}

export function normalizeUsageState(raw = {}, now = Date.now()) {
  const today = getTodayKey(now);
  const isSameDay = raw?.date === today;
  return {
    date: today,
    apiCallsToday: isSameDay ? Number(raw.apiCallsToday) || 0 : 0,
    cacheHitsToday: isSameDay ? Number(raw.cacheHitsToday) || 0 : 0,
    ruleSavedToday: isSameDay ? Number(raw.ruleSavedToday) || 0 : 0,
    totalApiCalls: Number(raw?.totalApiCalls) || 0,
    totalCacheHits: Number(raw?.totalCacheHits) || 0,
    totalRuleSaved: Number(raw?.totalRuleSaved) || 0,
    lastCallAt: Number(raw?.lastCallAt) || 0
  };
}

export function checkDailyBudget(rawUsage = {}, settings = {}, neededCalls = 1, now = Date.now()) {
  const usage = normalizeUsageState(rawUsage, now);
  const limit = Number(settings.dailyLlmCallLimit ?? 25);
  const minCooldownMs = Math.max(0, Number(settings.llmMinCooldownSec ?? 4) * 1000);

  if (neededCalls <= 0) {
    return { allowed: true, usage, limit, remaining: limit > 0 ? Math.max(0, limit - usage.apiCallsToday) : Infinity };
  }

  // Only enforce daily quota on cloud providers (local Ollama is free/unlimited)
  const isLocalFree = settings.llmProvider === 'ollama';

  if (!isLocalFree && limit > 0 && usage.apiCallsToday + neededCalls > limit) {
    return {
      allowed: false,
      usage,
      limit,
      remaining: Math.max(0, limit - usage.apiCallsToday),
      reason: `Günlük LLM API çağrı limitine ulaşıldı (${usage.apiCallsToday}/${limit}). Ayarlar'dan limiti artırabilir veya yarını bekleyebilirsiniz.`
    };
  }

  if (minCooldownMs > 0 && usage.lastCallAt > 0 && now - usage.lastCallAt < minCooldownMs) {
    const waitSec = Math.ceil((minCooldownMs - (now - usage.lastCallAt)) / 1000);
    return {
      allowed: false,
      usage,
      limit,
      remaining: limit > 0 ? Math.max(0, limit - usage.apiCallsToday) : Infinity,
      reason: `Aşırı API çağrısını önlemek için lütfen ${waitSec} saniye bekleyin.`
    };
  }

  return {
    allowed: true,
    usage,
    limit,
    remaining: limit > 0 ? Math.max(0, limit - usage.apiCallsToday) : Infinity
  };
}

export function applyUsageDelta(rawUsage = {}, delta = {}, now = Date.now()) {
  const usage = normalizeUsageState(rawUsage, now);
  const apiCalls = Number(delta.apiCalls) || 0;
  const cacheHits = Number(delta.cacheHits) || 0;
  const ruleSaved = Number(delta.ruleSaved) || 0;

  return {
    date: usage.date,
    apiCallsToday: usage.apiCallsToday + apiCalls,
    cacheHitsToday: usage.cacheHitsToday + cacheHits,
    ruleSavedToday: usage.ruleSavedToday + ruleSaved,
    totalApiCalls: usage.totalApiCalls + apiCalls,
    totalCacheHits: usage.totalCacheHits + cacheHits,
    totalRuleSaved: usage.totalRuleSaved + ruleSaved,
    lastCallAt: apiCalls > 0 ? now : usage.lastCallAt
  };
}

export function pruneLlmCache(cache = {}, now = Date.now()) {
  const entries = Object.entries(cache).filter(
    ([, val]) => val && now - (val.evaluatedAt || val.generatedAt || 0) < LLM_CACHE_TTL_MS
  );
  if (entries.length <= MAX_LLM_CACHE_ENTRIES) {
    return Object.fromEntries(entries);
  }
  entries.sort((a, b) => (b[1].evaluatedAt || b[1].generatedAt || 0) - (a[1].evaluatedAt || a[1].generatedAt || 0));
  return Object.fromEntries(entries.slice(0, MAX_LLM_CACHE_ENTRIES));
}
