import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useResizableWidth } from '../hooks/useResizableWidth';

const KEY = 'test-panel-width';
const maxFor = (w: number) => Math.min(720, w * 0.6);

function Probe() {
  const { width, handleProps } = useResizableWidth(KEY, 380, 320, maxFor);
  return <div {...handleProps} aria-label="resize" data-width={width} />;
}

describe('useResizableWidth', () => {
  beforeEach(() => {
    localStorage.clear();
    window.innerWidth = 1600;
  });

  it('starts at the default and remembers a keyboard step', () => {
    render(<Probe />);
    const h = screen.getByRole('separator', { name: 'resize' });
    expect(h).toHaveAttribute('data-width', '380');
    fireEvent.keyDown(h, { key: 'ArrowRight' });
    expect(h).toHaveAttribute('data-width', '400');
    expect(localStorage.getItem(KEY)).toBe('400');
  });

  it('clamps a stored width to the bounds the current window allows', () => {
    localStorage.setItem(KEY, '5000');
    render(<Probe />);
    expect(screen.getByRole('separator')).toHaveAttribute('data-width', '720');
  });

  it('never goes below the minimum, and Enter puts the default back', () => {
    render(<Probe />);
    const h = screen.getByRole('separator');
    fireEvent.keyDown(h, { key: 'Home' });
    expect(h).toHaveAttribute('data-width', '320');
    fireEvent.keyDown(h, { key: 'ArrowLeft' });
    expect(h).toHaveAttribute('data-width', '320');
    fireEvent.keyDown(h, { key: 'Enter' });
    expect(h).toHaveAttribute('data-width', '380');
  });
});
