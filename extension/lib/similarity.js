import { normalizeTurkish } from './constants.js';
import { analyzeFloor, computeMedian } from './analyzer.js';

export function buildCheckUrl(searchUrl = '') {
  try {
    const parsed = new URL(searchUrl);
    // Always fetch page 1 sorted by newest listing date for catching fresh listings
    parsed.searchParams.delete('pagingOffset');
    parsed.searchParams.set('sorting', 'date_desc');
    return parsed.toString();
  } catch {
    return searchUrl;
  }
}

function makeProfileKey(parts = {}) {
  return normalizeTurkish(
    `${parts.listingType || ''}|${parts.city || ''}|${parts.district || ''}|${(parts.neighborhoods || []).join(',')}|${(parts.rooms || []).join(',')}`
  );
}

export function buildProfileFromSearch(searchData = {}, activeFilters = {}, existingProfile = null) {
  const listings = searchData.listings || [];
  const loc = searchData.locationContext || {};
  const urlParams = searchData.urlParams || {};

  // Prefer properly accented Turkish DOM location strings from listings when available
  const dominantCity = mostCommonValue(listings.map((l) => l.city));
  const dominantDistrict = mostCommonValue(listings.map((l) => l.district));
  const city =
    (dominantCity && (!loc.city || normalizeTurkish(dominantCity) === normalizeTurkish(loc.city))
      ? dominantCity
      : loc.city || dominantCity) ||
    existingProfile?.city ||
    '';
  const district =
    (dominantDistrict && (!loc.district || normalizeTurkish(dominantDistrict) === normalizeTurkish(loc.district))
      ? dominantDistrict
      : loc.district || dominantDistrict) ||
    existingProfile?.district ||
    '';

  const neighCounts = new Map();
  if (loc.neighborhood) neighCounts.set(loc.neighborhood, 10);
  for (const l of listings) {
    if (l.neighborhood) {
      neighCounts.set(l.neighborhood, (neighCounts.get(l.neighborhood) || 0) + 1);
    }
  }
  const topNeighborhoods = Array.from(neighCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name]) => name);

  const listingType =
    searchData.listingType && searchData.listingType !== 'bilinmiyor'
      ? searchData.listingType
      : mostCommonValue(listings.map((l) => l.listingType).filter((t) => t && t !== 'bilinmiyor')) ||
        existingProfile?.listingType ||
        'satilik';

  const prices = listings.map((l) => l.priceNum).filter((n) => Number.isFinite(n) && n > 0);
  const sqms = listings
    .map((l) => l.sqmNet || l.sqmBrut)
    .filter((n) => Number.isFinite(n) && n >= 15);
  const roomSet = new Set();
  if (activeFilters.rooms && activeFilters.rooms !== 'all') {
    roomSet.add(activeFilters.rooms);
  } else {
    const dominantRoom = mostCommonValue(listings.map((l) => l.rooms));
    const distinctRooms = new Set(listings.map((l) => l.rooms).filter(Boolean));
    // Only lock room preference if user filtered to 1-2 room types
    if (distinctRooms.size > 0 && distinctRooms.size <= 2) {
      distinctRooms.forEach((r) => roomSet.add(r));
    } else if (dominantRoom && existingProfile?.rooms?.includes(dominantRoom)) {
      roomSet.add(dominantRoom);
    }
  }

  const priceMin = activeFilters.minPrice || urlParams.priceMin || existingProfile?.priceMin || null;
  const priceMax = activeFilters.maxPrice || urlParams.priceMax || existingProfile?.priceMax || null;
  const targetMedianPrice = computeMedian(prices) || existingProfile?.targetMedianPrice || null;
  const targetMedianSqm = computeMedian(sqms) || existingProfile?.targetMedianSqm || null;
  const sqmMin = activeFilters.minSqm || urlParams.sqmMin || existingProfile?.sqmMin || null;
  const sqmMax = urlParams.sqmMax || existingProfile?.sqmMax || null;

  const rooms = Array.from(roomSet);
  const key = makeProfileKey({ listingType, city, district, neighborhoods: topNeighborhoods.slice(0, 2), rooms });

  const typeLabel = listingType === 'kiralik' ? 'Kiralık' : listingType === 'satilik' ? 'Satılık' : 'Emlak';
  const locLabel = [city, district, loc.neighborhood].filter(Boolean).join(' / ') || 'Genel Arama';
  const roomLabel = rooms.length > 0 ? ` (${rooms.join(', ')})` : '';
  const name = existingProfile?.pinned && existingProfile?.name
    ? existingProfile.name
    : `${locLabel} — ${typeLabel}${roomLabel}`;

  return {
    id: existingProfile?.id || `prof_${hashString(key || searchData.pageUrl || String(Date.now()))}`,
    key,
    name,
    searchUrl: searchData.pageUrl || existingProfile?.searchUrl || '',
    checkUrl: buildCheckUrl(searchData.pageUrl || existingProfile?.searchUrl || ''),
    listingType,
    city,
    district,
    neighborhoods: topNeighborhoods,
    priceMin,
    priceMax,
    targetMedianPrice: targetMedianPrice ? Math.round(targetMedianPrice) : null,
    sqmMin,
    sqmMax,
    targetMedianSqm: targetMedianSqm ? Math.round(targetMedianSqm) : null,
    rooms,
    excludeTopFloor:
      activeFilters.excludeTopFloor !== undefined
        ? Boolean(activeFilters.excludeTopFloor)
        : existingProfile?.excludeTopFloor ?? true,
    excludeGroundFloor:
      activeFilters.excludeGroundFloor !== undefined
        ? Boolean(activeFilters.excludeGroundFloor)
        : existingProfile?.excludeGroundFloor ?? false,
    customPrompt: activeFilters.customPrompt || existingProfile?.customPrompt || '',
    autoWatch: existingProfile?.autoWatch ?? true,
    pinned: existingProfile?.pinned ?? false,
    createdAt: existingProfile?.createdAt || Date.now(),
    updatedAt: Date.now(),
    lastCheckedAt: existingProfile?.lastCheckedAt || 0
  };
}

function extractPromptKeywords(prompt = '') {
  const stopWords = new Set([
    've', 'veya', 'ile', 'icin', 'olsun', 'olmasin', 'bir', 'bu', 'su', 'gibi', 'en', 'cok',
    'az', 'daire', 'ev', 'satilik', 'kiralik', 'ariyorum', 'istiyorum', 'tercihen', 'mumkunse',
    'kat', 'ust', 'alt', 'yakini', 'yakin', 'olan', 'olmayan', 'fiyat', 'tl', 'milyon'
  ]);
  return normalizeTurkish(prompt)
    .replace(/[^a-z0-9+\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w))
    .slice(0, 12);
}

export function computeSimilarity(listing = {}, profile = {}, likedListings = []) {
  const matchedReasons = [];
  const penalties = [];

  // Mandatory listing type gate when both are known
  if (
    profile.listingType &&
    profile.listingType !== 'bilinmiyor' &&
    listing.listingType &&
    listing.listingType !== 'bilinmiyor' &&
    profile.listingType !== listing.listingType
  ) {
    return {
      score: 0,
      matchedReasons: [],
      penalties: ['İlan tipi uyuşmuyor'],
      isMatch: false
    };
  }

  let score = 0;

  // 1. Location match (up to 32 points)
  const lCity = normalizeTurkish(listing.city || '');
  const lDist = normalizeTurkish(listing.district || '');
  const lNeigh = normalizeTurkish(listing.neighborhood || '');
  const pCity = normalizeTurkish(profile.city || '');
  const pDist = normalizeTurkish(profile.district || '');
  const pNeighs = (profile.neighborhoods || []).map((n) => normalizeTurkish(n));

  if (pNeighs.length > 0 && lNeigh && pNeighs.some((n) => lNeigh.includes(n) || n.includes(lNeigh))) {
    score += 32;
    matchedReasons.push(`Aynı mahalle (${listing.neighborhood})`);
  } else if (pDist && lDist && (lDist === pDist || lDist.includes(pDist) || pDist.includes(lDist))) {
    score += 24;
    matchedReasons.push(`Aynı ilçe (${listing.district})`);
  } else if (pCity && lCity && lCity === pCity) {
    if (pDist && lDist && lDist !== pDist) {
      score += 4;
      penalties.push(`Farklı ilçe (${listing.district})`);
    } else {
      score += 14;
      matchedReasons.push(`Aynı şehir (${listing.city})`);
    }
  } else if (pCity && lCity && lCity !== pCity) {
    return {
      score: 5,
      matchedReasons: [],
      penalties: ['Farklı şehir'],
      isMatch: false
    };
  } else {
    // Location wasn't restricted in profile
    score += 15;
  }

  // 2. Price match (up to 28 points)
  const sameTypeLiked = likedListings.filter((l) => !profile.listingType || l.listingType === profile.listingType);
  const likedMedianPrice = computeMedian(sameTypeLiked.map((l) => l.priceNum));
  const refPrice = likedMedianPrice || profile.targetMedianPrice || null;

  if (listing.priceNum) {
    const withinMin = !profile.priceMin || listing.priceNum >= profile.priceMin * 0.92;
    const withinMax = !profile.priceMax || listing.priceNum <= profile.priceMax * 1.05;

    if (profile.priceMin || profile.priceMax) {
      if (withinMin && withinMax) {
        score += 26;
        matchedReasons.push('Bütçe aralığında');
      } else if (profile.priceMax && listing.priceNum > profile.priceMax * 1.25) {
        score -= 18;
        penalties.push('Bütçe üstü');
      } else {
        score += 8;
      }
    } else if (refPrice) {
      const ratioDiff = Math.abs(listing.priceNum - refPrice) / refPrice;
      if (ratioDiff <= 0.15) {
        score += 26;
        matchedReasons.push('Aranan fiyat bandında');
      } else if (ratioDiff <= 0.30) {
        score += 16;
        matchedReasons.push('Yakın fiyat bandında');
      } else if (listing.priceNum < refPrice * 0.70) {
        score += 20;
        matchedReasons.push('Ortalamadan düşük fiyat');
      } else {
        score -= 8;
        penalties.push('Fiyat ortalamadan yüksek');
      }
    } else {
      score += 15;
    }
  } else {
    score += 10;
  }

  // 3. Room count match (up to 20 points)
  const likedRooms = new Set(sameTypeLiked.map((l) => normalizeTurkish(l.rooms || '')).filter(Boolean));
  const profileRooms = new Set((profile.rooms || []).map((r) => normalizeTurkish(r)).filter(Boolean));
  const targetRooms = profileRooms.size > 0 ? profileRooms : likedRooms;
  const lRoom = normalizeTurkish(listing.rooms || '');

  if (targetRooms.size > 0 && lRoom) {
    if (targetRooms.has(lRoom)) {
      score += 20;
      matchedReasons.push(`${listing.rooms} oda uyumlu`);
    } else {
      const lRoomNum = Number.parseInt(lRoom, 10);
      const adjacent = Array.from(targetRooms).some((r) => Math.abs(Number.parseInt(r, 10) - lRoomNum) === 1);
      if (adjacent) {
        score += 8;
      } else {
        score -= 8;
        penalties.push(`Farklı oda (${listing.rooms})`);
      }
    }
  } else {
    score += 12;
  }

  // 4. Area m² match (up to 14 points)
  const lSqm = listing.sqmNet || listing.sqmBrut || null;
  const likedMedianSqm = computeMedian(sameTypeLiked.map((l) => l.sqmNet || l.sqmBrut));
  const refSqm = likedMedianSqm || profile.targetMedianSqm || null;

  if (lSqm) {
    if (profile.sqmMin && lSqm < profile.sqmMin * 0.9) {
      score -= 10;
      penalties.push('m² küçük');
    } else if (profile.sqmMax && lSqm > profile.sqmMax * 1.15) {
      score += 4;
    } else if (refSqm) {
      const sqmDiff = Math.abs(lSqm - refSqm) / refSqm;
      if (sqmDiff <= 0.18) {
        score += 14;
        matchedReasons.push(`${lSqm} m² benzer büyüklük`);
      } else if (sqmDiff <= 0.32) {
        score += 8;
      }
    } else {
      score += 10;
    }
  } else {
    score += 6;
  }

  // 5. Floor preferences & text clues (+6 to -30)
  const floor = listing.analysis?.floor || analyzeFloor(listing);
  if (profile.excludeTopFloor && floor.isTopFloor === 'yes') {
    score -= 30;
    penalties.push('En üst kat (hariç tutuldu)');
  } else if (floor.isMiddleFloor === 'yes') {
    score += 6;
    matchedReasons.push('Ara kat');
  }

  if (profile.excludeGroundFloor && floor.isGroundOrBasement === 'yes') {
    score -= 22;
    penalties.push('Giriş/bodrum kat');
  }

  // 6. Custom prompt keyword boost (up to +10)
  const keywords = extractPromptKeywords(profile.customPrompt || '');
  if (keywords.length > 0) {
    const hay = normalizeTurkish(
      `${listing.title || ''} ${listing.description || ''} ${(listing.features || []).join(' ')}`
    );
    const hits = keywords.filter((kw) => hay.includes(kw));
    if (hits.length > 0) {
      score += Math.min(10, hits.length * 4);
      matchedReasons.push(`Kriter eşleşmesi: ${hits.slice(0, 3).join(', ')}`);
    }
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score: finalScore,
    matchedReasons: matchedReasons.slice(0, 4),
    penalties,
    isMatch: finalScore >= 65
  };
}

export function findNewSimilarMatches({
  candidates = [],
  profiles = [],
  seenIds = new Set(),
  likedListings = [],
  threshold = 65
}) {
  const activeProfiles = profiles.filter((p) => p.autoWatch !== false);
  if (activeProfiles.length === 0 || candidates.length === 0) return [];

  const matches = [];
  for (const listing of candidates) {
    if (!listing?.id || seenIds.has(listing.id)) continue;

    let best = null;
    for (const profile of activeProfiles) {
      const sim = computeSimilarity(listing, profile, likedListings);
      if (sim.score >= threshold && (!best || sim.score > best.score)) {
        best = {
          id: `notif_${listing.id}`,
          listingId: listing.id,
          title: listing.title,
          url: listing.url,
          priceText: listing.priceText,
          priceNum: listing.priceNum,
          locationText: listing.locationText,
          rooms: listing.rooms,
          sqm: listing.sqmNet || listing.sqmBrut || null,
          thumbnail: listing.thumbnail || '',
          profileId: profile.id,
          profileName: profile.name,
          similarityScore: sim.score,
          matchedReasons: sim.matchedReasons,
          foundAt: Date.now(),
          read: false
        };
      }
    }

    if (best) matches.push(best);
  }

  matches.sort((a, b) => b.similarityScore - a.similarityScore);
  return matches;
}

function mostCommonValue(arr = []) {
  const counts = new Map();
  for (const raw of arr) {
    if (!raw) continue;
    counts.set(raw, (counts.get(raw) || 0) + 1);
  }
  let bestVal = '';
  let bestCount = 0;
  for (const [val, count] of counts.entries()) {
    if (count > bestCount) {
      bestVal = val;
      bestCount = count;
    }
  }
  return bestVal;
}

function hashString(str = '') {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}
