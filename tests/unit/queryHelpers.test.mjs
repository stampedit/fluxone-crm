import { describe, expect, it, vi } from 'vitest';
import { fetchAllRows } from '@/lib/server/queryHelpers';

const queryForPages = (pages, calls) => () => ({
  range: vi.fn(async (from, to) => {
    calls.push([from, to]);
    const index = from / 2;
    return { data: pages[index] || [], error: null };
  }),
});

describe('fetchAllRows', () => {
  it('accumulates paginated reporting rows beyond one Supabase page', async () => {
    const calls = [];
    const result = await fetchAllRows(queryForPages([[{ id: 1 }, { id: 2 }], [{ id: 3 }]], calls), { pageSize: 2 });
    expect(result.error).toBeNull();
    expect(result.data).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(calls).toEqual([[0, 1], [2, 3]]);
  });

  it('returns query errors without hiding them behind partial analytics', async () => {
    const error = new Error('database unavailable');
    const result = await fetchAllRows(() => ({ range: async () => ({ data: null, error }) }), { pageSize: 2 });
    expect(result.data).toBeNull();
    expect(result.error).toBe(error);
  });
});
