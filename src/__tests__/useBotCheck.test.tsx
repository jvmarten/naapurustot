import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, act, fireEvent } from '@testing-library/react';
import { useBotCheck } from '../hooks/useBotCheck';

const altchaChallenge = vi.fn();
vi.mock('../utils/api', () => ({ api: { altchaChallenge: () => altchaChallenge() } }));

let answer: unknown;
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  constructor() { workers.push(this); }
  postMessage() { queueMicrotask(() => this.onmessage?.({ data: answer })); }
}

const open = () => renderHook(() => useBotCheck(true)).result;

describe('useBotCheck', () => {
  beforeEach(() => {
    vi.stubGlobal('Worker', FakeWorker);
    workers.length = 0;
    answer = { counter: 7 };
    altchaChallenge.mockReset().mockResolvedValue({ data: { signature: 's' } });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('starts when the form opens, not before', async () => {
    const { rerender } = renderHook(({ active }) => useBotCheck(active), { initialProps: { active: false } });
    expect(altchaChallenge).not.toHaveBeenCalled();
    await act(async () => rerender({ active: true }));
    expect(altchaChallenge).toHaveBeenCalledTimes(1);
  });

  it('gives each answer once, and solves a new one for a retry', async () => {
    const check = open();
    const first = await act(() => check.current.take());
    expect(JSON.parse(first!.altcha)).toEqual({ challenge: { signature: 's' }, solution: { counter: 7 } });
    expect(altchaChallenge).toHaveBeenCalledTimes(1);
    await act(() => check.current.take());
    expect(altchaChallenge).toHaveBeenCalledTimes(2);
    expect(workers.every((w) => w.terminate.mock.calls.length === 1)).toBe(true);
  });

  it('solves again when the form sat open past the challenge', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const check = open();
    vi.setSystemTime(Date.now() + 26 * 60 * 1000);
    await act(() => check.current.take());
    expect(altchaChallenge).toHaveBeenCalledTimes(2);
  });

  it('answers null when the server or the worker fails', async () => {
    altchaChallenge.mockResolvedValue({ error: 'down' });
    const check = open();
    expect(await act(() => check.current.take())).toBeNull();
    altchaChallenge.mockResolvedValue({ data: { signature: 's' } });
    answer = null;
    expect(await act(() => check.current.take())).toBeNull();
  });

  it('passes on what a bot wrote in the hidden field, which nobody can tab to', async () => {
    const check = open();
    const { container } = render(check.current.trap);
    const input = container.querySelector('input')!;
    expect(input.tabIndex).toBe(-1);
    fireEvent.change(input, { target: { value: 'spam' } });
    expect((await act(() => check.current.take()))!.website).toBe('spam');
  });
});
