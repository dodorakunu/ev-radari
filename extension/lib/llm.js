import { formatTRY } from './constants.js';

export function extractJsonPayload(rawText = '') {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('LLM boş yanıt döndürdü.');

  // Try direct parse first
  try {
    return JSON.parse(text);
  } catch {
    // continue
  }

  // Strip ```json ... ``` fences
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  // Extract outermost JSON object or array
  const firstObj = text.indexOf('{');
  const firstArr = text.indexOf('[');
  let start = -1;
  let openChar = '{';
  let closeChar = '}';
  if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
    start = firstObj;
  } else if (firstArr !== -1) {
    start = firstArr;
    openChar = '[';
    closeChar = ']';
  }

  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === openChar) depth++;
        else if (ch === closeChar) {
          depth--;
          if (depth === 0) {
            const candidate = text.slice(start, i + 1);
            try {
              return JSON.parse(candidate);
            } catch {
              // Remove trailing commas before } or ]
              const cleaned = candidate.replace(/,\s*([}\]])/g, '$1');
              return JSON.parse(cleaned);
            }
          }
        }
      }
    }
  }

  throw new Error('LLM yanıtı geçerli JSON olarak ayrıştırılamadı.');
}

async function callGemini({ systemPrompt, userPrompt, settings, expectJson = true, fetchImpl = fetch }) {
  const apiKey = (settings.geminiApiKey || '').trim();
  if (!apiKey) throw new Error('Gemini API anahtarı girilmemiş. Ayarlar sekmesinden ekleyin.');
  const model = (settings.geminiModel || 'gemini-3.5-flash-lite').trim().replace(/^models\//, '');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.2,
      ...(expectJson ? { responseMimeType: 'application/json' } : {})
    }
  };

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new Error(`Gemini API yetkilendirme/istek hatası (${res.status}). API anahtarınızı ve model adını kontrol edin.`);
    }
    if (res.status === 404) {
      throw new Error(
        `Gemini modeli ("${model}") bu API anahtarı için bulunamadı (404). Ayarlar'dan "Modelleri Getir" butonuna basıp aktif bir model (örn: gemini-3.5-flash-lite) seçin.`
      );
    }
    if (res.status === 429) {
      throw new Error('Gemini API kota/hız sınırına ulaşıldı (429). Kısa bir süre bekleyip tekrar deneyin.');
    }
    throw new Error(`Gemini API hatası (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) {
    throw new Error('Gemini boş yanıt döndürdü.');
  }
  return text;
}

async function callOpenAI({ systemPrompt, userPrompt, settings, expectJson = true, fetchImpl = fetch }) {
  const apiKey = (settings.openaiApiKey || '').trim();
  const baseUrl = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const isLocal = /localhost|127\.0\.0\.1/.test(baseUrl);
  if (!apiKey && !isLocal) {
    throw new Error('OpenAI / API anahtarı girilmemiş. Ayarlar sekmesinden ekleyin.');
  }
  const model = (settings.openaiModel || 'gpt-4o-mini').trim();
  const url = `${baseUrl}/chat/completions`;

  const makePayload = (withJsonMode) => ({
    model,
    temperature: 0.2,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    ...(withJsonMode ? { response_format: { type: 'json_object' } } : {})
  });

  const headers = {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
  };

  let res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(makePayload(expectJson))
  });

  // Fallback for custom OpenAI-compatible servers that don't support response_format
  if (!res.ok && expectJson && res.status === 400) {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(makePayload(false))
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) {
      throw new Error(`OpenAI API yetkilendirme hatası (${res.status}). API anahtarınızı kontrol edin.`);
    }
    if (res.status === 429) {
      throw new Error('OpenAI API kota/hız sınırına ulaşıldı (429).');
    }
    throw new Error(`OpenAI API hatası (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('OpenAI boş yanıt döndürdü.');
  return text;
}

async function callOllama({ systemPrompt, userPrompt, settings, expectJson = true, fetchImpl = fetch }) {
  const baseUrl = (settings.ollamaBaseUrl || 'http://localhost:11434').replace(/\/+$/, '');
  const model = (settings.ollamaModel || 'qwen2.5:7b').trim();
  const url = `${baseUrl}/api/chat`;

  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        ...(expectJson ? { format: 'json' } : {}),
        options: { temperature: 0.2 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
  } catch {
    throw new Error(`Ollama sunucusuna (${baseUrl}) bağlanılamadı. Ollama'nın çalıştığından emin olun.`);
  }

  if (!res.ok) {
    if (res.status === 403) {
      throw new Error(
        'Ollama 403 CORS hatası verdi. Windows PowerShell\'de `setx OLLAMA_ORIGINS "*"` komutunu çalıştırıp Ollama uygulamasını yeniden başlatın.'
      );
    }
    if (res.status === 404) {
      throw new Error(`Ollama modeli ("${model}") bulunamadı. Önce \`ollama pull ${model}\` ile indirin veya Ayarlar'dan yüklü modelleri getirin.`);
    }
    const errText = await res.text().catch(() => '');
    throw new Error(`Ollama hatası (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.message?.content || data?.response || '';
  if (!text) throw new Error('Ollama boş yanıt döndürdü.');
  return text;
}

export async function callLlm({ systemPrompt, userPrompt, settings, expectJson = true, fetchImpl = fetch }) {
  const provider = settings?.llmProvider || 'none';
  if (provider === 'none') {
    throw new Error('LLM kapalı (Sadece Kural Tabanlı mod). Ayarlar sekmesinden Gemini, OpenAI veya Ollama seçebilirsiniz.');
  }

  let rawText = '';
  if (provider === 'gemini') {
    rawText = await callGemini({ systemPrompt, userPrompt, settings, expectJson, fetchImpl });
  } else if (provider === 'openai') {
    rawText = await callOpenAI({ systemPrompt, userPrompt, settings, expectJson, fetchImpl });
  } else if (provider === 'ollama') {
    rawText = await callOllama({ systemPrompt, userPrompt, settings, expectJson, fetchImpl });
  } else {
    throw new Error(`Desteklenmeyen LLM sağlayıcısı: ${provider}`);
  }

  return expectJson ? extractJsonPayload(rawText) : rawText;
}

export async function listGeminiModels(apiKey = '', fetchImpl = fetch) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('Önce Gemini API anahtarınızı girin.');
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
  const res = await fetchImpl(url);
  if (!res.ok) {
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new Error(`Gemini API anahtarı geçersiz veya yetkisiz (${res.status}).`);
    }
    throw new Error(`Gemini model listesi alınamadı (${res.status}).`);
  }
  const data = await res.json();
  return (data.models || [])
    .filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /^models\/gemini/i.test(m.name || '')
    )
    .map((m) => m.name.replace(/^models\//, ''))
    .sort((a, b) => b.localeCompare(a));
}

export async function listOllamaModels(baseUrl = 'http://localhost:11434', fetchImpl = fetch) {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/tags`;
  let res;
  try {
    res = await fetchImpl(url);
  } catch {
    throw new Error(`Ollama'ya (${baseUrl}) erişilemedi. Ollama çalışıyor mu?`);
  }
  if (!res.ok) {
    if (res.status === 403) {
      throw new Error('Ollama 403 CORS hatası. `setx OLLAMA_ORIGINS "*"` ayarlayıp Ollama\'yı yeniden başlatın.');
    }
    throw new Error(`Ollama model listesi alınamadı (${res.status}).`);
  }
  const data = await res.json();
  return (data.models || []).map((m) => m.name).filter(Boolean);
}

export async function testLlmConnection(settings, fetchImpl = fetch) {
  const start = Date.now();
  const json = await callLlm({
    systemPrompt: 'Sadece geçerli JSON döndür.',
    userPrompt: '{"ok": true, "message": "Bağlantı başarılı"} şeklinde yanıt ver.',
    settings,
    expectJson: true,
    fetchImpl
  });
  return {
    ok: Boolean(json?.ok !== false),
    latencyMs: Date.now() - start,
    provider: settings.llmProvider,
    model:
      settings.llmProvider === 'gemini'
        ? settings.geminiModel
        : settings.llmProvider === 'openai'
          ? settings.openaiModel
          : settings.ollamaModel
  };
}

function compactListingForPrompt(item, compact = true) {
  const floor = item.analysis?.floor || {};
  const market = item.analysis?.market || {};
  const redFlags = (item.analysis?.redFlags || []).map((r) => r.label);
  const greenFlags = (item.analysis?.greenFlags || []).map((g) => g.label);

  if (compact) {
    const obj = {
      id: item.id,
      b: (item.title || '').slice(0, 95),
      f: item.priceText || formatTRY(item.priceNum, item.currency),
      k: item.locationText || ''
    };
    if (market.pricePerSqm) obj.m2f = `${market.pricePerSqm}${market.dealLabel ? ` (${market.dealLabel})` : ''}`;
    if (item.rooms) obj.o = item.rooms;
    if (item.sqmNet || item.sqmBrut) obj.m2 = item.sqmNet || item.sqmBrut;
    if (item.floorRaw || item.totalFloorsRaw) obj.kat = `${item.floorRaw || '?'}/${item.totalFloorsRaw || '?'} (${floor.label || '?'})`;
    else obj.kat = 'detay_yok';
    if (item.buildingAge) obj.yas = item.buildingAge;
    if (item.heating) obj.isi = item.heating;
    if (item.elevator) obj.asns = item.elevator;
    if (item.creditEligible) obj.krd = item.creditEligible;
    if (item.deedStatus) obj.tpu = item.deedStatus;
    if (item.usageStatus) obj.kul = item.usageStatus;
    if (redFlags.length) obj.risk = redFlags;
    if (greenFlags.length) obj.arti = greenFlags.slice(0, 5);
    if (item.features?.length) obj.ozl = item.features.slice(0, 8);
    if (item.description) obj.ack = item.description.slice(0, 280);
    return obj;
  }

  return {
    id: item.id,
    baslik: item.title,
    fiyat: item.priceText || formatTRY(item.priceNum, item.currency),
    m2_fiyat: market.pricePerSqm ? `${market.pricePerSqm} TL/m2 (${market.dealLabel || 'Piyasa'})` : 'bilinmiyor',
    konum: item.locationText,
    tip: item.listingType,
    oda: item.rooms || '-',
    m2_net: item.sqmNet || null,
    m2_brut: item.sqmBrut || null,
    bulundugu_kat: item.floorRaw || 'detay_taranmadi',
    kat_sayisi: item.totalFloorsRaw || 'detay_taranmadi',
    kat_on_analiz: floor.label || 'bilinmiyor',
    bina_yasi: item.buildingAge || '-',
    isitma: item.heating || '-',
    asansor: item.elevator || '-',
    otopark: item.parking || '-',
    tapu: item.deedStatus || '-',
    kredi: item.creditEligible || '-',
    kullanim: item.usageStatus || '-',
    detay_var: Boolean(item.hasDetail),
    kirmizi_bayraklar: redFlags,
    olumlu_ozellikler: greenFlags,
    ozellikler: (item.features || []).slice(0, 12),
    aciklama: (item.description || '').slice(0, 450)
  };
}

export async function filterListingsWithLlm({
  listings = [],
  userQuery = '',
  settings,
  batchSize = null,
  onApiCall = null,
  fetchImpl = fetch
}) {
  if (!listings.length) return {};

  const compactMode = settings?.compactPromptMode !== false;
  const effectiveBatchSize =
    batchSize ||
    (settings?.llmProvider === 'ollama' ? 10 : Math.max(15, Number(settings?.llmBatchSize) || 25));

  const systemPrompt = `Türkiye emlak danışmanısın. Verilen ilanları kullanıcı kriterine göre değerlendir.
Kısaltmalar: b=başlık, f=fiyat, k=konum, m2f=TL/m2, o=oda, kat=kat/toplam, yas=yaş, isi=ısıtma, asns=asansör, krd=kredi, tpu=tapu, kul=kullanım, risk=kırmızı bayrak, arti=artılar, ozl=özellikler, ack=açıklama.
Kurallar:
1. En üst kat kontrolü: kat/toplam eşitse veya çatı/teras/son kat ise topFloorVerdict="evet"; N-1/N durumunda açıklamada "en üst kat değil/üstünde daire var" varsa "hayir", "son kat" varsa "evet", belirsizse "supheli", detay yoksa "bilinmiyor".
2. Açıklamadaki gizli riskleri (hisseli tapu, iskansız, kiracılı, kot/bodrum, masraflı, nakit vb.) yakala.
3. Yanıtı kısa ve öz tut (summary max 1 cümle, pros/cons max 2 kısa madde).
SADECE şu JSON şemasını döndür:
{"results":[{"id":"...","match":true,"score":85,"topFloorVerdict":"evet|hayir|supheli|bilinmiyor","summary":"...","pros":["..."],"cons":["..."],"hiddenRisks":["..."]}]}`;

  const mergedResults = {};
  const chunks = [];
  for (let i = 0; i < listings.length; i += effectiveBatchSize) {
    chunks.push(listings.slice(i, i + effectiveBatchSize));
  }

  for (const chunk of chunks) {
    const compact = chunk.map((l) => compactListingForPrompt(l, compactMode));
    const userPrompt = `Kriter: "${userQuery || 'En üst kat ve giriş/bodrum olmayan, fiyat/performans açısından en mantıklı, risksiz daireler'}"
İlanlar (${compact.length}):
${JSON.stringify(compact)}`;

    onApiCall?.();
    const parsed = await callLlm({
      systemPrompt,
      userPrompt,
      settings,
      expectJson: true,
      fetchImpl
    });

    const items = Array.isArray(parsed?.results) ? parsed.results : Array.isArray(parsed) ? parsed : [];
    for (const r of items) {
      if (!r?.id) continue;
      mergedResults[String(r.id)] = {
        match: Boolean(r.match),
        score: Math.max(0, Math.min(100, Math.round(Number(r.score) || 0))),
        topFloorVerdict: r.topFloorVerdict || 'bilinmiyor',
        summary: String(r.summary || ''),
        pros: Array.isArray(r.pros) ? r.pros.slice(0, 3).map(String) : [],
        cons: Array.isArray(r.cons) ? r.cons.slice(0, 3).map(String) : [],
        hiddenRisks: Array.isArray(r.hiddenRisks) ? r.hiddenRisks.slice(0, 3).map(String) : [],
        evaluatedAt: Date.now(),
        query: userQuery
      };
    }
  }

  return mergedResults;
}

export async function generateRegionLlmReport({
  locationLabel,
  listingType = 'satilik',
  marketStats = {},
  osmData = null,
  userQuery = '',
  settings,
  fetchImpl = fetch
}) {
  const systemPrompt = `Sen Türkiye şehirleri, semtleri ve gayrimenkul piyasası konusunda uzman bir şehir plancısı ve emlak analistisin.
Verilen gerçek piyasa istatistiklerini ve OpenStreetMap çevre/POI verilerini kullanarak o bölge için kapsamlı, objektif, pratik ve gerçekçi bir Türkçe Bölge Raporu hazırla.
Elinizde olmayan kesin rakamları uydurma; verilen verileri ve genel şehir/semt bilgini net şekilde sentezle.
SADECE şu JSON yapısında yanıt ver:
{
  "headline": "Kısa ve çarpıcı bölge özeti başlığı",
  "overallScore": 82,
  "profileSummary": "Bölgenin yaşam tarzı, yapı stoğu, demografisi ve genel karakteri (3-4 cümle)",
  "targetAudience": "Kimler için ideal? (örn. Aileler, memurlar, yatırımcılar, öğrenciler)",
  "transportAnalysis": "Ulaşım, metro/otobüs erişimi, trafik ve merkez bağlantısı değerlendirmesi",
  "marketAnalysis": "Taranan ilanların m² fiyatları ve piyasa durumuna göre değer/yatırım yorumu",
  "pros": ["Güçlü yön 1", "Güçlü yön 2", "Güçlü yön 3"],
  "cons": ["Zayıf yön 1", "Zayıf yön 2"],
  "buyerTips": ["Bu bölgede ev bakarken dikkat edilmesi gereken pratik ipucu 1", "İpucu 2", "İpucu 3"]
}`;

  const payload = {
    bolge: locationLabel,
    islem_tipi: listingType === 'kiralik' ? 'Kiralık' : 'Satılık',
    kullanici_notu: userQuery || 'Genel oturum ve fiyat/performans değerlendirmesi',
    taranan_ilan_istatistikleri: {
      ilan_sayisi: marketStats.totalListings || 0,
      medyan_fiyat: marketStats.medianPrice ? formatTRY(marketStats.medianPrice) : 'Veri yok',
      medyan_m2_fiyati: marketStats.medianPricePerSqm ? `${marketStats.medianPricePerSqm.toLocaleString('tr-TR')} TL/m²` : 'Veri yok',
      en_ust_kat_orani: marketStats.topFloorRate !== null && marketStats.topFloorRate !== undefined ? `%${marketStats.topFloorRate}` : 'Bilinmiyor',
      mahalle_dagilimi: (marketStats.neighborhoodBreakdown || []).slice(0, 6)
    },
    openstreetmap_cevre_verisi: osmData
      ? {
          yaricap_metre: osmData.radiusMeters,
          yasam_skoru: osmData.livabilityScore,
          kategoriler: osmData.summary
        }
      : 'OSM verisi alınamadı'
  };

  const result = await callLlm({
    systemPrompt,
    userPrompt: `Bölge Raporu Verileri:\n${JSON.stringify(payload, null, 2)}`,
    settings,
    expectJson: true,
    fetchImpl
  });

  return {
    headline: String(result?.headline || `${locationLabel} Bölge Raporu`),
    overallScore: Math.max(0, Math.min(100, Math.round(Number(result?.overallScore) || 70))),
    profileSummary: String(result?.profileSummary || ''),
    targetAudience: String(result?.targetAudience || ''),
    transportAnalysis: String(result?.transportAnalysis || ''),
    marketAnalysis: String(result?.marketAnalysis || ''),
    pros: Array.isArray(result?.pros) ? result.pros.map(String) : [],
    cons: Array.isArray(result?.cons) ? result.cons.map(String) : [],
    buyerTips: Array.isArray(result?.buyerTips) ? result.buyerTips.map(String) : [],
    generatedAt: Date.now()
  };
}

export async function compareListingsWithLlm({
  listings = [],
  userQuery = '',
  settings,
  fetchImpl = fetch
}) {
  if (listings.length < 2) {
    throw new Error('Karşılaştırma için en az 2 ilan seçmelisiniz.');
  }

  const systemPrompt = `Sen Türkiye emlak danışmanısın. Verilen ilanları fiyat/m², kat durumu (en üst kat/giriş kat riski), bina yaşı, kırmızı bayraklar ve kullanıcının önceliklerine göre objektif şekilde karşılaştır.
SADECE şu JSON yapısında yanıt ver:
{
  "winnerId": "en_mantikli_ilan_id",
  "verdict": "Genel karar ve neden bu ilanın öne çıktığı (2-3 cümle)",
  "ranking": [
    {
      "id": "ilan_id",
      "rank": 1,
      "summary": "Kısa kıyas yorumu",
      "bestFor": "Örn: En iyi fiyat/performans / En risksiz aile evi"
    }
  ],
  "keyTradeoffs": ["Karşılaştırmadaki temel ödünleşim 1", "Ödünleşim 2"]
}`;

  const compact = listings.slice(0, 5).map(compactListingForPrompt);
  const userPrompt = `Kullanıcı Önceliği: "${userQuery || 'En üst kat ve kırmızı bayraksız, fiyat/performans açısından en mantıklı daire'}"
Karşılaştırılacak İlanlar:
${JSON.stringify(compact)}`;

  return callLlm({
    systemPrompt,
    userPrompt,
    settings,
    expectJson: true,
    fetchImpl
  });
}
