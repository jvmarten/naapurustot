import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DonateButton } from '../components/DonateButton';

afterEach(cleanup);

describe('DonateButton', () => {
  it('opens on the offer alone and explains it only when asked', async () => {
    render(<DonateButton />);
    fireEvent.click(screen.getByText('Tue projektia'));
    expect(screen.getByText(/^lno1/)).toBeTruthy();
    expect(screen.getByText('Näytä QR-koodi')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();

    fireEvent.click(screen.getByText('Mikä tämä on?'));
    const guide = await screen.findByRole('link');
    expect(guide.getAttribute('href')).toContain('bitcoin.org');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);

    fireEvent.click(screen.getByText('Mikä tämä on?'));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
