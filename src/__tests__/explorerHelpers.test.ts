import { describe, it, expect } from 'vitest';
import type { Polygon } from 'geojson';
import { centreOf, distanceM, circle, toMercator } from '../components/profile/explorer/geo';
import { bandLower, floodClass, NOISE_BANDS } from '../components/profile/explorer/env';
import { decodePolyline, nextWeekdayMorning, buildQuery, isoLocal } from '../components/profile/explorer/route';
import { helsinkiInstant } from '../components/profile/explorer/time';
import { countWithin } from '../components/profile/explorer/services';
import { inArea } from '../utils/servicePoints';

describe('geo', () => {
  it('measures great-circle distance', () => {
    // One degree of latitude ≈ 111.2 km.
    expect(distanceM([24.9, 60], [24.9, 61]) / 1000).toBeCloseTo(111.2, 0);
  });
  it('puts the centre of a crescent on the area, not in its bay', () => {
    // A C-shape whose centroid falls in the gap.
    const c: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10], [0, 0]]] };
    const [x, y] = centreOf(c);
    expect(inArea(x, y, c)).toBe(true);
  });
  it('draws a closed radius circle', () => {
    const ring = circle([24.9, 60.2], 1500).coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(distanceM([24.9, 60.2], ring[10] as [number, number])).toBeCloseTo(1500, -1);
  });
  it('projects to Web Mercator metres', () => {
    const [x, y] = toMercator([24.87386, 60.16145]);
    expect(x).toBeCloseTo(2768945, -1);
    expect(y).toBeCloseTo(8435771, -1);
  });
});

describe('env', () => {
  it('reads the publisher band strings', () => {
    expect(bandLower('45-50 dB')).toBe(45);
    expect(bandLower('yli 75 dB')).toBe(75);
    expect(bandLower(undefined)).toBeNull();
  });
  it('maps flood pixel values by the publisher style', () => {
    expect([4, 6, 8, 9, 127].map(floodClass)).toEqual([20, 100, 1000, 'water', null]);
  });
  it('has the eight Väylävirasto bands from 40 dB', () => {
    expect(NOISE_BANDS.map(([lo]) => lo)).toEqual([40, 45, 50, 55, 60, 65, 70, 75]);
  });
});

describe('route', () => {
  it('decodes an encoded polyline', () => {
    // Google's documented example.
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  });
  it('finds the next weekday morning', () => {
    const fri = new Date(2026, 11, 18, 9, 0); // Friday after 8
    expect(nextWeekdayMorning(fri).getDay()).toBe(1);
    const mon = new Date(2026, 11, 21, 7, 0);
    const m = nextWeekdayMorning(mon);
    expect([m.getDate(), m.getHours()]).toEqual([21, 8]);
  });
  it('asks for direct-only legs outside transit and passes the time', () => {
    const q = buildQuery([24.9, 60.2], [25, 60.1], 'bike', { kind: 'arrive', at: new Date(2026, 11, 21, 8, 0) });
    expect(q).toContain('directOnly:true,direct:[BICYCLE]');
    expect(q).toContain(`latestArrival:"${isoLocal(new Date(2026, 11, 21, 8, 0))}"`);
    expect(buildQuery([0, 0], [1, 1], 'transit', { kind: 'now' })).not.toContain('modes:');
  });
});

describe('time', () => {
  it('turns Helsinki wall-clock minutes into the instant, across DST', () => {
    expect(helsinkiInstant(new Date(Date.UTC(2026, 11, 21)), 12 * 60).toISOString()).toBe('2026-12-21T10:00:00.000Z'); // EET +2
    expect(helsinkiInstant(new Date(Date.UTC(2026, 5, 21)), 12 * 60).toISOString()).toBe('2026-06-21T09:00:00.000Z'); // EEST +3
  });
});

describe('countWithin', () => {
  it('counts per category inside the radius only', () => {
    const pts = [
      { c: 'shop' as const, lon: 24.9, lat: 60.2, name: '' },
      { c: 'shop' as const, lon: 24.9, lat: 60.21, name: '' }, // ~1.1 km
      { c: 'shop' as const, lon: 24.9, lat: 60.22, name: '' }, // ~2.2 km
    ];
    expect(countWithin(pts, [24.9, 60.2])).toEqual({ shop: 2 });
  });
});
