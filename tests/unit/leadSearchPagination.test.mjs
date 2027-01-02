import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidGooglePageToken } from '@/utils/googlePlaces';

const authFetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/apiClient', () => ({ authFetch: authFetchMock }));

const jsonResponse = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
});

describe('Google Places pagination resilience', () => {
  it('accepts realistic long Google page tokens without allowing control characters', () => {
    expect(isValidGooglePageToken('x'.repeat(848))).toBe(true);
    expect(isValidGooglePageToken('x'.repeat(2048))).toBe(true);
    expect(isValidGooglePageToken('x'.repeat(2049))).toBe(false);
    expect(isValidGooglePageToken(`token${String.fromCharCode(10)}injected`)).toBe(false);
  });

  afterEach(() => {
    authFetchMock.mockReset();
    vi.useRealTimers();
  });

  it('retries a not-yet-valid page token and then returns the next page', async () => {
    vi.useFakeTimers();
    const { __leadSearchTesting } = await import('@/services/dataService');
    authFetchMock
      .mockResolvedValueOnce(jsonResponse(400, { status: 'INVALID_REQUEST', error: 'Google Places API error: INVALID_REQUEST' }))
      .mockResolvedValueOnce(jsonResponse(200, { status: 'OK', results: [{ place_id: 'next-place' }], next_page_token: null }));

    const pending = __leadSearchTesting.callGoogleTextSearch('commercial offices in Sioux Falls, SD', 'page-token');
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(result.results).toEqual([{ place_id: 'next-place' }]);
  });

  it('keeps already collected results when a page token never becomes valid', async () => {
    vi.useFakeTimers();
    const { __leadSearchTesting } = await import('@/services/dataService');
    authFetchMock.mockResolvedValue(jsonResponse(400, { status: 'INVALID_REQUEST', error: 'Google Places API error: INVALID_REQUEST' }));

    const pending = __leadSearchTesting.callGoogleTextSearch('commercial offices in Sioux Falls, SD', 'page-token');
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(authFetchMock).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ results: [], next_page_token: null, apiCallCount: 1 });
  });
});
