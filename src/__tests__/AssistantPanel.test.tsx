import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AssistantPanel } from '../components/AssistantPanel';
import { loadFiExtra, t } from '../utils/i18n';
import { api, type AssistAnswer, type AssistStatus } from '../utils/api';

vi.mock('../utils/analytics', () => ({ trackEvent: vi.fn() }));

const assistMock = vi.spyOn(api, 'assist');
const statusMock = vi.spyOn(api, 'getAssistStatus');

let account = 0;
/** A fresh account each time, because the conversation is kept for the one that had it. */
function renderPanel(props: Partial<React.ComponentProps<typeof AssistantPanel>> = {}) {
  const handlers = { onSelect: vi.fn(), onNeedLogin: vi.fn(), onUpgrade: vi.fn(), onClose: vi.fn() };
  const userId = `user-${++account}`;
  const view = render(<AssistantPanel lang="en" userId={userId} openArea={null} {...handlers} {...props} />);
  return { ...handlers, ...view, userId };
}

const answer = (text: string): AssistAnswer => ({
  answer: text,
  remaining: 2,
  areas: [{
    pno: '00530', name: 'Kallio', municipality: 'Helsinki', center: [24.95, 60.18],
    figures: [
      { label: 'Price', value: 5638, unit: '€/m²', decimals: 0, estimated: false },
      { label: 'Built', value: 1970, unit: 'year', decimals: 0, estimated: false },
      { label: 'Rent', value: 21.5, unit: '€/m²', decimals: 1, estimated: true },
    ],
  }],
});
const status = (s: Partial<AssistStatus>) => statusMock.mockResolvedValue({ data: { configured: true, tier: 'free', limit: 3, remaining: 3, ...s } });
const ask = (question: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: question } });
  fireEvent.click(screen.getByRole('button', { name: t('assist.submit') }));
};

beforeEach(async () => {
  await loadFiExtra();
  assistMock.mockReset();
  statusMock.mockReset();
  status({});
});

describe('AssistantPanel', () => {
  it('fills the question from an example, and shows what is left today', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: t('assist.example_2') }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(t('assist.example_2'));
    await screen.findByText(t('assist.remaining').replace('{n}', '3'));
  });

  it('shows the answer with its areas as buttons and their figures', async () => {
    assistMock.mockResolvedValue({ data: answer('Try [Kallio](00530).\n- Close to everything') });
    const { onSelect, container } = renderPanel({ openArea: '00100' });
    ask('where?');
    const link = await screen.findByRole('button', { name: 'Kallio' });
    expect(assistMock).toHaveBeenCalledWith({ query: 'where?', lang: 'en', pno: '00100', history: [] });
    expect(container.textContent).not.toContain('](');
    expect(screen.getByText('Close to everything')).toBeTruthy();
    expect(screen.getByText('1970')).toBeTruthy();
    expect(container.textContent).toMatch(/Rent ~21[.,]5 €\/m² \(/);
    expect(screen.getByText(t('assist.remaining').replace('{n}', '2'))).toBeTruthy();
    fireEvent.click(link);
    expect(onSelect).toHaveBeenCalledWith('00530', [24.95, 60.18]);
  });

  it('sends earlier exchanges with a follow-up, and keeps them when closed and reopened', async () => {
    assistMock.mockResolvedValue({ data: answer('First.') });
    const { userId } = renderPanel();
    ask('one');
    await screen.findByText('First.');
    ask('two');
    await waitFor(() => expect(assistMock).toHaveBeenCalledTimes(2));
    expect(assistMock.mock.calls[1][0].history).toEqual([{ question: 'one', answer: 'First.' }]);
    await waitFor(() => expect(screen.getAllByText('First.')).toHaveLength(2));
    cleanup();
    renderPanel({ userId });
    expect(screen.getByText('one')).toBeTruthy();
    cleanup();
    renderPanel();
    expect(screen.queryByText('one')).toBeNull();
  });

  it('gives the question back to edit when it fails', async () => {
    assistMock.mockResolvedValue({ error: 'nope' });
    renderPanel();
    ask('where?');
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('where?');
  });

  it.each([
    ['visitor', 'assist.sign_in', 'onNeedLogin'],
    ['free', 'assist.upgrade', 'onUpgrade'],
  ] as const)('a %s with no questions left is told how to get more', async (tier, button, handler) => {
    status({ tier, remaining: 0 });
    const handlers = renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: t(button) }));
    expect(handlers[handler]).toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('a PRO with none left is offered nothing to buy', async () => {
    status({ tier: 'pro', remaining: 0 });
    renderPanel();
    await screen.findByText(t('assist.out.pro'));
    expect(screen.queryByRole('button', { name: t('assist.upgrade') })).toBeNull();
  });
});
