import { describe, it, expect } from 'vitest';
import { apiOrigin } from '../utils/site';

describe('site addresses', () => {
  it('sends each domain to the API under its own name', () => {
    expect(apiOrigin('kindofplace.com')).toBe('https://api.kindofplace.com');
    expect(apiOrigin('www.kindofplace.com')).toBe('https://api.kindofplace.com');
    for (const h of ['naapurustot.fi', 'next.naapurustot.fi', 'localhost', 'notkindofplace.com', 'kindofplace.com.evil.example']) {
      expect(apiOrigin(h), h).toBe('https://api.naapurustot.fi');
    }
  });
});
