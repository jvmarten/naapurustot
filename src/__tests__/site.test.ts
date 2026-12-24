import { describe, it, expect } from 'vitest';
import { apiOrigin, SITE_ORIGINS } from '../utils/site';

describe('site addresses', () => {
  it('are bare https origins, so a path can be appended', () => {
    for (const o of Object.values(SITE_ORIGINS)) expect(new URL(o).origin).toBe(o);
  });

  it('sends each domain to the API under its own name', () => {
    expect(apiOrigin('kindofplace.com')).toBe('https://api.kindofplace.com');
    expect(apiOrigin('www.kindofplace.com')).toBe('https://api.kindofplace.com');
    for (const h of ['naapurustot.fi', 'next.naapurustot.fi', 'localhost', 'notkindofplace.com', 'kindofplace.com.evil.example']) {
      expect(apiOrigin(h), h).toBe('https://api.naapurustot.fi');
    }
  });
});
