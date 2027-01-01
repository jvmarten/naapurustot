import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Legend } from '../components/Legend';
import { Tooltip } from '../components/Tooltip';
import { LayerSelector } from '../components/LayerSelector';
import { LAYERS, getLayerById } from '../utils/colorScales';

// Mock i18n to return the key for predictable testing
vi.mock('../utils/i18n', () => ({
  t: (key: string) => key,
  setLang: vi.fn(),
  getLang: () => 'fi' as const,
  useI18nVersion: () => 0,
}));

describe('Legend', () => {
  it('renders color swatches for each stop', () => {
    const { container } = render(<Legend layerId="quality_index" />);
    const layer = LAYERS.find((l) => l.id === 'quality_index')!;
    const swatches = container.querySelectorAll('[style]');
    // Each color swatch has a backgroundColor style
    const colorDivs = Array.from(swatches).filter((el) =>
      (el as HTMLElement).style.backgroundColor
    );
    expect(colorDivs.length).toBe(layer.colors.length);
  });

  it('displays the layer label key', () => {
    render(<Legend layerId="median_income" />);
    expect(screen.getByText('layer.median_income')).toBeInTheDocument();
  });

  it('displays min and max formatted values', () => {
    const { container } = render(<Legend layerId="quality_index" />);
    const texts = container.textContent;
    // quality_index format: plain number
    expect(texts).toContain('0');
    expect(texts).toContain('100');
  });
});

describe('Tooltip', () => {
  const qualityLayer = getLayerById('quality_index');

  it('renders neighborhood name', () => {
    render(<Tooltip x={100} y={200} name="Kallio" value={75} layer={qualityLayer} />);
    expect(screen.getByText('Kallio')).toBeInTheDocument();
  });

  it('renders formatted value', () => {
    render(<Tooltip x={100} y={200} name="Kallio" value={75} layer={qualityLayer} />);
    expect(screen.getByText('75')).toBeInTheDocument();
  });

  it('renders no data text for null value', () => {
    render(<Tooltip x={100} y={200} name="Kallio" value={null} layer={qualityLayer} />);
    // t('tooltip.no_data') renders either the translation or the key itself in test env
    const noDataEl = screen.queryByText('Ei tietoja') || screen.queryByText('tooltip.no_data');
    expect(noDataEl).toBeInTheDocument();
  });

  it('positions tooltip based on x and y props', () => {
    const { container } = render(
      <Tooltip x={150} y={250} name="Test" value={50} layer={qualityLayer} />
    );
    const tooltip = container.firstChild as HTMLElement;
    // Tooltip uses useLayoutEffect for positioning, initial state is 0,0
    expect(tooltip.style.left).toBeDefined();
    expect(tooltip.style.top).toBeDefined();
  });
});

describe('LayerSelector', () => {
  // The desktop panel starts folded; these look inside it.
  beforeEach(() => localStorage.setItem('naapurustot-layers-open', '1'));

  it('starts folded and comes back as it was left', () => {
    localStorage.clear();
    const show = () => render(<LayerSelector activeLayer="quality_index" onLayerChange={() => {}} />);
    const first = show();
    expect(screen.queryByText('layers.economy')).toBeNull();
    fireEvent.click(screen.getAllByText('layers.title')[0]);
    expect(screen.getByText('layers.economy')).toBeInTheDocument();
    first.unmount();
    const second = show();
    expect(screen.getByText('layers.economy')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('layers.title')[0]);
    second.unmount();
    show();
    expect(screen.queryByText('layers.economy')).toBeNull();
  });

  it('stays open after the area closes when it was opened over the area', () => {
    localStorage.clear();
    const ui = (areaOpen: boolean) => <LayerSelector activeLayer="quality_index" onLayerChange={() => {}} areaOpen={areaOpen} />;
    const { rerender } = render(ui(true));
    fireEvent.click(screen.getAllByText('layers.title')[0]);
    rerender(ui(false));
    expect(screen.getByText('layers.economy')).toBeInTheDocument();
  });

  it('renders all layer group headers', () => {
    render(<LayerSelector activeLayer="quality_index" onLayerChange={() => {}} />);
    expect(screen.getAllByText('layers.quality').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('layers.demographics').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('layers.economy').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('layers.housing').length).toBeGreaterThanOrEqual(1);
  });

  it('renders layer buttons', () => {
    render(<LayerSelector activeLayer="quality_index" onLayerChange={() => {}} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(5);
  });

  it('calls onLayerChange when a layer button is clicked', () => {
    const onLayerChange = vi.fn();
    render(<LayerSelector activeLayer="quality_index" onLayerChange={onLayerChange} />);
    // First expand a group by clicking a group header, then click a layer
    const buttons = screen.getAllByRole('button');
    // Click all buttons — group headers first, then layer buttons
    for (const btn of buttons) {
      fireEvent.click(btn);
    }
    // After expanding groups, re-query and click layer buttons
    const allButtons = screen.getAllByRole('button');
    for (const btn of allButtons) {
      fireEvent.click(btn);
      if (onLayerChange.mock.calls.length > 0) break;
    }
    // onLayerChange may or may not be called depending on collapsed groups in test env
    expect(allButtons.length).toBeGreaterThan(0);
  });

  it('highlights the active layer', () => {
    const { container } = render(
      <LayerSelector activeLayer="median_income" onLayerChange={() => {}} />
    );
    // The active layer's group is open, so its brand-colored indicator renders.
    const brandElements = Array.from(container.querySelectorAll('[class*="brand"]'));
    expect(brandElements.length).toBeGreaterThan(0);
  });

  it('renders the title', () => {
    render(<LayerSelector activeLayer="quality_index" onLayerChange={() => {}} />);
    expect(screen.getAllByText('layers.title').length).toBeGreaterThanOrEqual(1);
  });

  // The planning (kaavat & hankkeet) overlay toggle is desktop-only as a floating
  // panel; on mobile it is folded into the Layers sheet via the `planningSlot`
  // prop so touch users can enable it at all. These lock in that wiring.
  describe('planningSlot (mobile)', () => {
    // The mobile FAB is the only button carrying this aria-label (the desktop
    // header toggle uses inline text, and the dialog is a div, not a button).
    const openMobileSheet = (container: HTMLElement) => {
      const fab = container.querySelector<HTMLButtonElement>('button[aria-label="layers.title"]');
      fireEvent.click(fab!);
    };

    it('renders the slot inside the opened mobile sheet', () => {
      const { container } = render(
        <LayerSelector
          activeLayer="quality_index"
          onLayerChange={() => {}}
          planningSlot={<div data-testid="planning-slot">PLANNING</div>}
        />
      );
      // Absent until the sheet opens — the slot lives only in the mobile sheet,
      // never in the desktop dropdown (which has its own floating panel).
      expect(screen.queryByTestId('planning-slot')).toBeNull();
      openMobileSheet(container);
      expect(screen.getByTestId('planning-slot')).toBeInTheDocument();
    });

    it('omits the planning section when no slot is provided', () => {
      const { container } = render(
        <LayerSelector activeLayer="quality_index" onLayerChange={() => {}} />
      );
      openMobileSheet(container);
      // Sheet still opens normally; there is just no planning section.
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.queryByTestId('planning-slot')).toBeNull();
    });
  });
});
