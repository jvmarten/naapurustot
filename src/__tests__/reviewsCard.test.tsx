import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReviewsCard } from '../components/profile/explorer/ReviewsCard';

const review = { id: 'a', name: 'Testaaja', rating: 4, comment: '<b>Rauhallinen</b>', updatedAt: '2026-12-01T00:00:00Z' };
const me = { name: 'Oma Nimi', admin: false, canReview: true, mine: null };
const calls: Array<[string, RequestInit | undefined]> = [];
let answers: Record<string, unknown>;

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    const key = Object.keys(answers).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
    return key ? new Response(JSON.stringify(answers[key]), { status: 200 }) : new Response('{"error":"x"}', { status: 500 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('ReviewsCard', () => {
  it('shows everyone the reviews, as plain text, without asking who they are', async () => {
    answers = { '/reviews': { count: 1, average: 4, reviews: [review] } };
    render(<ReviewsCard pno="00530" />);
    expect(await screen.findByText('<b>Rauhallinen</b>')).toBeInTheDocument();
    expect(screen.getByText('Testaaja')).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('is absent when the server cannot answer', async () => {
    answers = {};
    const { container } = render(<ReviewsCard pno="00530" />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
  });

  it('lets a supporter write one, naming what is published', async () => {
    localStorage.setItem('has_session', '1');
    answers = { '/reviews': { count: 0, average: null, reviews: [] }, '/auth/reviews': me };
    render(<ReviewsCard pno="00530" />);
    fireEvent.click(await screen.findByRole('button'));
    expect(screen.getByText(/Oma Nimi/)).toBeInTheDocument();
    // Hidden inputs stay inside their star: loose, focusing one scrolled the whole page away.
    for (const r of screen.getAllByRole('radio')) expect(r.closest('label')!.className).toMatch(/\b(relative|absolute)\b/);
    fireEvent.click(screen.getByRole('radio', { name: '5/5' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Hyvä' } });
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    await waitFor(() => expect(calls.some(([, i]) => i?.method === 'PUT')).toBe(true));
    const put = calls.find(([, i]) => i?.method === 'PUT')!;
    expect(JSON.parse(put[1]!.body as string)).toEqual({ pno: '00530', rating: 5, comment: 'Hyvä' });
  });

  it('takes half stars and zero, and fills the stars under the pointer', async () => {
    localStorage.setItem('has_session', '1');
    answers = { '/reviews': { count: 0, average: null, reviews: [] }, '/auth/reviews': me };
    render(<ReviewsCard pno="00530" />);
    fireEvent.click(await screen.findByRole('button'));
    expect(screen.getAllByRole('radio')).toHaveLength(11);
    const publish = document.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(publish).toBeDisabled(); // nothing chosen is not zero
    const radio = (i: number) => screen.getAllByRole('radio')[i];
    const filled = () => (screen.getByRole('img').lastElementChild as HTMLElement).style.width;
    fireEvent.mouseEnter(radio(7).closest('label')!);
    expect(filled()).toBe('70%');
    expect(publish).toBeDisabled();
    fireEvent.mouseLeave(radio(7).closest('div')!);
    expect(filled()).toBe('0%');
    fireEvent.click(radio(0));
    expect(publish).toBeEnabled();
    fireEvent.click(radio(9));
    expect(filled()).toBe('90%');
    fireEvent.click(publish);
    await waitFor(() => expect(calls.some(([, i]) => i?.method === 'PUT')).toBe(true));
    expect(JSON.parse(calls.find(([, i]) => i?.method === 'PUT')![1]!.body as string).rating).toBe(4.5);
  });
});
