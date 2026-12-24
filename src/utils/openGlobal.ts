/**
 * From naapurustot.fi to kindofplace.com, taking along what the browser keeps per site: what
 * this device has stored, and the login. Both travel in the address's fragment, which is never
 * sent to a server; TAKE_OVER_SCRIPT (scripts/lib/two-sites.mjs) picks them up there.
 */
import { GLOBAL_ORIGIN } from './site';
import { getLang } from './i18n';
import { api } from './api';

/** @param search What to show there, as a map address (`city=se`); World when empty. */
export async function openGlobal(search: string): Promise<void> {
  const query = new URLSearchParams(search);
  if (query.get('city') === 'all') query.delete('city');
  if (!query.has('lang')) query.set('lang', getLang());
  let hash = '';
  try {
    hash = `#keep=${encodeURIComponent(JSON.stringify(localStorage))}`;
    if (localStorage.getItem('has_session')) {
      // A one-time code for this login. A server that does not answer must not hold the reader here.
      const code = await Promise.race([
        api.handoff().then((r) => r.data?.code),
        new Promise<undefined>((done) => { setTimeout(done, 2000); }),
      ]);
      if (code) hash += `&login=${code}`;
    }
  } catch { /* storage unavailable: nothing to bring */ }
  location.assign(`${GLOBAL_ORIGIN}/?${query}${hash}`);
}
