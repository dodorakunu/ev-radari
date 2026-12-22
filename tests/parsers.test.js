import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectPageType,
  detectProtectionPage,
  mergeListingRecords,
  parseHtmlString,
  parseTurkishPrice
} from '../extension/lib/parsers.js';
import { MiniDOMParser } from './mini-dom.js';
import {
  ANKARA_SEARCH_HTML,
  CLOUDFLARE_CHALLENGE_HTML,
  DETAIL_MIDDLE_FLOOR_HTML,
  DETAIL_TOP_FLOOR_HTML
} from './fixtures.js';

test('parseTurkishPrice parses TL, USD and EUR properly', () => {
  assert.deepEqual(parseTurkishPrice('4.650.000 TL'), {
    value: 4650000,
    currency: 'TL',
    text: '4.650.000 TL'
  });
  assert.equal(parseTurkishPrice('185.000 $').currency, 'USD');
  assert.equal(parseTurkishPrice('185.000 $').value, 185000);
  assert.equal(parseTurkishPrice('250.000 €').currency, 'EUR');
});

test('parseHtmlString parses Sahibinden Ankara search results even when #gaPageViewTrackingJson exists on the page', () => {
  const searchWithTracking = ANKARA_SEARCH_HTML.replace(
    '<body>',
    '<body><div id="gaPageViewTrackingJson" data-json="{}"></div>'
  );
  const res = parseHtmlString(
    searchWithTracking,
    'https://www.sahibinden.com/satilik-daire/ankara-cankaya?price_max=6000000',
    MiniDOMParser
  );

  assert.equal(res.pageType, 'search');
  assert.equal(res.listingType, 'satilik');
  assert.equal(res.urlParams.priceMax, 6000000);
  assert.equal(res.listings.length, 3);

  const first = res.listings[0];
  assert.equal(first.id, '1182001001');
  assert.equal(first.priceNum, 4650000);
  assert.equal(first.sqmBrut, 145);
  assert.equal(first.rooms, '3+1');
  assert.equal(first.city, 'Ankara');
  assert.equal(first.district, 'Çankaya');
  assert.equal(first.neighborhood, 'Yaşamkent Mh.');
  assert.equal(first.thumbnail, 'https://img.example/1.jpg');
});

test('parseHtmlString parses Sahibinden detail page including floor, totalFloors, features and coordinates', () => {
  const res = parseHtmlString(
    DETAIL_TOP_FLOOR_HTML,
    'https://www.sahibinden.com/ilan/emlak-konut-satilik-alacaatli-1182001002/detay',
    MiniDOMParser
  );

  assert.equal(res.pageType, 'detail');
  const l = res.listing;
  assert.equal(l.id, '1182001002');
  assert.equal(l.priceNum, 5400000);
  assert.equal(l.sqmBrut, 150);
  assert.equal(l.sqmNet, 130);
  assert.equal(l.floorRaw, '5');
  assert.equal(l.totalFloorsNum, 5);
  assert.equal(l.elevator, 'Yok');
  assert.equal(l.deedStatus, 'Hisseli Tapu');
  assert.equal(l.creditEligible, 'Hayır');
  assert.equal(l.usageStatus, 'Kiracılı');
  assert.equal(l.city, 'Ankara');
  assert.equal(l.district, 'Çankaya');
  assert.equal(l.neighborhood, 'Alacaatlı Mah.');
  assert.deepEqual(l.coordinates, { lat: 39.8582, lon: 32.6815 });
  assert.deepEqual(l.features, ['Kuzey']);
  assert.equal(l.hasDetail, true);
});

test('detectProtectionPage identifies Cloudflare/429 challenges and ignores valid Sahibinden pages', () => {
  assert.equal(detectProtectionPage(CLOUDFLARE_CHALLENGE_HTML, 200), true);
  assert.equal(detectProtectionPage('<html><body>Olağan dışı erişim tespit edildi</body></html>', 200), true);
  assert.equal(detectProtectionPage('ok', 429), true);

  const parser = new MiniDOMParser();
  const validDoc = parser.parseFromString(DETAIL_MIDDLE_FLOOR_HTML);
  assert.equal(detectProtectionPage(DETAIL_MIDDLE_FLOOR_HTML, 200, validDoc), false);
  assert.equal(detectPageType(validDoc, 'https://www.sahibinden.com/ilan/x-1182001001/detay'), 'detail');

  const challengeDoc = parser.parseFromString(CLOUDFLARE_CHALLENGE_HTML);
  assert.equal(detectPageType(challengeDoc, 'https://www.sahibinden.com/'), 'challenge');
  // Even if URL looks like /detay, a Cloudflare challenge must be detected as challenge (never empty detail)
  assert.equal(
    detectPageType(challengeDoc, 'https://www.sahibinden.com/ilan/emlak-1182001001/detay'),
    'challenge'
  );
});

test('detectProtectionPage does NOT false-positive on valid Sahibinden detail HTML containing reCAPTCHA/Turnstile scripts', () => {
  const realWorldDetailHtml = DETAIL_MIDDLE_FLOOR_HTML.replace(
    '</head>',
    '<script src="https://www.google.com/recaptcha/api.js">var x="g-recaptcha cf-turnstile challenge-platform";</script></head>'
  );
  assert.equal(detectProtectionPage(realWorldDetailHtml, 200), false);

  const parsed = parseHtmlString(
    realWorldDetailHtml,
    'https://www.sahibinden.com/ilan/emlak-1182001001/detay',
    MiniDOMParser,
    200
  );
  assert.equal(parsed.pageType, 'detail');
  assert.equal(parsed.listing.hasDetail, true);
  assert.equal(parsed.listing.floorRaw, '3');
  assert.equal(parsed.listing.totalFloorsNum, 4);
});

test('parseDetailPageDocument falls back to #gaPageViewTrackingJson when info list is missing', () => {
  const trackingJson = JSON.stringify({
    customVars: [
      { name: 'Bulunduğu Kat', value: '5' },
      { name: 'Kat Sayısı', value: '5' },
      { name: 'Oda Sayısı', value: '3+1' },
      { name: 'm² (Net)', value: '125' },
      { name: 'loc2', value: 'Ankara' },
      { name: 'loc3', value: 'Çankaya' },
      { name: 'loc5', value: 'Yaşamkent Mah.' }
    ]
  }).replace(/"/g, '&quot;');

  const html = `<!doctype html><html><body>
    <div id="gaPageViewTrackingJson" data-json="${trackingJson}"></div>
    <div class="classifiedDetailTitle"><h1>Yaşamkent 3+1</h1></div>
  </body></html>`;

  const parsed = parseHtmlString(html, 'https://www.sahibinden.com/ilan/emlak-1234567890/detay', MiniDOMParser, 200);
  assert.equal(parsed.pageType, 'detail');
  assert.equal(parsed.listing.hasDetail, true);
  assert.equal(parsed.listing.floorRaw, '5');
  assert.equal(parsed.listing.totalFloorsNum, 5);
  assert.equal(parsed.listing.city, 'Ankara');
  assert.equal(parsed.listing.district, 'Çankaya');
});

test('mergeListingRecords preserves detail data and tracks price drops', () => {
  const detail = {
    id: '101',
    priceNum: 5000000,
    floorRaw: '3',
    totalFloorsNum: 5,
    description: 'Detay açıklaması',
    hasDetail: true
  };
  const laterSearch = {
    id: '101',
    priceNum: 4600000,
    title: 'Güncel Başlık',
    hasDetail: false
  };

  const merged = mergeListingRecords(detail, laterSearch);
  assert.equal(merged.hasDetail, true);
  assert.equal(merged.floorRaw, '3');
  assert.equal(merged.description, 'Detay açıklaması');
  assert.equal(merged.priceNum, 4600000);
  assert.equal(merged.priceHistory.length, 1);
  assert.equal(merged.priceHistory[0].from, 5000000);
  assert.equal(merged.priceHistory[0].to, 4600000);
});
