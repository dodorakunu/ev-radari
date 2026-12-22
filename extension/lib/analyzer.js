import {
  GROUND_OR_BASEMENT_VALUES,
  TOP_FLOOR_VALUES,
  normalizeTurkish
} from './constants.js';

function parseFloorNumber(floorRaw = '') {
  const norm = normalizeTurkish(floorRaw);
  if (!norm) return null;

  if (norm.includes('bodrum')) return -2;
  const kotMatch = norm.match(/kot\s*(\d+)/);
  if (kotMatch) return -Number.parseInt(kotMatch[1], 10);

  if (
    norm.includes('zemin') ||
    norm.includes('giris') ||
    norm.includes('bahce kati') ||
    norm === '0'
  ) {
    return 0;
  }

  const numMatch = norm.match(/^(\d{1,2})\b/) || norm.match(/(\d{1,2})\.?\s*kat/);
  if (numMatch) {
    return Number.parseInt(numMatch[1], 10);
  }
  return null;
}

export function analyzeFloor(listing = {}) {
  const floorRaw = listing.floorRaw || '';
  const totalFloorsNum = Number.isFinite(listing.totalFloorsNum) ? listing.totalFloorsNum : null;
  const floorNorm = normalizeTurkish(floorRaw);
  const textCombined = normalizeTurkish(`${listing.title || ''} ${listing.description || ''}`);

  const floorNum = parseFloorNumber(floorRaw);

  // Negations in seller text (very common: "en üst kat değildir", "üzerinde dubleks var")
  const textNegatesTopFloor =
    /(en ust kat(?:i|ta|inda)? degil|son kat(?:i|ta|inda)? degil|cati kat(?:i|ta|inda)? degil|uzerinde daire|ustunde daire|uzerinde dubleks|ustunde dubleks|ustunde kat var|ara kat(?:tir|ta|tadir))/.test(
      textCombined
    );

  // Explicit positive top-floor mentions in text (handling Turkish suffixes: katı, katta, katında, kattır)
  const textSaysTopFloor =
    !textNegatesTopFloor &&
    /(\ben ust kat(?:i|ta|inda|tir|idir|tadir)?\b|\bson kat(?:i|ta|inda|tir|idir|tadir)?\b|\bcati kat(?:i|ta|inda|tir)?\b|\bcati dubleks|\bteras kat(?:i|ta|inda|tir)?\b|\bteras dubleks|\ben ustte\b)/.test(
      textCombined
    );

  const textSaysMiddleFloor = /\bara kat(?:i|ta|inda|tir|tadir)?\b/.test(textCombined);

  const textNegatesGround =
    /(giris kat(?:i|ta)? degil|zemin kat(?:i|ta)? degil|bodrum degil|kot degil|giris alti degil)/.test(textCombined);
  const textSaysGroundOrBasement =
    !textNegatesGround &&
    /(\bbodrum kat|\bgiris alti\b|\bkot\s*[1-4]\b|\bbahce kat(?:i|ta|inda)?\b|\bzemin kat(?:i|ta|inda)?\b|\byuksek giris(?:te|tir)?\b|\bduz giris(?:te|tir)?\b)/.test(
      textCombined
    );

  // Ground / Basement determination
  let isGroundOrBasement = 'unknown';
  if (GROUND_OR_BASEMENT_VALUES.some((v) => floorNorm.includes(normalizeTurkish(v)))) {
    isGroundOrBasement = 'yes';
  } else if (floorNum !== null && floorNum <= 0) {
    isGroundOrBasement = 'yes';
  } else if (floorNum !== null && floorNum >= 1) {
    isGroundOrBasement = 'no';
  } else if (textSaysGroundOrBasement) {
    isGroundOrBasement = 'yes';
  }

  // Top Floor determination
  let isTopFloor = 'unknown';
  let reason = 'Kat bilgisi ilan detayında yer alıyor';

  const explicitTopFloorAttr = TOP_FLOOR_VALUES.some((v) => floorNorm.includes(normalizeTurkish(v)));

  if (explicitTopFloorAttr) {
    isTopFloor = 'yes';
    reason = `Bulunduğu kat: ${floorRaw}`;
  } else if (floorNum !== null && totalFloorsNum !== null && totalFloorsNum > 0) {
    if (totalFloorsNum === 1) {
      isTopFloor = 'yes';
      reason = 'Tek katlı yapı (1/1)';
    } else if (floorNum >= totalFloorsNum) {
      isTopFloor = 'yes';
      reason = `${floorNum}/${totalFloorsNum} — Binanın en üst katı`;
    } else if (floorNum === totalFloorsNum - 1 && totalFloorsNum >= 3) {
      // In Turkey, sellers frequently count ground floor (zemin) in totalFloors (e.g. zemin+1+2+3 = 4 floors, so 3rd floor IS the top floor!)
      if (textSaysTopFloor) {
        isTopFloor = 'yes';
        reason = `${floorNum}/${totalFloorsNum} + Açıklamada en üst/son kat belirtilmiş`;
      } else if (textNegatesTopFloor || textSaysMiddleFloor) {
        isTopFloor = 'no';
        reason = `${floorNum}/${totalFloorsNum} — Ara kat (açıklama teyitli)`;
      } else {
        isTopFloor = 'possible';
        reason = `${floorNum}/${totalFloorsNum} — Zemin kat dahil sayılıyorsa son kat olabilir`;
      }
    } else if (floorNum < totalFloorsNum) {
      if (textSaysTopFloor) {
        isTopFloor = 'yes';
        reason = `Açıklamada en üst/son kat ifadesi geçiyor (${floorRaw}/${totalFloorsNum})`;
      } else {
        isTopFloor = 'no';
        reason = `${floorNum}/${totalFloorsNum} (Üstünde kat var)`;
      }
    }
  } else if (textSaysTopFloor) {
    isTopFloor = 'yes';
    reason = 'Başlık/açıklamada en üst veya çatı katı geçiyor';
  } else if (textNegatesTopFloor || textSaysMiddleFloor) {
    isTopFloor = 'no';
    reason = 'Açıklamada ara kat / en üst kat olmadığı belirtilmiş';
  } else if (floorRaw) {
    if (floorNorm.includes('ara kat')) {
      isTopFloor = 'no';
      reason = 'Ara kat olarak belirtilmiş';
    } else if (isGroundOrBasement === 'yes') {
      isTopFloor = 'no';
      reason = `Bulunduğu kat: ${floorRaw}`;
    } else {
      reason = `Bulunduğu kat: ${floorRaw} (Bina kat sayısı eksik)`;
    }
  }

  let isMiddleFloor = 'unknown';
  if (isTopFloor === 'no' && isGroundOrBasement === 'no') {
    isMiddleFloor = 'yes';
  } else if (isTopFloor === 'yes' || isGroundOrBasement === 'yes') {
    isMiddleFloor = 'no';
  } else if (textSaysMiddleFloor && isGroundOrBasement !== 'yes') {
    isMiddleFloor = 'yes';
  }

  // Compact UI Label
  let label = 'Detay Gerekli';
  const ratio = floorNum !== null && totalFloorsNum !== null ? ` (${floorNum}/${totalFloorsNum})` : floorRaw ? ` (${floorRaw})` : '';
  if (isTopFloor === 'yes') {
    label = `En Üst Kat${ratio}`;
  } else if (isTopFloor === 'possible') {
    label = `Son Kat Olabilir${ratio}`;
  } else if (isGroundOrBasement === 'yes') {
    label = `${floorRaw || 'Giriş/Kot'}${totalFloorsNum ? ` (/${totalFloorsNum})` : ''}`;
  } else if (isMiddleFloor === 'yes') {
    label = `Ara Kat${ratio}`;
  } else if (floorRaw) {
    label = `${floorRaw}${totalFloorsNum ? `/${totalFloorsNum}` : ''}`;
  }

  return {
    floorRaw,
    floorNum,
    totalFloorsNum,
    isTopFloor,
    isGroundOrBasement,
    isMiddleFloor,
    label,
    reason
  };
}

export function detectRedFlags(listing = {}, floorAnalysis = null) {
  const floor = floorAnalysis || analyzeFloor(listing);
  const redFlags = [];
  const greenFlags = [];

  const text = normalizeTurkish(`${listing.title || ''} ${listing.description || ''}`);
  const featuresNorm = (listing.features || []).map((f) => normalizeTurkish(f));
  const deedNorm = normalizeTurkish(listing.deedStatus || '');
  const creditNorm = normalizeTurkish(listing.creditEligible || '');
  const usageNorm = normalizeTurkish(listing.usageStatus || '');
  const elevatorNorm = normalizeTurkish(listing.elevator || '');
  const heatingNorm = normalizeTurkish(listing.heating || '');
  const parkingNorm = normalizeTurkish(listing.parking || '');
  const fromNorm = normalizeTurkish(listing.fromWho || '');
  const complexNorm = normalizeTurkish(listing.inComplex || '');

  // --- RED FLAGS ---
  if (floor.isTopFloor === 'yes') {
    redFlags.push({
      code: 'top_floor',
      label: 'En Üst Kat',
      severity: 'high',
      detail: floor.reason
    });
  } else if (floor.isTopFloor === 'possible') {
    redFlags.push({
      code: 'possible_top_floor',
      label: 'Şüpheli Son Kat',
      severity: 'medium',
      detail: floor.reason
    });
  }

  if (floor.isGroundOrBasement === 'yes') {
    const isBasement =
      normalizeTurkish(floor.floorRaw).includes('bodrum') ||
      normalizeTurkish(floor.floorRaw).includes('kot') ||
      /(\bbodrum\b|\bgiris alti\b|\bkot\s*[1-4]\b)/.test(text);
    redFlags.push({
      code: isBasement ? 'basement_kot' : 'ground_floor',
      label: isBasement ? 'Bodrum / Kot Kat' : 'Giriş / Zemin Kat',
      severity: isBasement ? 'high' : 'medium',
      detail: `Bulunduğu kat: ${floor.floorRaw || 'Giriş/Kot'}`
    });
  }

  // Deed / Tapu issues
  if (
    deedNorm.includes('hisseli') ||
    deedNorm.includes('arsa') ||
    deedNorm.includes('tapusuz') ||
    /(hisseli tapu|kooperatif hisse|arsa tapulu|tapusuz|tapu yok)/.test(text)
  ) {
    redFlags.push({
      code: 'deed_risk',
      label: 'Tapu Riski (Hisseli/Arsa)',
      severity: 'high',
      detail: listing.deedStatus || 'Açıklamada hisseli/arsa/kooperatif tapu ifadesi geçiyor'
    });
  }

  // Occupancy permit / İskan issues
  if (
    /(iskansiz|iskan yok|iskani yok|iskan alinmamis|iskani alinmamis)/.test(text) &&
    !/(iskanli|iskani var|iskani alinmis)/.test(text)
  ) {
    redFlags.push({
      code: 'no_iskan',
      label: 'İskan Sorunu',
      severity: 'high',
      detail: 'Açıklamada iskansız/iskan alınmamış ifadesi bulunuyor'
    });
  }

  // Credit eligibility
  if (
    creditNorm === 'hayir' ||
    /(krediye uygun degil|kredi cikmaz|sadece nakit|pesin satilik)/.test(text)
  ) {
    redFlags.push({
      code: 'no_credit',
      label: 'Krediye Uygun Değil',
      severity: 'medium',
      detail: listing.creditEligible === 'Hayır' ? 'Krediye Uygun: Hayır' : 'Açıklamada kredi kısıtı belirtilmiş'
    });
  }

  // Tenant inside
  if (
    usageNorm.includes('kiracili') ||
    /(kiracili|icinde kiraci|kiraci oturmaktadir|kiraci bulunmaktadir)/.test(text)
  ) {
    const hasEvictionNote = /(tahliye taahhut|tahliye edecek|cikacak)/.test(text);
    redFlags.push({
      code: 'has_tenant',
      label: hasEvictionNote ? 'Kiracılı (Tahliye Notlu)' : 'Kiracılı',
      severity: hasEvictionNote ? 'low' : 'medium',
      detail: hasEvictionNote
        ? 'Kiracılı ancak tahliye taahhüdü/çıkış notu var'
        : 'Dairede kiracı bulunuyor, tahliye sürecini kontrol edin'
    });
  }

  // High floor without elevator
  if (elevatorNorm === 'yok' && floor.floorNum !== null && floor.floorNum >= 3) {
    redFlags.push({
      code: 'no_elevator_high',
      label: `Asansörsüz ${floor.floorNum}. Kat`,
      severity: 'high',
      detail: `${floor.floorNum}. katta ve asansör yok`
    });
  }

  // Stove / No heating
  if (heatingNorm.includes('soba') || heatingNorm === 'yok') {
    redFlags.push({
      code: 'poor_heating',
      label: `Isıtma: ${listing.heating}`,
      severity: 'medium',
      detail: 'Doğalgaz / merkezi ısıtma bulunmuyor'
    });
  }

  // Renovation needed (avoid false positive on "masrafsız" / "tadilat gerektirmez")
  const saysNoRenovation = /(masrafsiz|tadilat gerektirmez|tadilatsiz|yapili|komple yenilenmis|sifir tadilat)/.test(text);
  if (
    !saysNoRenovation &&
    /(masrafli|tadilat gerekir|tadilat ister|ici yapilmali|tadilatlik|bakimsiz)/.test(text)
  ) {
    redFlags.push({
      code: 'needs_renovation',
      label: 'Tadilat Gerektirir',
      severity: 'medium',
      detail: 'Açıklamada masraf/tadilat ihtiyacı belirtilmiş'
    });
  }

  // Old building
  if (Number.isFinite(listing.buildingAgeNum) && listing.buildingAgeNum >= 25) {
    redFlags.push({
      code: 'old_building',
      label: `Eski Bina (${listing.buildingAge})`,
      severity: 'low',
      detail: '25 yaş üzeri bina: tesisat ve deprem/yapı durumunu kontrol edin'
    });
  }

  // North-only facing
  const hasNorth = featuresNorm.includes('kuzey');
  const hasWarmDir =
    featuresNorm.includes('guney') || featuresNorm.includes('dogu') || featuresNorm.includes('bati');
  if (hasNorth && !hasWarmDir) {
    redFlags.push({
      code: 'north_only',
      label: 'Sadece Kuzey Cephe',
      severity: 'low',
      detail: 'Özellikle kışın ısınma ve gün ışığı açısından dikkat'
    });
  }

  // --- GREEN FLAGS ---
  if (floor.isMiddleFloor === 'yes') {
    greenFlags.push({ code: 'middle_floor', label: 'Ara Kat' });
  }
  if (featuresNorm.includes('guney') || /\bguney cephe\b/.test(text)) {
    greenFlags.push({ code: 'south_facing', label: 'Güney Cephe' });
  }
  if (elevatorNorm === 'var') {
    greenFlags.push({ code: 'elevator', label: 'Asansörlü' });
  }
  if (heatingNorm.includes('kombi') || heatingNorm.includes('yerden') || heatingNorm.includes('merkezi')) {
    greenFlags.push({ code: 'good_heating', label: listing.heating });
  }
  if (deedNorm.includes('kat mulkiyet') || /\biskanli\b/.test(text)) {
    greenFlags.push({ code: 'kat_mulkiyeti', label: 'Kat Mülkiyetli / İskanlı' });
  }
  if (parkingNorm && parkingNorm !== 'yok') {
    greenFlags.push({ code: 'parking', label: 'Otoparklı' });
  }
  if (complexNorm === 'evet') {
    greenFlags.push({ code: 'site_ici', label: 'Site İçi' });
  }
  if (fromNorm.includes('sahibinden')) {
    greenFlags.push({ code: 'from_owner', label: 'Sahibinden (Komisyonsuz)' });
  }
  if (
    featuresNorm.some((f) => f.includes('metro') || f.includes('ankaray') || f.includes('tramvay')) ||
    /(metroya|ankaray|baskentray|tramvay).{0,25}(yurume|dk|dakika|metre|yakin)/.test(text)
  ) {
    greenFlags.push({ code: 'near_transit', label: 'Raylı Sisteme Yakın' });
  }
  if (Array.isArray(listing.priceHistory) && listing.priceHistory.length > 0) {
    const latest = listing.priceHistory[listing.priceHistory.length - 1];
    if (latest.to < latest.from) {
      const dropPct = Math.round(((latest.from - latest.to) / latest.from) * 100);
      greenFlags.push({ code: 'price_drop', label: `Fiyat Düştü (-%${dropPct})` });
    }
  }

  return { redFlags, greenFlags };
}

export function computeMedian(numbers = []) {
  const valid = numbers.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid];
}

export function computeMean(numbers = []) {
  const valid = numbers.filter((n) => Number.isFinite(n) && n > 0);
  if (valid.length === 0) return null;
  return valid.reduce((sum, n) => sum + n, 0) / valid.length;
}

function getEffectiveSqm(listing) {
  if (Number.isFinite(listing.sqmNet) && listing.sqmNet >= 15) {
    return { sqm: listing.sqmNet, type: 'Net' };
  }
  if (Number.isFinite(listing.sqmBrut) && listing.sqmBrut >= 15) {
    return { sqm: listing.sqmBrut, type: 'Brüt' };
  }
  return { sqm: null, type: '' };
}

function isSanePricePerSqm(pps, listingType) {
  if (!Number.isFinite(pps) || pps <= 0) return false;
  if (listingType === 'kiralik') return pps >= 20 && pps <= 10000;
  return pps >= 2000 && pps <= 1000000;
}

export function computeMarketStats(listings = []) {
  const byNeighborhood = new Map();
  const byDistrict = new Map();
  const byType = new Map();

  const listingMetrics = new Map();

  for (const item of listings) {
    const type = item.listingType || 'bilinmiyor';
    const { sqm, type: sqmType } = getEffectiveSqm(item);
    const isTRY = !item.currency || item.currency === 'TL';
    const pricePerSqm = isTRY && item.priceNum && sqm ? Math.round(item.priceNum / sqm) : null;

    listingMetrics.set(item.id, { sqm, sqmType, pricePerSqm });

    if (!pricePerSqm || !isSanePricePerSqm(pricePerSqm, type)) continue;

    const cityK = normalizeTurkish(item.city || '');
    const distK = normalizeTurkish(item.district || '');
    const neighK = normalizeTurkish(item.neighborhood || '');

    if (neighK) {
      const k = `${type}|${cityK}|${distK}|${neighK}`;
      if (!byNeighborhood.has(k)) byNeighborhood.set(k, []);
      byNeighborhood.get(k).push(pricePerSqm);
    }
    if (distK) {
      const k = `${type}|${cityK}|${distK}`;
      if (!byDistrict.has(k)) byDistrict.set(k, []);
      byDistrict.get(k).push(pricePerSqm);
    }
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push(pricePerSqm);
  }

  const neighborhoodSummary = {};
  for (const [k, vals] of byNeighborhood.entries()) {
    neighborhoodSummary[k] = {
      count: vals.length,
      median: Math.round(computeMedian(vals)),
      mean: Math.round(computeMean(vals)),
      min: Math.min(...vals),
      max: Math.max(...vals)
    };
  }

  const districtSummary = {};
  for (const [k, vals] of byDistrict.entries()) {
    districtSummary[k] = {
      count: vals.length,
      median: Math.round(computeMedian(vals)),
      mean: Math.round(computeMean(vals)),
      min: Math.min(...vals),
      max: Math.max(...vals)
    };
  }

  const typeSummary = {};
  for (const [k, vals] of byType.entries()) {
    typeSummary[k] = {
      count: vals.length,
      median: Math.round(computeMedian(vals)),
      mean: Math.round(computeMean(vals)),
      min: Math.min(...vals),
      max: Math.max(...vals)
    };
  }

  return {
    listingMetrics,
    neighborhoodSummary,
    districtSummary,
    typeSummary
  };
}

export function enrichListings(listings = [], favoritesSet = new Set()) {
  const stats = computeMarketStats(listings);

  return listings.map((item) => {
    const floor = analyzeFloor(item);
    const { redFlags, greenFlags } = detectRedFlags(item, floor);
    const metric = stats.listingMetrics.get(item.id) || { sqm: null, sqmType: '', pricePerSqm: null };
    const type = item.listingType || 'bilinmiyor';
    const cityK = normalizeTurkish(item.city || '');
    const distK = normalizeTurkish(item.district || '');
    const neighK = normalizeTurkish(item.neighborhood || '');

    let benchmark = null;
    let benchmarkScope = '';

    const nStat = neighK ? stats.neighborhoodSummary[`${type}|${cityK}|${distK}|${neighK}`] : null;
    const dStat = distK ? stats.districtSummary[`${type}|${cityK}|${distK}`] : null;
    const tStat = stats.typeSummary[type];

    if (nStat && nStat.count >= 3) {
      benchmark = nStat;
      benchmarkScope = item.neighborhood || 'Mahalle';
    } else if (dStat && dStat.count >= 3) {
      benchmark = dStat;
      benchmarkScope = item.district || 'İlçe';
    } else if (tStat && tStat.count >= 2) {
      benchmark = tStat;
      benchmarkScope = 'Havuz Ort.';
    }

    let diffPercent = null;
    let dealBadge = 'unknown';
    let dealLabel = '';

    if (metric.pricePerSqm && benchmark && benchmark.median > 0) {
      diffPercent = Math.round(((metric.pricePerSqm - benchmark.median) / benchmark.median) * 100);
      if (diffPercent <= -10) {
        dealBadge = 'firsat';
        dealLabel = `%${Math.abs(diffPercent)} Fırsat`;
      } else if (diffPercent <= -3) {
        dealBadge = 'uygun';
        dealLabel = `%${Math.abs(diffPercent)} Uygun`;
      } else if (diffPercent <= 8) {
        dealBadge = 'piyasa';
        dealLabel = 'Piyasa';
      } else {
        dealBadge = 'pahali';
        dealLabel = `+%${diffPercent} Pahalı`;
      }
    }

    // Composite Opportunity Score (0-100)
    let score = 55;
    if (diffPercent !== null) {
      score += Math.max(-25, Math.min(28, -diffPercent * 1.1));
    }
    if (floor.isMiddleFloor === 'yes') score += 8;
    if (floor.isTopFloor === 'yes') score -= 12;
    if (floor.isGroundOrBasement === 'yes') score -= 10;

    for (const rf of redFlags) {
      if (rf.severity === 'high') score -= 10;
      else if (rf.severity === 'medium') score -= 5;
      else score -= 2;
    }
    score += Math.min(15, greenFlags.length * 3);
    const opportunityScore = Math.max(5, Math.min(99, Math.round(score)));

    return {
      ...item,
      isFavorite: favoritesSet.has(item.id),
      analysis: {
        floor,
        redFlags,
        greenFlags,
        market: {
          pricePerSqm: metric.pricePerSqm,
          sqmUsed: metric.sqm,
          sqmType: metric.sqmType,
          benchmarkMedian: benchmark ? benchmark.median : null,
          benchmarkCount: benchmark ? benchmark.count : 0,
          benchmarkScope,
          diffPercent,
          dealBadge,
          dealLabel,
          opportunityScore
        }
      }
    };
  });
}

export function applyStructuredFilters(enrichedListings = [], filters = {}) {
  const queryNorm = normalizeTurkish(filters.textQuery || '');
  const queryTokens = queryNorm ? queryNorm.split(' ').filter((t) => t.length >= 2) : [];

  const filtered = enrichedListings.filter((item) => {
    const floor = item.analysis?.floor || analyzeFloor(item);
    const redFlags = item.analysis?.redFlags || [];
    const market = item.analysis?.market || {};

    if (filters.excludeTopFloor && floor.isTopFloor === 'yes') return false;
    if (filters.excludePossibleTopFloor && (floor.isTopFloor === 'yes' || floor.isTopFloor === 'possible')) {
      return false;
    }
    if (filters.excludeGroundFloor && floor.isGroundOrBasement === 'yes') return false;
    if (filters.hideHighRedFlags && redFlags.some((r) => r.severity === 'high')) return false;
    if (filters.onlyDeals && market.dealBadge !== 'firsat' && market.dealBadge !== 'uygun') return false;
    if (filters.onlyWithDetails && !item.hasDetail) return false;
    if (filters.onlyFavorites && !item.isFavorite) return false;
    if (filters.onlyLlmMatches && item.llmAnalysis && !item.llmAnalysis.match) return false;

    if (Number.isFinite(filters.minPrice) && filters.minPrice > 0) {
      if (!item.priceNum || item.priceNum < filters.minPrice) return false;
    }
    if (Number.isFinite(filters.maxPrice) && filters.maxPrice > 0) {
      if (!item.priceNum || item.priceNum > filters.maxPrice) return false;
    }

    const effectiveSqm = item.sqmNet || item.sqmBrut || 0;
    if (Number.isFinite(filters.minSqm) && filters.minSqm > 0) {
      if (!effectiveSqm || effectiveSqm < filters.minSqm) return false;
    }
    if (Number.isFinite(filters.maxAge) && filters.maxAge >= 0) {
      if (Number.isFinite(item.buildingAgeNum) && item.buildingAgeNum > filters.maxAge) return false;
    }
    if (filters.rooms && filters.rooms !== 'all') {
      if (normalizeTurkish(item.rooms || '') !== normalizeTurkish(filters.rooms)) return false;
    }

    if (queryTokens.length > 0) {
      const hay = normalizeTurkish(
        `${item.title || ''} ${item.locationText || ''} ${item.description || ''} ${(item.features || []).join(' ')} ${item.heating || ''} ${item.floorRaw || ''}`
      );
      if (!queryTokens.every((t) => hay.includes(t))) return false;
    }

    return true;
  });

  const sortBy = filters.sortBy || 'smart';
  filtered.sort((a, b) => {
    if (sortBy === 'llm') {
      const sa = a.llmAnalysis?.score ?? -1;
      const sb = b.llmAnalysis?.score ?? -1;
      if (sb !== sa) return sb - sa;
      return (b.analysis?.market?.opportunityScore || 0) - (a.analysis?.market?.opportunityScore || 0);
    }
    if (sortBy === 'price_asc') {
      return (a.priceNum || Infinity) - (b.priceNum || Infinity);
    }
    if (sortBy === 'price_desc') {
      return (b.priceNum || 0) - (a.priceNum || 0);
    }
    if (sortBy === 'pps_asc') {
      return (a.analysis?.market?.pricePerSqm || Infinity) - (b.analysis?.market?.pricePerSqm || Infinity);
    }
    // 'smart' (opportunityScore + LLM boost if present)
    const scoreA =
      a.llmAnalysis?.score !== undefined
        ? a.llmAnalysis.score * 0.65 + (a.analysis?.market?.opportunityScore || 50) * 0.35
        : a.analysis?.market?.opportunityScore || 50;
    const scoreB =
      b.llmAnalysis?.score !== undefined
        ? b.llmAnalysis.score * 0.65 + (b.analysis?.market?.opportunityScore || 50) * 0.35
        : b.analysis?.market?.opportunityScore || 50;
    return scoreB - scoreA;
  });

  return filtered;
}
