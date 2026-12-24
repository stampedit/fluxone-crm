import { describe, it, expect } from 'vitest';
import { assertLocalSupabaseUrl } from '../helpers/localEnv.mjs';

describe('test database guard', () => {
  it('accepts the local stack', () => {
    expect(assertLocalSupabaseUrl('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321');
    expect(assertLocalSupabaseUrl('http://localhost:54321')).toBe('http://localhost:54321');
  });

  it.each([
    'https://glcrfbtfadvcnpnyklxo.supabase.co',
    'https://abc.supabase.co',
    'http://127.0.0.1.evil.example:54321',
    'https://127.0.0.1:54321',
    'not a url',
  ])('rejects %s', (url) => {
    expect(() => assertLocalSupabaseUrl(url)).toThrow(/Refusing/);
  });

  it('is applied to the test process environment', () => {
    expect(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname).toBe('127.0.0.1');
  });
});
