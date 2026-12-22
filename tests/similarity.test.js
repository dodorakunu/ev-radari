import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCheckUrl,
  buildProfileFromSearch,
  computeSimilarity,
  findNewSimilarMatches
} from '../extension/lib/similarity.js';
import { parseHtmlString } from '../extension/lib/parsers.js';
import { MiniDOMParser } from './mini-dom.js';
import { ANKARA_SEARCH_HTML } from './fixtures.js';

test('buildCheckUrl forces newest-first sorting and drops pagingOffset', () => {
  const url = buildCheckUrl(
    'https://www.sahibinden.com/satilik-daire/ankara-cankaya?pagingOffset=40&price_max=6000000'
  );
  assert.ok(url.includes('sorting=date_desc'));
  assert.ok(!url.includes('pagingOffset'));
  assert.ok(url.includes('price_max=6000000'));
});

test('buildProfileFromSearch and findNewSimilarMatches catch similar unseen Ankara listings and reject top-floor/other districts', () => {
  const searchData = parseHtmlString(
    ANKARA_SEARCH_HTML,
    'https://www.sahibinden.com/satilik-daire/ankara-cankaya?price_max=5500000',
    MiniDOMParser
  );

  const profile = buildProfileFromSearch(searchData, {
    excludeTopFloor: true,
    customPrompt: 'metroya yakın güney cephe kombi'
  });

  assert.equal(profile.city, 'Ankara');
  assert.equal(profile.district, 'Çankaya');
  assert.equal(profile.listingType, 'satilik');
  assert.equal(profile.priceMax, 5500000);
  assert.deepEqual(profile.rooms, ['3+1']);

  const seenIds = new Set(['1182001001', '1182001002', '1182001003']);

  const newCandidates = [
    // Already seen -> must NOT alert
    {
      id: '1182001001',
      title: 'Eski İlan',
      listingType: 'satilik',
      city: 'Ankara',
      district: 'Çankaya',
      neighborhood: 'Yaşamkent Mh.',
      priceNum: 4650000,
      sqmBrut: 145,
      rooms: '3+1'
    },
    // New strong match in Yaşamkent -> MUST alert!
    {
      id: '1182009999',
      title: 'Yaşamkent Metroya Yakın Güney Cephe 3+1 Ara Kat',
      url: 'https://www.sahibinden.com/ilan/yeni-1182009999/detay',
      listingType: 'satilik',
      city: 'Ankara',
      district: 'Çankaya',
      neighborhood: 'Yaşamkent Mh.',
      priceNum: 4800000,
      priceText: '4.800.000 TL',
      sqmBrut: 142,
      rooms: '3+1',
      floorRaw: '3',
      totalFloorsNum: 6
    },
    // New listing in Çankaya BUT top floor -> penalized below threshold!
    {
      id: '1182009998',
      title: 'Yaşamkent En Üst Kat Çatı Dubleks 3+1',
      listingType: 'satilik',
      city: 'Ankara',
      district: 'Çankaya',
      neighborhood: 'Yaşamkent Mh.',
      priceNum: 4900000,
      sqmBrut: 145,
      rooms: '3+1',
      floorRaw: 'Çatı Katı',
      totalFloorsNum: 5
    },
    // Different district (Sincan) + different rooms -> must NOT alert
    {
      id: '1182009997',
      title: 'Sincan 1+1 Daire',
      listingType: 'satilik',
      city: 'Ankara',
      district: 'Sincan',
      neighborhood: 'Osmanlı Mh.',
      priceNum: 2100000,
      sqmBrut: 55,
      rooms: '1+1'
    },
    // Rental (kiralık) -> mandatory listingType mismatch -> 0 score
    {
      id: '1182009996',
      title: 'Yaşamkent Kiralık 3+1',
      listingType: 'kiralik',
      city: 'Ankara',
      district: 'Çankaya',
      neighborhood: 'Yaşamkent Mh.',
      priceNum: 32000,
      sqmBrut: 140,
      rooms: '3+1'
    }
  ];

  const matches = findNewSimilarMatches({
    candidates: newCandidates,
    profiles: [profile],
    seenIds,
    threshold: 65
  });

  assert.equal(matches.length, 1);
  assert.equal(matches[0].listingId, '1182009999');
  assert.ok(matches[0].similarityScore >= 85);

  const rentalSim = computeSimilarity(newCandidates[4], profile);
  assert.equal(rentalSim.score, 0);
});
