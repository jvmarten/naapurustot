import { describe, it, expect, vi, afterEach } from 'vitest';
// @ts-expect-error -- node builtins are not in the app tsconfig's types
import { existsSync } from 'node:fs';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { LanguagePicker } from '../components/LanguagePicker';

afterEach(cleanup);

const trigger = () => screen.getByRole('button', { name: /^Kieli: / });

describe('LanguagePicker', () => {
  it('lists every language by name with a flag file that exists', () => {
    const { container } = render(<LanguagePicker lang="fi" onLangChange={() => {}} compact />);
    expect(trigger().textContent).toBe('FI');
    expect(screen.queryByText('English')).toBeNull();
    fireEvent.click(trigger());
    for (const name of ['Suomi', 'English', 'Svenska']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Suomi' }).getAttribute('aria-current')).toBe('true');
    const flags = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src')!);
    expect(flags).toHaveLength(3);
    for (const src of flags) expect(existsSync(`public${src}`), src).toBe(true);
  });

  it('picks a language, closes and spins until the dictionary lands', async () => {
    let done!: () => void;
    const onLangChange = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const { container } = render(<LanguagePicker lang="fi" onLangChange={onLangChange} />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('button', { name: 'Svenska' }));
    expect(onLangChange).toHaveBeenCalledWith('sv');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.animate-spin')).toBeTruthy();
    await act(async () => done());
    expect(container.querySelector('.animate-spin')).toBeNull();
  });

  it('closes on Escape without passing it on, and on an outside click', () => {
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    render(<LanguagePicker lang="fi" onLangChange={() => {}} />);
    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByRole('button', { name: 'English' }), { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(outer).not.toHaveBeenCalled();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
    fireEvent.click(trigger());
    fireEvent.mouseDown(document.body);
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });
});
