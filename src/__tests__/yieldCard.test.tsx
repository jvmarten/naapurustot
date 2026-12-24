import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { YieldCard } from '../components/profile/explorer/YieldCard';
import { grossYield, netIncome, netYield } from '../components/profile/explorer/yield';
import { DERIVED_ESTIMATES } from '../utils/spatialEstimate';

afterEach(cleanup);

describe('rental yield', () => {
  const flat = { price: 200_000, rent: 1_000, charge: 200, vacancy: 5, tax: 1.5 };

  it('gross is a year of rent over the price', () => {
    expect(grossYield(flat)).toBeCloseTo(6);
    expect(grossYield({ price: 0, rent: 900 })).toBeNull();
  });

  it('net takes off the empty months and the charge, which runs in them too, and adds the tax to the price', () => {
    expect(netIncome(flat)).toBeCloseTo(12 * (950 - 200));
    expect(netYield(flat)).toBeCloseTo((100 * 9_000) / 203_000);
  });

  it('an estimate is derived by the same formula', () => {
    expect(DERIVED_ESTIMATES.gross_rental_yield_pct.of(5_000, 25)).toBeCloseTo(6);
  });
});

describe('YieldCard', () => {
  it("starts from the area's figures and follows what is typed", () => {
    render(<YieldCard props={{ property_price_sqm: 5_000, rental_price_sqm: 25 }} />);
    expect(screen.getByText(/^6[.,]0/)).toBeInTheDocument();
    const price = screen.getAllByRole('spinbutton')[1] as HTMLInputElement;
    expect(price.value).toBe('200000');
    fireEvent.change(price, { target: { value: '100000' } });
    expect(screen.getByText(/^12[.,]0/)).toBeInTheDocument();
  });

  it('is absent where neither figure is known', () => {
    const { container } = render(<YieldCard props={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
