import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeFloor,
  applyStructuredFilters,
  detectRedFlags,
  enrichListings
} from '../extension/lib/analyzer.js';
import { parseHtmlString } from '../extension/lib/parsers.js';
import { MiniDOMParser } from './mini-dom.js';
import { DETAIL_MIDDLE_FLOOR_HTML, DETAIL_TOP_FLOOR_HTML } from './fixtures.js';

test('analyzeFloor accurately handles exact top-floor, Çatı Katı, Turkish N-1/N ambiguity, negation and Kot/Bodrum', () => {
  // 5 / 5 -> definite top floor
  const top55 = analyzeFloor({ floorRaw: '5', totalFloorsNum: 5 });
  assert.equal(top55.isTopFloor, 'yes');
  assert.equal(top55.isMiddleFloor, 'no');

  // Çatı Katı -> definite top floor
  const attic = analyzeFloor({ floorRaw: 'Çatı Katı', totalFloorsNum: 6 });
  assert.equal(attic.isTopFloor, 'yes');

  // 3 / 4 without description -> possible top floor (due to Turkish ground+floor counting)
  const amb34 = analyzeFloor({ floorRaw: '3', totalFloorsNum: 4, description: 'Güzel daire' });
  assert.equal(amb34.isTopFloor, 'possible');

  // 3 / 4 with explicit negation in description -> confirmed middle floor!
  const mid34 = analyzeFloor({
    floorRaw: '3',
    totalFloorsNum: 4,
    description: 'En üst kat değildir, üzerinde dubleks daire var.'
  });
  assert.equal(mid34.isTopFloor, 'no');
  assert.equal(mid34.isMiddleFloor, 'yes');

  // 3 / 4 with explicit confirmation in description -> top floor!
  const conf34 = analyzeFloor({
    floorRaw: '3',
    totalFloorsNum: 4,
    description: 'Binanın en üst katı, teraslı ferah daire.'
  });
  assert.equal(conf34.isTopFloor, 'yes');

  // Kot 1 -> ground/basement
  const kot1 = analyzeFloor({ floorRaw: 'Kot 1', totalFloorsNum: 5 });
  assert.equal(kot1.isGroundOrBasement, 'yes');
  assert.equal(kot1.isTopFloor, 'no');
  assert.equal(kot1.isMiddleFloor, 'no');
});

test('detectRedFlags flags hidden risks and avoids false positives on masrafsız / iskanlı', () => {
  const riskyParsed = parseHtmlString(DETAIL_TOP_FLOOR_HTML, 'https://www.sahibinden.com/ilan/x-1182001002/detay', MiniDOMParser).listing;
  const riskyFloor = analyzeFloor(riskyParsed);
  const { redFlags } = detectRedFlags(riskyParsed, riskyFloor);
  const codes = redFlags.map((r) => r.code);

  assert.ok(codes.includes('top_floor'));
  assert.ok(codes.includes('deed_risk'));
  assert.ok(codes.includes('no_credit'));
  assert.ok(codes.includes('has_tenant'));
  assert.ok(codes.includes('no_elevator_high'));
  assert.ok(codes.includes('needs_renovation'));
  assert.ok(codes.includes('north_only'));

  // Good listing ("masrafsız ve iskanlıdır", "en üst kat değildir")
  const goodParsed = parseHtmlString(DETAIL_MIDDLE_FLOOR_HTML, 'https://www.sahibinden.com/ilan/x-1182001001/detay', MiniDOMParser).listing;
  const goodFloor = analyzeFloor(goodParsed);
  const goodFlags = detectRedFlags(goodParsed, goodFloor);

  assert.equal(goodFlags.redFlags.length, 0);
  const greenCodes = goodFlags.greenFlags.map((g) => g.code);
  assert.ok(greenCodes.includes('middle_floor'));
  assert.ok(greenCodes.includes('south_facing'));
  assert.ok(greenCodes.includes('elevator'));
  assert.ok(greenCodes.includes('kat_mulkiyeti'));
  assert.ok(greenCodes.includes('near_transit'));
  assert.ok(greenCodes.includes('from_owner'));
});

test('enrichListings calculates neighborhood median TL/m² and deal badges while ignoring 1 TL outliers', () => {
  const pool = [
    { id: '1', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Yaşamkent', priceNum: 4000000, sqmNet: 100, floorRaw: '2', totalFloorsNum: 5 },
    { id: '2', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Yaşamkent', priceNum: 4200000, sqmNet: 100, floorRaw: '3', totalFloorsNum: 5 },
    { id: '3', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Yaşamkent', priceNum: 3200000, sqmNet: 100, floorRaw: '2', totalFloorsNum: 5 }, // -20% fırsat!
    { id: '4', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Yaşamkent', priceNum: 5200000, sqmNet: 100, floorRaw: '5', totalFloorsNum: 5 }, // pahalı + top floor
    { id: '5', listingType: 'satilik', city: 'Ankara', district: 'Çankaya', neighborhood: 'Yaşamkent', priceNum: 1, sqmNet: 100 } // outlier should be ignored
  ];

  const enriched = enrichListings(pool);
  const dealItem = enriched.find((x) => x.id === '3');
  const expensiveItem = enriched.find((x) => x.id === '4');

  assert.equal(dealItem.analysis.market.benchmarkMedian, 41000);
  assert.equal(dealItem.analysis.market.dealBadge, 'firsat');
  assert.equal(expensiveItem.analysis.market.dealBadge, 'pahali');

  const noTop = applyStructuredFilters(enriched, { excludeTopFloor: true, onlyDeals: true });
  assert.deepEqual(
    noTop.map((x) => x.id),
    ['3']
  );
});
