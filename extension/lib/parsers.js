import { PROTECTION_MARKERS, normalizeTurkish } from './constants.js';

export function cleanText(str = '') {
  return String(str || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseTurkishPrice(raw = '') {
  const text = cleanText(raw);
  if (!text) return { value: null, currency: 'TL', text: '' };

  let currency = 'TL';
  if (/€|eur/i.test(text)) currency = 'EUR';
  else if (/\$|usd/i.test(text)) currency = 'USD';
  else if (/£|gbp/i.test(text)) currency = 'GBP';

  // Extract the first numeric price group (e.g., 4.250.000 or 28.500 or 4,250,000)
  const match = text.match(/(\d{1,3}(?:[.\s]\d{3})+|\d+)/);
  if (!match) return { value: null, currency, text };

  const digits = match[1].replace(/[.\s]/g, '');
  const value = Number.parseInt(digits, 10);
  if (!Number.isFinite(value) || value <= 0) {
    return { value: null, currency, text };
  }
  return { value, currency, text: `${value.toLocaleString('tr-TR')} ${currency}` };
}

export function parsePositiveInt(raw = '') {
  const text = cleanText(raw);
  if (!text) return null;
  const match = text.match(/\d+/);
  if (!match) return null;
  const num = Number.parseInt(match[0], 10);
  return Number.isFinite(num) ? num : null;
}

export function parseBuildingAge(raw = '') {
  const text = cleanText(raw);
  if (!text) return null;
  const norm = normalizeTurkish(text);
  if (norm === '0' || norm.includes('sifir') || norm.includes('0 (oturuma hazir)') || norm.includes('yapim')) {
    return 0;
  }
  const rangeMatch = norm.match(/(\d+)\s*[-–]\s*(\d+)/);
  if (rangeMatch) {
    return Math.round((Number(rangeMatch[1]) + Number(rangeMatch[2])) / 2);
  }
  const plusMatch = norm.match(/(\d+)\s*(ve uzeri|\+)/);
  if (plusMatch) {
    return Number(plusMatch[1]);
  }
  return parsePositiveInt(text);
}

export function detectListingType(url = '', extraText = '') {
  const combined = normalizeTurkish(`${url} ${extraText}`);
  if (combined.includes('kiralik')) return 'kiralik';
  if (combined.includes('satilik')) return 'satilik';
  if (combined.includes('devren')) return 'devren';
  return 'bilinmiyor';
}

export function extractListingIdFromUrl(url = '') {
  const match = String(url || '').match(/-(\d{7,12})\/detay/i) || String(url || '').match(/\/ilan\/[^/]*?(\d{7,12})/i);
  return match ? match[1] : null;
}

export function canonicalizeSahibindenUrl(href = '', baseUrl = 'https://www.sahibinden.com') {
  if (!href) return '';
  try {
    const parsed = new URL(href, baseUrl);
    if (parsed.pathname.includes('/detay')) {
      return `${parsed.origin}${parsed.pathname}`;
    }
    return parsed.toString();
  } catch {
    return href;
  }
}

function stripNonVisibleHtml(html = '') {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
}

function hasValidSahibindenDom(doc) {
  if (!doc) return false;
  return Boolean(
    doc.querySelector('#searchResultsTable') ||
      doc.querySelector('tr.searchResultsItem') ||
      doc.querySelector('ul.classifiedInfoList') ||
      doc.querySelector('#classifiedDetail') ||
      doc.querySelector('.classifiedDetailTitle') ||
      doc.querySelector('#classifiedDescription')
  );
}

export function detectProtectionPage(htmlOrText = '', status = 200, doc = null) {
  if (status === 403 || status === 429 || status === 503) {
    return true;
  }
  if (doc) {
    if (hasValidSahibindenDom(doc)) return false;
    const titleText = doc.querySelector('title')?.textContent || '';
    const bodyText = (doc.body?.textContent || '').slice(0, 2000);
    const norm = normalizeTurkish(`${titleText} ${bodyText}`);
    return PROTECTION_MARKERS.some((marker) => norm.includes(normalizeTurkish(marker)));
  }

  // Raw HTML fallback: never trigger false positive if valid Sahibinden detail/search markers exist
  if (
    /id=["']?(classifiedDetail|searchResultsTable|classifiedDescription)["']?|class=["'][^"']*(classifiedInfoList|searchResultsItem)/i.test(
      htmlOrText
    )
  ) {
    return false;
  }
  const visibleText = stripNonVisibleHtml(htmlOrText).replace(/<[^>]+>/g, ' ').slice(0, 3500);
  const norm = normalizeTurkish(visibleText);
  return PROTECTION_MARKERS.some((marker) => norm.includes(normalizeTurkish(marker)));
}

export function detectPageType(doc, url = '') {
  if (!doc) return 'other';

  // 1. Check search page FIRST (search pages also contain site-wide elements like #gaPageViewTrackingJson)
  const hasSearch = Boolean(
    doc.querySelector('#searchResultsTable') ||
      doc.querySelector('tr.searchResultsItem') ||
      doc.querySelector('.searchResultsRowClass')
  );
  if (hasSearch) return 'search';

  // 2. Detail page: require genuine detail DOM markers
  const isDetailUrl = /\/ilan\/.*\/detay/i.test(url);
  const hasDetailDom = Boolean(
    doc.querySelector('ul.classifiedInfoList') ||
      doc.querySelector('#classifiedDetail') ||
      doc.querySelector('.classifiedDetailTitle') ||
      doc.querySelector('#classifiedDescription') ||
      (isDetailUrl && doc.querySelector('#gaPageViewTrackingJson'))
  );
  if (hasDetailDom) return 'detail';

  if (detectProtectionPage('', 200, doc)) {
    return 'challenge';
  }

  return 'other';
}

function parseLocationFromUrl(pageUrl = '') {
  const result = { city: '', district: '', neighborhood: '' };
  try {
    const parsed = new URL(pageUrl);
    const parts = parsed.pathname.split('/').filter(Boolean);
    // Example: /satilik-daire/ankara-cankaya-cayyolu or /kiralik-daire/ankara-yenimahalle
    const locSegment = parts.find((seg, idx) => idx >= 1 && !seg.startsWith('ilan') && !/^\d+$/.test(seg));
    if (locSegment && !locSegment.includes('detay')) {
      const tokens = locSegment.split('-').filter(Boolean);
      if (tokens[0]) result.city = capitalizeTr(tokens[0]);
      if (tokens[1]) result.district = capitalizeTr(tokens[1]);
      if (tokens.length > 2) result.neighborhood = tokens.slice(2).map(capitalizeTr).join(' ');
    }
  } catch {
    // ignore malformed URL
  }
  return result;
}

function capitalizeTr(word = '') {
  if (!word) return '';
  return word.charAt(0).toLocaleUpperCase('tr-TR') + word.slice(1);
}

export function parseSearchUrlParams(pageUrl = '') {
  const params = {
    priceMin: null,
    priceMax: null,
    sqmMin: null,
    sqmMax: null,
    rooms: []
  };
  try {
    const parsed = new URL(pageUrl);
    const sp = parsed.searchParams;
    const pMin = parsePositiveInt(sp.get('price_min') || '');
    const pMax = parsePositiveInt(sp.get('price_max') || '');
    if (pMin) params.priceMin = pMin;
    if (pMax) params.priceMax = pMax;

    const sMin = parsePositiveInt(sp.get('a24_min') || sp.get('a107889_min') || '');
    const sMax = parsePositiveInt(sp.get('a24_max') || sp.get('a107889_max') || '');
    if (sMin) params.sqmMin = sMin;
    if (sMax) params.sqmMax = sMax;
  } catch {
    // ignore
  }
  return params;
}

function splitLocationParts(rawText = '', fallbackLoc = {}) {
  const cleaned = cleanText(rawText);
  // Sahibinden search location cell often has two lines or `<br>`, e.g. "Çankaya\nYaşamkent Mh." or "Ankara\nÇankaya"
  const lines = String(rawText || '')
    .split(/\r?\n|\s*\/\s*|\s*>\s*/)
    .map((s) => cleanText(s))
    .filter(Boolean);

  let city = fallbackLoc.city || '';
  let district = fallbackLoc.district || '';
  let neighborhood = fallbackLoc.neighborhood || '';

  if (lines.length >= 3) {
    city = lines[0];
    district = lines[1];
    neighborhood = lines[2];
  } else if (lines.length === 2) {
    const firstNorm = normalizeTurkish(lines[0]);
    const cityNorm = normalizeTurkish(city);
    const secondNorm = normalizeTurkish(lines[1]);

    if (secondNorm.includes('mh') || secondNorm.includes('mah') || (city && firstNorm !== cityNorm)) {
      district = lines[0];
      neighborhood = lines[1];
    } else {
      city = lines[0];
      district = lines[1];
    }
  } else if (lines.length === 1) {
    const only = lines[0];
    const onlyNorm = normalizeTurkish(only);
    if (onlyNorm.includes('mh') || onlyNorm.includes('mah')) {
      neighborhood = only;
    } else if (!district && city && onlyNorm !== normalizeTurkish(city)) {
      district = only;
    } else if (!city) {
      city = only;
    } else if (!neighborhood) {
      neighborhood = only;
    }
  }

  return {
    city: cleanText(city),
    district: cleanText(district),
    neighborhood: cleanText(neighborhood),
    locationText: [city, district, neighborhood].filter(Boolean).join(' / ') || cleaned
  };
}

function getHeaderMap(table) {
  const map = {};
  if (!table) return map;
  const headers = Array.from(table.querySelectorAll('thead th'));
  headers.forEach((th, index) => {
    const norm = normalizeTurkish(th.textContent || '');
    if (!norm) return;
    if (norm.includes('m2') || norm.includes('m²') || norm.includes('brut') || norm.includes('net')) {
      if (norm.includes('net')) map.sqmNet = index;
      else map.sqmBrut = index;
    } else if (norm.includes('oda')) {
      map.rooms = index;
    } else if (norm.includes('bulundugu kat') || norm === 'kat') {
      map.floor = index;
    } else if (norm.includes('kat sayisi')) {
      map.totalFloors = index;
    } else if (norm.includes('fiyat')) {
      map.price = index;
    } else if (norm.includes('tarih')) {
      map.date = index;
    } else if (norm.includes('ilce') || norm.includes('semt') || norm.includes('mahalle') || norm.includes('il /')) {
      map.location = index;
    }
  });
  return map;
}

function extractSearchLocationContext(doc, pageUrl) {
  const urlLoc = parseLocationFromUrl(pageUrl);
  const breadcrumbLinks = Array.from(
    doc.querySelectorAll('.search-result-bc a, .breadcrumb a, ul.category-breadcrumb a, .result-text-sub-group a')
  )
    .map((a) => cleanText(a.textContent || ''))
    .filter((t) => t && !/emlak|konut|daire|satılık|kiralık|tüm|anasayfa/i.test(t));

  let city = urlLoc.city;
  let district = urlLoc.district;
  let neighborhood = urlLoc.neighborhood;

  if (breadcrumbLinks.length >= 1 && !city) city = breadcrumbLinks[0];
  if (breadcrumbLinks.length >= 2 && !district) district = breadcrumbLinks[1];
  if (breadcrumbLinks.length >= 3 && !neighborhood) neighborhood = breadcrumbLinks[2];

  // Try filter title or h1 (e.g., "Ankara Çankaya Satılık Daire")
  const heading = cleanText(
    doc.querySelector('.result-text h1, .searchResultsHeader h1, h1')?.textContent || ''
  );

  return {
    city,
    district,
    neighborhood,
    heading
  };
}

export function parseSearchPageDocument(doc, pageUrl = 'https://www.sahibinden.com/') {
  const table = doc.querySelector('#searchResultsTable') || doc;
  const headerMap = getHeaderMap(doc.querySelector('#searchResultsTable'));
  const locContext = extractSearchLocationContext(doc, pageUrl);
  const urlParams = parseSearchUrlParams(pageUrl);
  const listingType = detectListingType(pageUrl, locContext.heading);

  const rows = Array.from(table.querySelectorAll('tr.searchResultsItem, tr[data-id]'));
  const seenInPage = new Set();
  const listings = [];

  for (const row of rows) {
    const className = row.getAttribute('class') || '';
    if (/nativeAd|searchResultsPromoSuper|classicNativeAd/i.test(className)) {
      continue;
    }

    const titleEl = row.querySelector('a.classifiedTitle') || row.querySelector('td.searchResultsTitleValue a');
    const href = titleEl?.getAttribute('href') || '';
    const dataId = cleanText(row.getAttribute('data-id') || '') || extractListingIdFromUrl(href);
    if (!dataId || !/^\d{6,14}$/.test(dataId) || seenInPage.has(dataId)) {
      continue;
    }
    seenInPage.add(dataId);

    const cells = Array.from(row.querySelectorAll('td'));
    const title = cleanText(titleEl?.textContent || '');
    const url = canonicalizeSahibindenUrl(href, pageUrl);

    // Price
    const priceCell =
      row.querySelector('td.searchResultsPriceValue') ||
      (headerMap.price !== undefined ? cells[headerMap.price] : null);
    const parsedPrice = parseTurkishPrice(priceCell?.textContent || '');

    // Attributes
    const attrCells = Array.from(row.querySelectorAll('td.searchResultsAttributeValue'));
    let sqmBrut = null;
    let sqmNet = null;
    let rooms = '';
    let floorRaw = '';
    let totalFloorsRaw = '';

    if (headerMap.sqmBrut !== undefined && cells[headerMap.sqmBrut]) {
      sqmBrut = parsePositiveInt(cells[headerMap.sqmBrut].textContent || '');
    }
    if (headerMap.sqmNet !== undefined && cells[headerMap.sqmNet]) {
      sqmNet = parsePositiveInt(cells[headerMap.sqmNet].textContent || '');
    }
    if (headerMap.rooms !== undefined && cells[headerMap.rooms]) {
      rooms = cleanText(cells[headerMap.rooms].textContent || '');
    }
    if (headerMap.floor !== undefined && cells[headerMap.floor]) {
      floorRaw = cleanText(cells[headerMap.floor].textContent || '');
    }
    if (headerMap.totalFloors !== undefined && cells[headerMap.totalFloors]) {
      totalFloorsRaw = cleanText(cells[headerMap.totalFloors].textContent || '');
    }

    // Fallback parsing from .searchResultsAttributeValue when thead columns aren't matched
    if (!sqmBrut || !rooms) {
      for (const cell of attrCells) {
        const val = cleanText(cell.textContent || '');
        if (!val) continue;
        if (!rooms && /(\d+\s*\+\s*\d+|stüdyo|1\+0)/i.test(val)) {
          rooms = val;
        } else if (!sqmBrut && /^\d{2,4}$/.test(val)) {
          sqmBrut = Number.parseInt(val, 10);
        }
      }
    }

    // Date
    const dateCell =
      row.querySelector('td.searchResultsDateValue') ||
      (headerMap.date !== undefined ? cells[headerMap.date] : null);
    const listingDate = cleanText(dateCell?.textContent || '');

    // Location
    const locCell =
      row.querySelector('td.searchResultsLocationValue') ||
      (headerMap.location !== undefined ? cells[headerMap.location] : null);
    const rawLocHtmlText = locCell
      ? String(locCell.innerHTML || locCell.textContent || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
      : '';
    const loc = splitLocationParts(rawLocHtmlText, locContext);

    // Thumbnail
    const imgEl = row.querySelector('td.searchResultsLargeThumbnail img, img');
    const thumbnail = imgEl?.getAttribute('data-src') || imgEl?.getAttribute('src') || '';

    listings.push({
      id: dataId,
      url,
      title,
      priceNum: parsedPrice.value,
      currency: parsedPrice.currency,
      priceText: parsedPrice.text,
      sqmBrut,
      sqmNet,
      rooms,
      floorRaw,
      totalFloorsRaw,
      totalFloorsNum: parsePositiveInt(totalFloorsRaw),
      listingDate,
      city: loc.city,
      district: loc.district,
      neighborhood: loc.neighborhood,
      locationText: loc.locationText,
      listingType: listingType !== 'bilinmiyor' ? listingType : detectListingType(url, title),
      thumbnail,
      hasDetail: false,
      capturedAt: Date.now()
    });
  }

  return {
    pageType: 'search',
    pageUrl,
    listingType,
    locationContext: locContext,
    urlParams,
    listings
  };
}

function extractTrackingJsonAttributes(doc) {
  const result = {};
  const el = doc.querySelector('#gaPageViewTrackingJson');
  const raw = el?.getAttribute('data-json') || '';
  if (!raw) return result;
  try {
    const parsed = JSON.parse(raw);
    const customVars = Array.isArray(parsed?.customVars) ? parsed.customVars : [];
    for (const item of customVars) {
      if (item?.name && item?.value !== undefined && item?.value !== null && item?.value !== '') {
        result[cleanText(String(item.name))] = cleanText(String(item.value));
      }
    }
  } catch {
    // ignore malformed tracking JSON
  }
  return result;
}

export function parseDetailPageDocument(doc, pageUrl = 'https://www.sahibinden.com/') {
  const attrMap = {};
  const attrNormMap = {};

  // 1. Primary source: ul.classifiedInfoList li (resilient to span / a / plain-text children)
  const infoItems = Array.from(doc.querySelectorAll('ul.classifiedInfoList li, .classifiedInfoList li'));
  for (const li of infoItems) {
    const keyEl = li.querySelector('strong, dt, .label');
    if (!keyEl) continue;
    const key = cleanText(keyEl.textContent || '');
    if (!key) continue;

    const valEl = li.querySelector('span, dd, a');
    let val = valEl ? cleanText(valEl.textContent || '') : '';
    if (!val) {
      val = cleanText((li.textContent || '').replace(keyEl.textContent || '', ''));
    }
    if (!val) continue;
    attrMap[key] = val;
    attrNormMap[normalizeTurkish(key)] = val;
  }

  // 2. Fallback source: Sahibinden embedded #gaPageViewTrackingJson customVars
  const trackingAttrs = extractTrackingJsonAttributes(doc);
  for (const [k, v] of Object.entries(trackingAttrs)) {
    const nk = normalizeTurkish(k);
    if (!attrNormMap[nk]) {
      attrMap[k] = v;
      attrNormMap[nk] = v;
    }
  }

  const getAttr = (...keys) => {
    for (const k of keys) {
      const val = attrNormMap[normalizeTurkish(k)];
      if (val !== undefined && val !== '') return val;
    }
    return '';
  };

  const id =
    cleanText(doc.querySelector('#classifiedId')?.textContent || '') ||
    getAttr('İlan No') ||
    extractListingIdFromUrl(pageUrl) ||
    '';

  const title = cleanText(
    doc.querySelector('.classifiedDetailTitle h1, h1')?.textContent || ''
  );

  // Price: .classifiedInfo h3 may contain child tags like price history buttons; extract price pattern safely
  const priceEl = doc.querySelector('.classifiedInfo h3, .classified-price-wrapper');
  let priceSource = '';
  if (priceEl) {
    // Prefer first direct text content if available, otherwise full textContent
    const textContent = cleanText(priceEl.textContent || '');
    const priceMatch = textContent.match(/\d{1,3}(?:[.\s]\d{3})+\s*(?:TL|USD|EUR|\$|€|£)/i);
    priceSource = priceMatch ? priceMatch[0] : textContent;
  }
  const parsedPrice = parseTurkishPrice(priceSource);

  // Location breadcrumbs under .classifiedInfo h2 a (fallback to tracking customVars)
  const locLinks = Array.from(doc.querySelectorAll('.classifiedInfo h2 a'))
    .map((a) => cleanText(a.textContent || ''))
    .filter(Boolean);
  const city = locLinks[0] || getAttr('loc2', 'İl') || '';
  const district = locLinks[1] || getAttr('loc3', 'İlçe') || '';
  const neighborhood = locLinks[2] || getAttr('loc5', 'loc4', 'Mahalle') || '';
  const locationText = [city, district, neighborhood].filter(Boolean).join(' / ');

  // Description
  const descEl = doc.querySelector('#classifiedDescription');
  const rawDesc = descEl
    ? String(descEl.innerHTML || descEl.textContent || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    : '';
  const description = rawDesc
    .split('\n')
    .map((line) => cleanText(line))
    .filter(Boolean)
    .join('\n')
    .slice(0, 3500);

  // Selected Features (Cephe, İç Özellikler, Dış Özellikler, Muhit, Ulaşım)
  const features = Array.from(doc.querySelectorAll('#classifiedProperties li.selected, .classifiedProperties li.selected'))
    .map((li) => cleanText(li.textContent || ''))
    .filter(Boolean);

  // Map Coordinates
  const mapEl = doc.querySelector('#gmap');
  let coordinates = null;
  if (mapEl) {
    const lat = Number.parseFloat(mapEl.getAttribute('data-lat') || '');
    const lon = Number.parseFloat(mapEl.getAttribute('data-lon') || '');
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 0.1 && Math.abs(lon) > 0.1) {
      coordinates = { lat, lon };
    }
  }

  // Thumbnail
  const imgEl =
    doc.querySelector('.classifiedDetailMainPhoto img, .classifiedDetailPhotos img') ||
    doc.querySelector('meta[property="og:image"]');
  const thumbnail = imgEl?.getAttribute('src') || imgEl?.getAttribute('content') || '';

  const propertyType = getAttr('Emlak Tipi');
  const listingType = detectListingType(pageUrl, `${propertyType} ${title}`);

  const sqmBrut = parsePositiveInt(getAttr('m² (Brüt)', 'm2 (Brüt)', 'm²'));
  const sqmNet = parsePositiveInt(getAttr('m² (Net)', 'm2 (Net)'));
  const floorRaw = getAttr('Bulunduğu Kat');
  const totalFloorsRaw = getAttr('Kat Sayısı');
  const buildingAge = getAttr('Bina Yaşı');
  const duesRaw = getAttr('Aidat (TL)', 'Aidat');

  const hasRealDetailData =
    Object.keys(attrMap).length > 0 ||
    description.length > 0 ||
    Boolean(floorRaw || totalFloorsRaw || buildingAge);

  const listing = {
    id,
    url: canonicalizeSahibindenUrl(pageUrl),
    title,
    priceNum: parsedPrice.value,
    currency: parsedPrice.currency,
    priceText: parsedPrice.text,
    sqmBrut,
    sqmNet,
    rooms: getAttr('Oda Sayısı'),
    buildingAge,
    buildingAgeNum: parseBuildingAge(buildingAge),
    floorRaw,
    totalFloorsRaw,
    totalFloorsNum: parsePositiveInt(totalFloorsRaw),
    heating: getAttr('Isıtma'),
    bathrooms: getAttr('Banyo Sayısı'),
    balcony: getAttr('Balkon'),
    elevator: getAttr('Asansör'),
    parking: getAttr('Otopark'),
    furnished: getAttr('Eşyalı'),
    usageStatus: getAttr('Kullanım Durumu'),
    inComplex: getAttr('Site İçerisinde'),
    siteName: getAttr('Site Adı'),
    dues: parsePositiveInt(duesRaw),
    creditEligible: getAttr('Krediye Uygun'),
    deedStatus: getAttr('Tapu Durumu'),
    fromWho: getAttr('Kimden'),
    listingDate: getAttr('İlan Tarihi'),
    propertyType,
    listingType,
    city,
    district,
    neighborhood,
    locationText,
    description,
    features,
    attributes: attrMap,
    coordinates,
    thumbnail,
    hasDetail: hasRealDetailData,
    detailFetchedAt: hasRealDetailData ? Date.now() : 0,
    capturedAt: Date.now()
  };

  return {
    pageType: hasRealDetailData ? 'detail' : 'other',
    pageUrl,
    listing
  };
}

export function parseHtmlString(html = '', pageUrl = 'https://www.sahibinden.com/', domParserCtor = null, status = 200) {
  if (status === 403 || status === 429 || status === 503) {
    return { pageType: 'challenge', status, listings: [], listing: null };
  }
  const Parser = domParserCtor || (typeof DOMParser !== 'undefined' ? DOMParser : null);
  if (!Parser) {
    throw new Error('DOMParser bulunamadı');
  }
  const parser = new Parser();
  const doc = parser.parseFromString(html, 'text/html');
  const pageType = detectPageType(doc, pageUrl);
  if (pageType === 'challenge') {
    return { pageType: 'challenge', status, listings: [], listing: null };
  }
  if (pageType === 'detail') {
    return parseDetailPageDocument(doc, pageUrl);
  }
  if (pageType === 'search') {
    return parseSearchPageDocument(doc, pageUrl);
  }
  return { pageType: 'other', status, listings: [], listing: null };
}

export function mergeListingRecords(existing, incoming) {
  if (!existing) return { ...incoming };
  if (!incoming) return { ...existing };

  const merged = { ...existing };

  // Track price changes
  const priceHistory = Array.isArray(existing.priceHistory) ? [...existing.priceHistory] : [];
  if (
    existing.priceNum &&
    incoming.priceNum &&
    existing.priceNum !== incoming.priceNum
  ) {
    priceHistory.push({
      from: existing.priceNum,
      to: incoming.priceNum,
      at: Date.now()
    });
  }

  // Overwrite with non-empty incoming fields; never erase detail data with a search-list scan
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value) && value.length === 0 && Array.isArray(existing[key]) && existing[key].length > 0) {
      continue;
    }
    if (key === 'hasDetail' && existing.hasDetail && !value) {
      continue;
    }
    merged[key] = value;
  }

  merged.hasDetail = Boolean(existing.hasDetail || incoming.hasDetail);
  if (existing.detailFetchedAt && !incoming.detailFetchedAt) {
    merged.detailFetchedAt = existing.detailFetchedAt;
  }
  if (existing.llmAnalysis && !incoming.llmAnalysis) {
    merged.llmAnalysis = existing.llmAnalysis;
  }
  if (priceHistory.length > 0) {
    merged.priceHistory = priceHistory.slice(-5);
  }
  merged.updatedAt = Date.now();
  return merged;
}
