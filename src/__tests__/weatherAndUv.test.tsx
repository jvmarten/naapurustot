import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
// @ts-expect-error -- node builtins are not in the app tsconfig's types
import { readFileSync } from 'node:fs';
// @ts-expect-error -- node builtins are not in the app tsconfig's types
import { resolve } from 'node:path';
import { UvDay } from '../components/profile/explorer/UvDay';
import { WeatherCard } from '../components/profile/explorer/WeatherCard';
import { clearSkyUvi, sunDistanceFactor } from '../live/uvTheory';
import { sunPosition } from '../utils/sun';

afterEach(cleanup);

/** The index every ten minutes of a Helsinki day (UTC+3 or +2), as the sun tab builds it. */
const helsinkiDay = (y: number, mo: number, d: number, offset: number) => Array.from({ length: 145 }, (_, i) =>
  clearSkyUvi(sunPosition(new Date(Date.UTC(y, mo, d, -offset, i * 10)), 60.17, 24.94).altitude, sunDistanceFactor(Date.UTC(y, mo, d))));

describe('theoretical UV in the sun tab', () => {
  it('peaks near solar noon at a plausible Helsinki midsummer value', () => {
    const day = helsinkiDay(2026, 5, 21, 3);
    const peak = Math.max(...day);
    expect(peak).toBeGreaterThan(5.5);
    expect(peak).toBeLessThan(7.5);
    const at = day.indexOf(peak) * 10;
    expect(at).toBeGreaterThan(13 * 60);
    expect(at).toBeLessThan(13 * 60 + 50);
    expect(day[0]).toBe(0);
  });

  it('names the band of the number it prints, and when protection is needed', () => {
    const day = helsinkiDay(2026, 5, 21, 3);
    const { container } = render(<UvDay day={day} minute={800} now={2.96} />);
    // 2.96 is printed 3.0, so it is Moderate.
    expect(container.textContent).toContain('3,0 · Kohtalainen');
    expect(screen.getByText(/suojautuminen/)).toBeInTheDocument();
    expect(container.querySelectorAll('rect').length).toBeGreaterThan(80);
  });

  it('says so when the day stays low, and shows nothing when the sun gives none', () => {
    render(<UvDay day={helsinkiDay(2026, 2, 1, 2)} minute={720} now={1} />);
    expect(screen.getByText(/Alle 3 koko päivän/)).toBeInTheDocument();
    cleanup();
    const { container } = render(<UvDay day={new Array(145).fill(0)} minute={720} now={0} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('weather card', () => {
  it('shows the score, the figures behind it and the seven months', () => {
    render(<WeatherCard props={{ weather_score: 28.4, weather_detail: '[50,1500,80,8,20,40,50,42,20,3]' }} />);
    expect(screen.getByText('28')).toBeInTheDocument();
    expect(screen.getByText('80')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getByText('huhti')).toBeInTheDocument();
    expect(screen.getByText('loka')).toBeInTheDocument();
  });

  it('shows nothing for an area without a score', () => {
    const { container } = render(<WeatherCard props={{ weather_score: null, weather_detail: null }} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('weather data', () => {
  const { values } = JSON.parse(readFileSync(resolve('scripts/weather.json'), 'utf-8')) as
    { values: Record<string, { score: number; fine: number; rain: number; months: number[] }> };
  it('covers every country, and the score is the mean of its months weighted by their days', () => {
    const days = [30, 31, 30, 31, 31, 30, 31];
    for (const id of ['00100', '0180R030', '03010100', 'WK036300', 'ED017001'].filter((k) => values[k])) {
      const v = values[id];
      const mean = v.months.reduce((a, m, i) => a + m * days[i], 0) / 214;
      expect(Math.abs(mean - v.score)).toBeLessThan(0.6);
      expect(v.fine + v.rain).toBeLessThan(214);
    }
    expect(Object.keys(values).length).toBeGreaterThan(12_000);
    for (const id of [/^\d{5}$/, /R\d{3}$/, /^\d{8}$/, /^WK/, /^ED/]) expect(Object.keys(values).some((k) => id.test(k))).toBe(true);
  });
  it('is better in Turku than in Utsjoki, and in Oslo than in Bergen', () => {
    expect(values['20100'].score).toBeGreaterThan(values['99980'].score + 5);
    const mean = (kommune: string) => {
      const v = Object.entries(values).filter(([k]) => /^\d{8}$/.test(k) && k.startsWith(kommune)).map(([, x]) => x.score);
      return v.reduce((a, b) => a + b, 0) / v.length;
    };
    expect(mean('0301')).toBeGreaterThan(mean('4601') + 5);
  });
});
