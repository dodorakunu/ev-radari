import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonPayload,
  filterListingsWithLlm,
  generateRegionLlmReport,
  listGeminiModels,
  listOllamaModels
} from '../extension/lib/llm.js';
import {
  computeRegionStatsFromPool,
  haversineMeters,
  parseOverpassElements
} from '../extension/lib/region.js';
import { enrichListings } from '../extension/lib/analyzer.js';

test('extractJsonPayload handles raw JSON, markdown fences, prose wrappers and trailing commas', () => {
  assert.deepEqual(extractJsonPayload('{"ok": true}'), { ok: true });
  assert.deepEqual(extractJsonPayload('İşte sonuç:\n```json\n{"score": 88,}\n```'), { score: 88 });
  assert.deepEqual(extractJsonPayload('Özet: [{"id":"1","match":true}] bitti.'), [{ id: '1', match: true }]);
});

test('filterListingsWithLlm works across Gemini, OpenAI and Ollama with mocked fetch', async () => {
  const sampleListings = enrichListings([
    {
      id: '1001',
      title: 'Yaşamkent Ara Kat 3+1',
      priceNum: 4650000,
      priceText: '4.650.000 TL',
      sqmNet: 125,
      rooms: '3+1',
      floorRaw: '3',
      totalFloorsNum: 6,
      city: 'Ankara',
      district: 'Çankaya',
      neighborhood: 'Yaşamkent'
    }
  ]);

  const mockJson = JSON.stringify({
    results: [
      {
        id: '1001',
        match: true,
        score: 92,
        topFloorVerdict: 'hayir',
        summary: 'Ara kat ve kriterlere tam uyumlu.',
        pros: ['Ara kat'],
        cons: [],
        hiddenRisks: []
      }
    ]
  });

  // 1. Gemini (also verifies models/ prefix stripping)
  const geminiFetch = async (url) => {
    assert.ok(url.includes('generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'));
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: mockJson }] } }] })
    };
  };
  const gRes = await filterListingsWithLlm({
    listings: sampleListings,
    userQuery: 'en üst kat olmasın',
    settings: { llmProvider: 'gemini', geminiApiKey: 'test-key', geminiModel: 'models/gemini-3.5-flash-lite' },
    fetchImpl: geminiFetch
  });
  assert.equal(gRes['1001'].score, 92);
  assert.equal(gRes['1001'].topFloorVerdict, 'hayir');

  // 1b. listGeminiModels filters generateContent Gemini models
  const listGeminiFetch = async () => ({
    ok: true,
    json: async () => ({
      models: [
        { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }
      ]
    })
  });
  const gModels = await listGeminiModels('test-key', listGeminiFetch);
  assert.deepEqual(gModels, ['gemini-3.5-flash-lite', 'gemini-3.5-flash']);

  // 2. OpenAI
  const openaiFetch = async (url) => {
    assert.ok(url.includes('/chat/completions'));
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: mockJson } }] })
    };
  };
  const oRes = await filterListingsWithLlm({
    listings: sampleListings,
    userQuery: 'en üst kat olmasın',
    settings: { llmProvider: 'openai', openaiApiKey: 'sk-test', openaiModel: 'gpt-4o-mini' },
    fetchImpl: openaiFetch
  });
  assert.equal(oRes['1001'].match, true);

  // 3. Ollama 403 CORS guidance
  const ollama403Fetch = async () => ({ ok: false, status: 403, text: async () => 'Forbidden' });
  await assert.rejects(
    () =>
      listOllamaModels('http://localhost:11434', ollama403Fetch),
    /OLLAMA_ORIGINS/
  );
});

test('parseOverpassElements and computeRegionStatsFromPool produce accurate Ankara neighborhood data', async () => {
  const elements = [
    { lat: 39.884, lon: 32.648, tags: { railway: 'station', station: 'subway', name: 'Koru Metro' } },
    { lat: 39.883, lon: 32.647, tags: { highway: 'bus_stop', name: 'Yaşamkent Durağı' } },
    { lat: 39.885, lon: 32.645, tags: { amenity: 'school', name: 'Yaşamkent İlkokulu' } },
    { lat: 39.881, lon: 32.65, tags: { amenity: 'hospital', name: 'Özel Çankaya Hastanesi' } },
    { lat: 39.8825, lon: 32.6455, tags: { leisure: 'park', name: 'Yaşamkent Parkı' } },
    { lat: 39.882, lon: 32.649, tags: { shop: 'supermarket', name: 'Migros' } }
  ];

  const osm = parseOverpassElements(elements, 39.8821, 32.6462);
  assert.equal(osm.summary.rail.count, 1);
  assert.equal(osm.summary.rail.nearest[0].name, 'Koru Metro');
  assert.ok(osm.summary.rail.nearest[0].distanceMeters < 400);
  assert.ok(osm.livabilityScore > 0);
  assert.ok(haversineMeters(39.8821, 32.6462, 39.884, 32.648) > 150);

  const enriched = enrichListings([
    { id: '1', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Yaşamkent', priceNum: 4500000, sqmNet: 120, floorRaw: '3', totalFloorsNum: 6, hasDetail: true },
    { id: '2', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Alacaatlı', priceNum: 5600000, sqmNet: 140, floorRaw: '5', totalFloorsNum: 5, hasDetail: true }
  ]);
  const stats = computeRegionStatsFromPool(enriched, { city: 'Ankara', district: 'Çankaya' });
  assert.equal(stats.totalListings, 2);
  assert.equal(stats.topFloorRate, 50);
  assert.equal(stats.neighborhoodBreakdown.length, 2);

  // LLM region report integration
  const mockRegionFetch = async () => ({
    ok: true,
    json: async () => ({
      message: {
        content: JSON.stringify({
          headline: 'Çankaya — Aile Dostu ve Yüksek Talep Gören Bölge',
          overallScore: 86,
          profileSummary: 'Planlı yerleşim ve geniş yeşil alanlar öne çıkıyor.',
          targetAudience: 'Aileler ve kamu/özel sektör çalışanları',
          transportAnalysis: 'Koru Metro hattına erişim büyük avantaj.',
          marketAnalysis: 'm² fiyatları orta-üst segmentte istikrarlı.',
          pros: ['Metro erişimi', 'Yeni yapı stoğu'],
          cons: ['Merkeze araçla mesafe'],
          buyerTips: ['Kışın güneş alan güney/batı cephe tercih edin']
        })
      }
    })
  });

  const report = await generateRegionLlmReport({
    locationLabel: 'Ankara / Çankaya',
    marketStats: stats,
    osmData: { ...osm, radiusMeters: 1500 },
    settings: { llmProvider: 'ollama', ollamaModel: 'qwen2.5:7b' },
    fetchImpl: mockRegionFetch
  });
  assert.equal(report.overallScore, 86);
  assert.equal(report.pros.length, 2);
});
