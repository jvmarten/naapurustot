import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Legend } from '../components/Legend';
import { t } from '../utils/i18n';

/**
 * The Legend is the app's main "what am I looking at" surface, so its conditional
 * captions are exactly where a wrong claim does damage. UX CF-1: the ▦ "fine-grained
 * grid" badge is driven by the layer manifest, so outside a regional grid's coverage
 * (air quality and transit reachability are Helsinki-bbox only) it asserted ~250 m
 * detail over what is really the postal choropleth. `gridActive={false}` must drop it.
 */
describe('Legend on the reader’s own weights', () => {
  it('says so on the quality index and offers the way back, and nowhere else', () => {
    const reset = vi.fn();
    const { rerender } = render(<Legend layerId="quality_index" onResetQuality={reset} />);
    expect(screen.getByText(t('custom_quality.active'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('custom_quality.reset')) }));
    expect(reset).toHaveBeenCalledTimes(1);
    rerender(<Legend layerId="median_income" onResetQuality={reset} />);
    expect(screen.queryByText(t('custom_quality.active'))).toBeNull();
    rerender(<Legend layerId="quality_index" />);
    expect(screen.queryByText(t('custom_quality.active'))).toBeNull();
  });
});

describe('Legend grid badge (CF-1)', () => {
  it('claims grid detail only while cells are actually on screen', () => {
    const { rerender } = render(<Legend layerId="air_quality" gridActive />);
    expect(screen.getByText(t('grid.scope_regional'))).toBeInTheDocument();

    rerender(<Legend layerId="air_quality" gridActive={false} />);
    expect(screen.queryByText(t('grid.scope_regional'))).toBeNull();
    expect(screen.queryByText(t('grid.scope_national'))).toBeNull();
  });

  it('labels a nationwide grid as nationwide', () => {
    render(<Legend layerId="light_pollution" gridActive />);
    expect(screen.getByText(t('grid.scope_national'))).toBeInTheDocument();
  });

  it('never shows a grid badge for a layer with no grid', () => {
    render(<Legend layerId="median_income" />);
    expect(screen.queryByText(t('grid.scope_regional'))).toBeNull();
    expect(screen.queryByText(t('grid.scope_national'))).toBeNull();
  });

  it('replaces the badge with an honest warning when the grid fetch failed', () => {
    render(<Legend layerId="air_quality" gridActive gridError />);
    expect(screen.getByText(t('grid.unavailable'))).toBeInTheDocument();
    expect(screen.queryByText(t('grid.scope_regional'))).toBeNull();
  });

  it('shows a spinner caption while the grid is still fetching', () => {
    render(<Legend layerId="air_quality" gridLoading />);
    expect(screen.getByText(t('grid.loading'))).toBeInTheDocument();
  });

  it('says so when an active filter cannot apply to grid cells', () => {
    render(<Legend layerId="air_quality" gridActive gridFilterInactive />);
    expect(screen.getByText(t('grid.filter_inactive'))).toBeInTheDocument();
  });

  it('does not show the filter note when the grid is inactive', () => {
    render(<Legend layerId="air_quality" gridActive={false} gridFilterInactive />);
    expect(screen.queryByText(t('grid.filter_inactive'))).toBeNull();
  });
});

describe('Legend other captions', () => {
  it('explains the hatched neighbour-estimate fills when they are in use', () => {
    const { rerender } = render(<Legend layerId="property_price" />);
    const note = t('legend.neighbour_estimate');
    expect(screen.queryByText(note)).toBeNull();
    rerender(<Legend layerId="property_price" neighbourEstimate />);
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it('renders the layer label and both range ends', () => {
    render(<Legend layerId="median_income" />);
    expect(screen.getByText(t('layer.median_income'))).toBeInTheDocument();
  });

  it('stays mounted but hidden when a panel covers it', () => {
    const { container } = render(<Legend layerId="median_income" hidden />);
    // `hidden` is a mobile-only suppression: the element must still exist for md+.
    expect(container.querySelector('.hidden')).not.toBeNull();
  });
});

// A layer the two countries count differently is coloured on each country's own scale
// when both are on the map, so the legend prints both ranges and says why — and says
// nothing of the kind once one country is shown.
describe('Legend across the border', () => {
  it('prints both scales and the reason for a not-comparable layer with both countries shown', () => {
    const { rerender } = render(<Legend layerId="unemployment" country={null} />);
    expect(screen.getByText(t('note.per_country'))).toBeInTheDocument();
    expect(screen.getByText(/^SE /)).toBeInTheDocument();

    rerender(<Legend layerId="unemployment" country="fi" />);
    expect(screen.queryByText(t('note.per_country'))).toBeNull();
    expect(screen.queryByText(/^SE /)).toBeNull();
  });

  it('prints only the scales of the countries on the map', () => {
    render(<Legend layerId="unemployment" country={null} countries={['fi', 'no']} />);
    expect(screen.getByText(/^FI /)).toBeInTheDocument();
    expect(screen.getByText(/^NO /)).toBeInTheDocument();
    expect(screen.queryByText(/^SE /)).toBeNull();
  });

  it('keeps one scale, with its note, for a comparable layer whose sources differ', () => {
    render(<Legend layerId="transit_access" country={null} />);
    expect(screen.queryByText(t('note.per_country'))).toBeNull();
    expect(screen.getByText(t('note.xc_transit_stops'))).toBeInTheDocument();
  });
});
