import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUsageDelta,
  buildCompareCacheKey,
  buildListingCacheKey,
  buildRegionCacheKey,
  checkDailyBudget,
  planLlmFilterBatch
} from '../extension/lib/savings.js';
import { enrichListings } from '../extension/lib/analyzer.js';
import { filterListingsWithLlm } from '../extension/lib/llm.js';

test('planLlmFilterBatch uses cache, rule pre-filtering and mega-batching to minimize API calls', () => {
  const now = Date.now();
  const query = 'En üst kat olmasın, giriş olmasın, krediye uygun ara kat 3+1';

  const rawListings = [
    // 1. Definite top floor -> eliminated by rule pre-filter (0 API calls!)
    {
      id: 'top1',
      title: 'En Üst Kat 3+1',
      priceNum: 4500000,
      sqmNet: 120,
      floorRaw: '5',
      totalFloorsNum: 5,
      creditEligible: 'Evet',
      hasDetail: true
    },
    // 2. Credit not eligible -> eliminated by rule pre-filter (0 API calls!)
    {
      id: 'nocred1',
      title: 'Nakit Satılık 3+1',
      priceNum: 3900000,
      sqmNet: 120,
      floorRaw: '2',
      totalFloorsNum: 5,
      creditEligible: 'Hayır',
      hasDetail: true
    },
    // 3. Already cached for this exact listing state & query -> 0 API calls!
    {
      id: 'cached1',
      title: 'Ara Kat Güney 3+1',
      priceNum: 4600000,
      sqmNet: 125,
      floorRaw: '3',
      totalFloorsNum: 6,
      creditEligible: 'Evet',
      hasDetail: true
    },
    // 4-23. Twenty fresh valid candidates -> packed into ONE SINGLE Gemini API call (batchSize=25)!
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `fresh_${i + 1}`,
      title: `Yaşamkent Ara Kat ${i + 1}`,
      priceNum: 4200000 + i * 50000,
      sqmNet: 125,
      floorRaw: '2',
      totalFloorsNum: 6,
      creditEligible: 'Evet',
      hasDetail: true
    }))
  ];

  const enriched = enrichListings(rawListings);
  const cachedListing = enriched.find((l) => l.id === 'cached1');
  const cacheKey = buildListingCacheKey(cachedListing, query);
  const llmCache = {
    [cacheKey]: {
      match: true,
      score: 91,
      topFloorVerdict: 'hayir',
      summary: 'Önbellekten gelen sonuç',
      evaluatedAt: now - 60_000,
      query
    }
  };

  const plan = planLlmFilterBatch({
    listings: enriched,
    userQuery: query,
    settings: {
      llmProvider: 'gemini',
      enableLlmCache: true,
      smartPreFilterBeforeLlm: true,
      llmBatchSize: 25,
      maxListingsPerLlmRun: 20
    },
    llmCache,
    now
  });

  assert.equal(plan.cachedCount, 1);
  assert.equal(plan.ruleFilteredCount, 2);
  assert.equal(plan.toSend.length, 20);
  assert.equal(plan.estimatedApiCalls, 1); // 20 listings in 1 single API call!
  assert.equal(plan.ruleResults.top1.match, false);
  assert.equal(plan.ruleResults.nocred1.match, false);

  // If cached listing changes price or gets detail later, cache key invalidates automatically!
  const changedKey = buildListingCacheKey({ ...cachedListing, priceNum: 4100000 }, query);
  assert.notEqual(changedKey, cacheKey);
});

test('planLlmFilterBatch respects llmOnlyWithDetails and maxListingsPerLlmRun cap', () => {
  const enriched = enrichListings([
    { id: 'nodet1', priceNum: 4000000, sqmBrut: 120, hasDetail: false },
    { id: 'det1', priceNum: 4000000, sqmNet: 120, floorRaw: '2', totalFloorsNum: 5, hasDetail: true },
    { id: 'det2', priceNum: 4500000, sqmNet: 120, floorRaw: '3', totalFloorsNum: 5, hasDetail: true }
  ]);

  const plan = planLlmFilterBatch({
    listings: enriched,
    userQuery: 'ara kat',
    settings: {
      llmProvider: 'gemini',
      llmOnlyWithDetails: true,
      maxListingsPerLlmRun: 1
    }
  });

  assert.deepEqual(plan.skippedNoDetail, ['nodet1']);
  assert.equal(plan.toSend.length, 1);
  assert.equal(plan.deferredCount, 1);
  assert.equal(plan.estimatedApiCalls, 1);
});

test('checkDailyBudget enforces daily limit, cooldown, date rollover and exempts local Ollama', () => {
  const day1 = new Date('2026-12-22T12:00:00Z').getTime();
  const day2 = new Date('2026-12-23T09:00:00Z').getTime();

  let usage = applyUsageDelta({}, { apiCalls: 25, cacheHits: 10, ruleSaved: 5 }, day1);
  assert.equal(usage.apiCallsToday, 25);

  // Blocked at daily limit on Gemini
  const blocked = checkDailyBudget(
    usage,
    { llmProvider: 'gemini', dailyLlmCallLimit: 25, llmMinCooldownSec: 0 },
    1,
    day1 + 10_000
  );
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reason, /limitine ulaşıldı/i);

  // Allowed on Ollama (local free)
  const ollamaOk = checkDailyBudget(
    usage,
    { llmProvider: 'ollama', dailyLlmCallLimit: 25, llmMinCooldownSec: 0 },
    1,
    day1 + 10_000
  );
  assert.equal(ollamaOk.allowed, true);

  // Blocked by short cooldown right after a call
  const cooldownBlocked = checkDailyBudget(
    usage,
    { llmProvider: 'gemini', dailyLlmCallLimit: 50, llmMinCooldownSec: 5 },
    1,
    day1 + 1000
  );
  assert.equal(cooldownBlocked.allowed, false);
  assert.match(cooldownBlocked.reason, /saniye bekleyin/i);

  // Automatically resets next calendar day!
  const nextDayOk = checkDailyBudget(
    usage,
    { llmProvider: 'gemini', dailyLlmCallLimit: 25, llmMinCooldownSec: 5 },
    1,
    day2
  );
  assert.equal(nextDayOk.allowed, true);
  assert.equal(nextDayOk.usage.apiCallsToday, 0);
});

test('filterListingsWithLlm sends 20 listings in 1 single API call with compact prompt', async () => {
  const listings = enrichListings(
    Array.from({ length: 20 }, (_, i) => ({
      id: String(2000 + i),
      title: `Ankara Daire ${i}`,
      priceNum: 4500000,
      sqmNet: 120,
      floorRaw: '2',
      totalFloorsNum: 5,
      description: 'A'.repeat(600),
      hasDetail: true
    }))
  );

  let httpCalls = 0;
  let capturedPromptLength = 0;
  const mockFetch = async (_url, init) => {
    httpCalls++;
    capturedPromptLength = init.body.length;
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    results: listings.map((l) => ({
                      id: l.id,
                      match: true,
                      score: 80,
                      topFloorVerdict: 'hayir',
                      summary: 'Uygun',
                      pros: [],
                      cons: [],
                      hiddenRisks: []
                    }))
                  })
                }
              ]
            }
          }
        ]
      })
    };
  };

  let trackedCalls = 0;
  const res = await filterListingsWithLlm({
    listings,
    userQuery: 'ara kat',
    settings: {
      llmProvider: 'gemini',
      geminiApiKey: 'key',
      geminiModel: 'gemini-3.5-flash-lite',
      llmBatchSize: 25,
      compactPromptMode: true
    },
    onApiCall: () => trackedCalls++,
    fetchImpl: mockFetch
  });

  assert.equal(httpCalls, 1);
  assert.equal(trackedCalls, 1);
  assert.equal(Object.keys(res).length, 20);
  // Compact payload for 20 listings stays small (< 12 KB)
  assert.ok(capturedPromptLength < 12000);

  // Verify region & compare cache key determinism
  const r1 = buildRegionCacheKey({ city: 'Ankara', district: 'Çankaya', userQuery: 'Aile' });
  const r2 = buildRegionCacheKey({ city: 'ankara', district: 'cankaya', userQuery: 'aile' });
  assert.equal(r1, r2);

  const c1 = buildCompareCacheKey([{ id: '2', priceNum: 100 }, { id: '1', priceNum: 200 }], 'test');
  const c2 = buildCompareCacheKey([{ id: '1', priceNum: 200 }, { id: '2', priceNum: 100 }], 'test');
  assert.equal(c1, c2);
});
