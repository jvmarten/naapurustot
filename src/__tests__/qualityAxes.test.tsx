import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QualityRadar } from '../components/QualityRadar';
import { CustomQualityPanel } from '../components/CustomQualityPanel';
import { QUALITY_AXES, axisScale, axisShare, axisWeight, defaultAxisWeight, withAxisWeight } from '../utils/qualityAxes';
import { FACTOR_DIMENSION, QUALITY_FACTORS, QUALITY_PERSONAS, getDefaultWeights, getPersonaWeights, isCustomWeights } from '../utils/qualityIndex';
import { t } from '../utils/i18n';

const axis = (id: string) => QUALITY_AXES.find((a) => a.id === id)!;

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('quality axes', () => {
  it('cover every default factor once, and know every factor they name', () => {
    const all = QUALITY_AXES.flatMap((a) => a.factors);
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(FACTOR_DIMENSION[id], id).toBeTruthy();
    for (const f of QUALITY_FACTORS) if (f.defaultWeight) expect(all, f.id).toContain(f.id);
  });

  it('are as long as their share of the index, in every profile', () => {
    for (const p of QUALITY_PERSONAS) {
      const w = getPersonaWeights(p.id);
      const perPoint = QUALITY_AXES.map((a) => axisShare(w, a) / axisWeight(w, a)).filter(Number.isFinite);
      for (const k of perPoint) expect(k, p.id).toBeCloseTo(perPoint[0]);
    }
    const w = getDefaultWeights();
    expect(axisWeight(w, axis('livelihood'))).toBeGreaterThan(axisWeight(w, axis('services')) * 4);
    expect(QUALITY_AXES.reduce((s, a) => s + axisShare(w, a), 0)).toBeCloseTo(100);
  });

  it('a regular hexagon means equal shares', () => {
    const even = QUALITY_AXES.reduce((w, a) => withAxisWeight(w, a, 20), getDefaultWeights());
    for (const a of QUALITY_AXES) expect(axisShare(even, a), a.id).toBeCloseTo(100 / 6);
  });

  it('the Balanced profile is that hexagon, with the default mix inside each axis', () => {
    expect(getPersonaWeights('balanced'))
      .toEqual(QUALITY_AXES.reduce((w, a) => withAxisWeight(w, a, 17), getDefaultWeights()));
  });

  it('no axis is cut off at the rim, however heavy the advanced sliders make it', () => {
    expect(axisScale(getDefaultWeights())).toBe(45);
    expect(axisScale({ ...getDefaultWeights(), income: 100, employment: 100 })).toBe(204);
  });

  it('going back to the default distance restores the default weights exactly', () => {
    const w = getDefaultWeights();
    for (const a of QUALITY_AXES) {
      const moved = withAxisWeight(w, a, 40);
      expect(isCustomWeights(moved), a.id).toBe(true);
      expect(isCustomWeights(withAxisWeight(moved, a, defaultAxisWeight(a), w)), a.id).toBe(false);
    }
  });

  it('a harm stays a harm: more quiet weighs noise further below zero', () => {
    const w = withAxisWeight(getDefaultWeights(), axis('quiet'), 28);
    expect(w.noise_pollution).toBe(-28);
  });

  it('an axis pushed to zero comes back with its own mix', () => {
    const family = getPersonaWeights('family');
    const off = withAxisWeight(family, axis('services'), 0);
    expect(off.services).toBe(0);
    const back = withAxisWeight(off, axis('services'), axisWeight(family, axis('services')), family);
    expect(back.services).toBeGreaterThan(back.school_quality);
    expect(back.school_quality).toBeGreaterThan(0);
  });
});

describe('QualityRadar', () => {
  it('is six named sliders that keys can move', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<QualityRadar weights={getDefaultWeights()} onChange={onChange} />);
    const sliders = screen.getAllByRole('slider');
    expect(sliders).toHaveLength(6);
    expect(sliders.map((s) => Number(s.getAttribute('aria-valuenow')))).toEqual(QUALITY_AXES.map(defaultAxisWeight));
    fireEvent.keyDown(sliders[0], { key: 'End' });
    act(() => { vi.runAllTimers(); });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(axisWeight(onChange.mock.calls[0][0], axis('safety'))).toBe(45);
  });

  it('does not lose the last move when it closes at once', () => {
    const onChange = vi.fn();
    const { unmount } = render(<QualityRadar weights={getDefaultWeights()} onChange={onChange} />);
    fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'Home' });
    unmount();
    expect(onChange.mock.calls[0][0].safety).toBe(0);
  });
});

describe('CustomQualityPanel', () => {
  it('opens on the radar, with every factor one click away', () => {
    render(<CustomQualityPanel weights={getDefaultWeights()} onChange={vi.fn()} onClose={vi.fn()} />);
    expect(document.querySelector('input[type=range]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('custom_quality.advanced') }));
    expect(document.querySelectorAll('input[type=range]').length).toBeGreaterThan(6);
  });

  it('keeps the ready-made profiles folded, naming the one in use', () => {
    render(<CustomQualityPanel weights={getDefaultWeights()} onChange={vi.fn()} onClose={vi.fn()} />);
    const fold = screen.getByRole('button', { name: new RegExp(t('custom_quality.personas')) });
    expect(fold.textContent).toContain('Oletus');
    expect(screen.queryByRole('button', { name: 'Lapsiperhe' })).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByRole('button', { name: 'Lapsiperhe' })).toBeTruthy();
  });
});
