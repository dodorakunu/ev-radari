import { normalizeTurkish } from './constants.js';
import { computeMean, computeMedian } from './analyzer.js';

export function computeRegionStatsFromPool(enrichedListings = [], locationQuery = {}) {
  const qCity = normalizeTurkish(locationQuery.city || '');
  const qDistrict = normalizeTurkish(locationQuery.district || '');
  const qNeighborhood = normalizeTurkish(locationQuery.neighborhood || '');

  let scoped = enrichedListings.filter((item) => {
    if (qCity && item.city && !normalizeTurkish(item.city).includes(qCity)) return false;
    if (qDistrict && item.district && !normalizeTurkish(item.district).includes(qDistrict)) return false;
    if (qNeighborhood && item.neighborhood && !normalizeTurkish(item.neighborhood).includes(qNeighborhood)) return false;
    return true;
  });

  // Fallback to district or whole pool if exact neighborhood has too few entries
  if (scoped.length === 0 && qDistrict) {
    scoped = enrichedListings.filter(
      (item) => normalizeTurkish(item.district || '').includes(qDistrict)
    );
  }
  if (scoped.length === 0) {
    scoped = enrichedListings;
  }

  const prices = scoped.map((l) => l.priceNum).filter((n) => Number.isFinite(n) && n > 0);
  const ppsList = scoped
    .map((l) => l.analysis?.market?.pricePerSqm)
    .filter((n) => Number.isFinite(n) && n > 0);

  const floorKnown = scoped.filter(
    (l) => l.analysis?.floor?.isTopFloor && l.analysis.floor.isTopFloor !== 'unknown'
  );
  const topFloorCount = floorKnown.filter((l) => l.analysis.floor.isTopFloor === 'yes').length;
  const redFlagCount = scoped.filter((l) => (l.analysis?.redFlags || []).length > 0).length;

  // Room distribution
  const roomMap = new Map();
  for (const item of scoped) {
    const r = item.rooms || 'Belirsiz';
    if (!roomMap.has(r)) roomMap.set(r, []);
    roomMap.get(r).push(item.priceNum);
  }
  const roomDistribution = Array.from(roomMap.entries())
    .map(([rooms, rPrices]) => ({
      rooms,
      count: rPrices.length,
      medianPrice: Math.round(computeMedian(rPrices) || 0)
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // Neighborhood breakdown
  const neighMap = new Map();
  for (const item of scoped) {
    const name = item.neighborhood || item.district || 'Diğer';
    if (!neighMap.has(name)) neighMap.set(name, { prices: [], pps: [] });
    if (item.priceNum) neighMap.get(name).prices.push(item.priceNum);
    if (item.analysis?.market?.pricePerSqm) neighMap.get(name).pps.push(item.analysis.market.pricePerSqm);
  }
  const neighborhoodBreakdown = Array.from(neighMap.entries())
    .map(([name, data]) => ({
      name,
      count: data.prices.length || data.pps.length,
      medianPrice: Math.round(computeMedian(data.prices) || 0),
      medianPricePerSqm: Math.round(computeMedian(data.pps) || 0)
    }))
    .filter((n) => n.count > 0)
    .sort((a, b) => b.medianPricePerSqm - a.medianPricePerSqm)
    .slice(0, 10);

  // Top deals
  const topDeals = [...scoped]
    .filter((l) => l.analysis?.market?.diffPercent !== null && l.analysis?.market?.diffPercent !== undefined)
    .sort((a, b) => (a.analysis.market.diffPercent ?? 999) - (b.analysis.market.diffPercent ?? 999))
    .slice(0, 4)
    .map((l) => ({
      id: l.id,
      title: l.title,
      url: l.url,
      priceText: l.priceText,
      pricePerSqm: l.analysis.market.pricePerSqm,
      diffPercent: l.analysis.market.diffPercent,
      floorLabel: l.analysis.floor.label,
      locationText: l.locationText
    }));

  return {
    totalListings: scoped.length,
    withDetailCount: scoped.filter((l) => l.hasDetail).length,
    medianPrice: prices.length ? Math.round(computeMedian(prices)) : null,
    minPrice: prices.length ? Math.min(...prices) : null,
    maxPrice: prices.length ? Math.max(...prices) : null,
    medianPricePerSqm: ppsList.length ? Math.round(computeMedian(ppsList)) : null,
    meanPricePerSqm: ppsList.length ? Math.round(computeMean(ppsList)) : null,
    minPricePerSqm: ppsList.length ? Math.min(...ppsList) : null,
    maxPricePerSqm: ppsList.length ? Math.max(...ppsList) : null,
    floorKnownCount: floorKnown.length,
    topFloorCount,
    topFloorRate: floorKnown.length ? Math.round((topFloorCount / floorKnown.length) * 100) : null,
    redFlagRate: scoped.length ? Math.round((redFlagCount / scoped.length) * 100) : 0,
    roomDistribution,
    neighborhoodBreakdown,
    topDeals
  };
}

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function geocodeTurkishLocation({ city, district, neighborhood }, fetchImpl = fetch) {
  const queries = [];
  const cleanNeigh = (neighborhood || '').replace(/\b(mh\.?|mah\.?|mahallesi)\b/gi, '').trim();

  if (cleanNeigh && district && city) {
    queries.push(`${cleanNeigh}, ${district}, ${city}, Turkey`);
  }
  if (district && city) {
    queries.push(`${district}, ${city}, Turkey`);
  }
  if (city) {
    queries.push(`${city}, Turkey`);
  }

  for (const q of queries) {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=tr&accept-language=tr&q=${encodeURIComponent(q)}`;
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) continue;
      const results = await res.json();
      if (Array.isArray(results) && results.length > 0) {
        const best = results[0];
        const lat = Number.parseFloat(best.lat);
        const lon = Number.parseFloat(best.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          return {
            lat,
            lon,
            displayName: best.display_name || q,
            matchedQuery: q
          };
        }
      }
    } catch {
      // try next fallback query
    }
  }
  return null;
}

export function parseOverpassElements(elements = [], centerLat, centerLon) {
  const buckets = {
    rail: [],
    bus: [],
    school: [],
    health: [],
    park: [],
    market: []
  };
  const seenNames = {
    rail: new Set(),
    bus: new Set(),
    school: new Set(),
    health: new Set(),
    park: new Set(),
    market: new Set()
  };

  for (const el of elements) {
    const tags = el.tags || {};
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const dist = haversineMeters(centerLat, centerLon, lat, lon);
    const name = tags.name || tags['name:tr'] || '';

    let category = null;
    if (
      tags.railway === 'station' ||
      tags.railway === 'subway_entrance' ||
      tags.railway === 'tram_stop' ||
      tags.railway === 'halt' ||
      tags.station === 'subway'
    ) {
      category = 'rail';
    } else if (tags.highway === 'bus_stop' || tags.public_transport === 'platform') {
      category = 'bus';
    } else if (['school', 'kindergarten', 'university', 'college'].includes(tags.amenity)) {
      category = 'school';
    } else if (['hospital', 'clinic', 'doctors', 'pharmacy'].includes(tags.amenity)) {
      category = 'health';
    } else if (['park', 'garden', 'playground', 'fitness_centre'].includes(tags.leisure)) {
      category = 'park';
    } else if (['supermarket', 'mall', 'department_store'].includes(tags.shop)) {
      category = 'market';
    }

    if (!category) continue;

    const dedupeKey = name ? normalizeTurkish(name) : `${category}_${Math.round(lat * 1000)}_${Math.round(lon * 1000)}`;
    if (seenNames[category].has(dedupeKey)) continue;
    seenNames[category].add(dedupeKey);

    buckets[category].push({
      name: name || categoryDefaultLabel(category),
      distanceMeters: dist,
      subtype: tags.amenity || tags.railway || tags.leisure || tags.shop || tags.highway || ''
    });
  }

  for (const key of Object.keys(buckets)) {
    buckets[key].sort((a, b) => a.distanceMeters - b.distanceMeters);
  }

  const subScores = {
    transport: Math.min(100, buckets.rail.length * 25 + Math.min(45, buckets.bus.length * 4)),
    education: Math.min(100, buckets.school.length * 14),
    health: Math.min(100, buckets.health.length * 12),
    green: Math.min(100, buckets.park.length * 14),
    shopping: Math.min(100, buckets.market.length * 12)
  };
  const livabilityScore = Math.round(
    subScores.transport * 0.30 +
      subScores.green * 0.20 +
      subScores.health * 0.20 +
      subScores.shopping * 0.15 +
      subScores.education * 0.15
  );

  const summarize = (list) => ({
    count: list.length,
    nearest: list.slice(0, 5).map((i) => ({
      name: i.name,
      distanceMeters: i.distanceMeters
    }))
  });

  return {
    livabilityScore,
    subScores,
    summary: {
      rail: summarize(buckets.rail),
      bus: summarize(buckets.bus),
      school: summarize(buckets.school),
      health: summarize(buckets.health),
      park: summarize(buckets.park),
      market: summarize(buckets.market)
    }
  };
}

function categoryDefaultLabel(cat) {
  const labels = {
    rail: 'Raylı Sistem Durağı',
    bus: 'Otobüs Durağı',
    school: 'Okul',
    health: 'Sağlık Noktası',
    park: 'Park / Yeşil Alan',
    market: 'Market / AVM'
  };
  return labels[cat] || 'Nokta';
}

export async function fetchOsmRegionData({
  city = '',
  district = '',
  neighborhood = '',
  coordinates = null,
  radiusMeters = 1500,
  fetchImpl = fetch
}) {
  let geo = coordinates?.lat && coordinates?.lon
    ? { lat: coordinates.lat, lon: coordinates.lon, displayName: [neighborhood, district, city].filter(Boolean).join(', ') }
    : await geocodeTurkishLocation({ city, district, neighborhood }, fetchImpl);

  if (!geo) {
    return {
      ok: false,
      error: 'Konum OpenStreetMap üzerinde çözümlenemedi.'
    };
  }

  const r = Math.max(500, Math.min(3000, radiusMeters));
  const query = `[out:json][timeout:15];
(
  node["railway"~"station|subway_entrance|tram_stop|halt"](around:${r},${geo.lat},${geo.lon});
  node["station"="subway"](around:${r},${geo.lat},${geo.lon});
  node["highway"="bus_stop"](around:${r},${geo.lat},${geo.lon});
  nwr["amenity"~"school|kindergarten|university|college"](around:${r},${geo.lat},${geo.lon});
  nwr["amenity"~"hospital|clinic|doctors|pharmacy"](around:${r},${geo.lat},${geo.lon});
  nwr["leisure"~"park|garden|playground"](around:${r},${geo.lat},${geo.lon});
  nwr["shop"~"supermarket|mall|department_store"](around:${r},${geo.lat},${geo.lon});
);
out center 250;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];

  let elements = null;
  let lastError = '';

  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 16000);
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      elements = data?.elements || [];
      break;
    } catch (err) {
      lastError = err?.message || 'Zaman aşımı';
    }
  }

  if (!elements) {
    return {
      ok: false,
      coordinates: { lat: geo.lat, lon: geo.lon },
      displayName: geo.displayName,
      error: `OpenStreetMap çevre verisi geçici olarak alınamadı (${lastError}).`
    };
  }

  const parsed = parseOverpassElements(elements, geo.lat, geo.lon);
  return {
    ok: true,
    coordinates: { lat: geo.lat, lon: geo.lon },
    displayName: geo.displayName,
    radiusMeters: r,
    ...parsed,
    fetchedAt: Date.now()
  };
}
