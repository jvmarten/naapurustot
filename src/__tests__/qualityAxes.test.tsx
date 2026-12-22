import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QualityRadar } from '../components/QualityRadar';
import { CustomQualityPanel } from '../components/CustomQualityPanel';
import { DEFAULT_LEVEL, QUALITY_AXES, axisLevel, axisShare, withAxisLevel } from '../utils/qualityAxes';
import { FACTOR_DIMENSION, QUALITY_FACTORS, getDefaultWeights, getPersonaWeights, isCustomWeights } from '../utils/qualityIndex';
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

  it('show the default as a regular shape whose shares add up to 100', () => {
    const w = getDefaultWeights();
    for (const a of QUALITY_AXES) expect(axisLevel(w, a), a.id).toBe(DEFAULT_LEVEL);
    expect(QUALITY_AXES.reduce((s, a) => s + axisShare(w, a), 0)).toBeCloseTo(100);
  });

  it('going back to 50 restores the default weights exactly', () => {
    const w = getDefaultWeights();
    for (const a of QUALITY_AXES) {
      const moved = withAxisLevel(w, a, 90);
      expect(isCustomWeights(moved), a.id).toBe(true);
      expect(isCustomWeights(withAxisLevel(moved, a, DEFAULT_LEVEL, w)), a.id).toBe(false);
    }
  });

  it('a harm stays a harm: more quiet weighs noise further below zero', () => {
    const w = withAxisLevel(getDefaultWeights(), axis('quiet'), 100);
    expect(w.noise_pollution).toBe(-28);
  });

  it('an axis pushed to zero comes back with its own mix', () => {
    const family = getPersonaWeights('family');
    const off = withAxisLevel(family, axis('services'), 0);
    expect(off.services).toBe(0);
    const back = withAxisLevel(off, axis('services'), axisLevel(family, axis('services')), family);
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
    for (const s of sliders) expect(s.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.keyDown(sliders[0], { key: 'End' });
    act(() => { vi.runAllTimers(); });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].safety).toBe(60);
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
});
