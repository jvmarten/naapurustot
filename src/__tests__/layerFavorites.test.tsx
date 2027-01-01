/** Starred map layers: a group of their own at the top of the layer list, kept on the device. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LayerSelector } from '../components/LayerSelector';
import { t } from '../utils/i18n';

const KEY = 'naapurustot-layer-favorites';
const show = (onLayerChange = vi.fn()) => ({ onLayerChange, ...render(<LayerSelector activeLayer="population_density" onLayerChange={onLayerChange} />) });
const name = t('layer.population_density');

describe('layer favourites', () => {
  beforeEach(() => { localStorage.clear(); localStorage.setItem('naapurustot-layers-open', '1'); });

  it('stars a layer, lists it first, remembers it and lets it go', () => {
    const { unmount } = show();
    expect(screen.queryByText(t('favorites.title'))).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: `${t('favorites.add')}: ${name}` })[0]);
    expect(screen.getAllByText(t('favorites.title')).length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['population_density']);
    unmount();

    show();
    const stars = screen.getAllByRole('button', { name: `${t('favorites.remove')}: ${name}` });
    expect(stars.length).toBeGreaterThan(1); // in the favourites group and in its own
    fireEvent.click(stars[0]);
    expect(screen.queryByText(t('favorites.title'))).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([]);
  });

  it('survives a stored list it cannot read or no longer knows', () => {
    localStorage.setItem(KEY, '["gone_layer", 3, "population_density"]');
    const { unmount } = show();
    expect(screen.getAllByText(t('favorites.title')).length).toBeGreaterThan(0);
    unmount();
    localStorage.setItem(KEY, '{broken');
    show();
    expect(screen.queryByText(t('favorites.title'))).toBeNull();
  });

  it('lists each match once in a search', () => {
    localStorage.setItem(KEY, '["population_density"]');
    show();
    fireEvent.change(screen.getAllByPlaceholderText(t('layers.search_placeholder'))[0], { target: { value: name } });
    expect(screen.queryByText(t('favorites.title'))).toBeNull();
  });
});
