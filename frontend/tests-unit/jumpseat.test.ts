import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/core/config', () => ({ JUMPSEAT_ENABLED: true }));

import {
  ensureJumpseat,
  getJumpseat,
  getJumpseatProblem,
  JUMPSEAT_MAX_ROWS,
  jumpseatFrom,
  jumpseatReg,
  jumpseatVariants,
  normalizeJumpseat,
  resetJumpseat,
  subscribeJumpseat,
} from '../src/feed/jumpseat';

function item(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    timestamp: '2026-06-01T12:00:00Z',
    registration: 'N123AB',
    flightNumber: 'UA123',
    direction: 'From',
    categories: ['medical'],
    isAutomated: false,
    cleanedText: 'PAX IN 14C FEELING UNWELL',
    ...over,
  };
}

describe('jumpseatReg', () => {
  it('upper-cases and accepts letters, digits and dashes', () => {
    expect(jumpseatReg(' n123ab ')).toBe('N123AB');
    expect(jumpseatReg('G-ABCD')).toBe('G-ABCD');
  });

  it('rejects what the proxy would refuse', () => {
    for (const reg of [null, undefined, '', 'A', 'N123 AB', 'N123AB&limit=500', 'TOOLONGREG12']) {
      expect(jumpseatReg(reg)).toBeNull();
    }
  });
});

describe('jumpseatVariants', () => {
  it('asks for a dashed registration both ways', () => {
    expect(jumpseatVariants('C-FRQK')).toEqual(['C-FRQK', 'CFRQK']);
    expect(jumpseatVariants('94-00321')).toEqual(['94-00321', '9400321']);
  });

  it('asks once for a registration without a dash', () => {
    expect(jumpseatVariants('N123AB')).toEqual(['N123AB']);
  });
});

describe('jumpseatFrom', () => {
  it('is 24 hours back, cut to the hour, in UTC without a zone', () => {
    expect(jumpseatFrom(Date.UTC(2026, 5, 2, 14, 37, 12))).toBe('2026-06-01T14:00:00');
  });

  it('is the same for every moment in one hour', () => {
    expect(jumpseatFrom(Date.UTC(2026, 5, 2, 14, 0, 0))).toBe(jumpseatFrom(Date.UTC(2026, 5, 2, 14, 59, 59)));
  });
});

describe('normalizeJumpseat', () => {
  it('maps a message', () => {
    expect(normalizeJumpseat({ items: [item()] })).toEqual([
      {
        id: 1,
        time: '2026-06-01T12:00:00Z',
        flight: 'UA123',
        direction: 'from',
        categories: ['medical'],
        text: 'PAX IN 14C FEELING UNWELL',
      },
    ]);
  });

  it('drops automated, empty, undated and repeated messages', () => {
    const out = normalizeJumpseat({
      items: [
        item({ id: 1 }),
        item({ id: 1 }),
        item({ id: 2, isAutomated: true }),
        item({ id: 3, cleanedText: '  ' }),
        item({ id: 4, cleanedText: null }),
        item({ id: 5, timestamp: 'soon' }),
        null,
        'nope',
      ],
    });
    expect(out.map((m) => m.id)).toEqual([1]);
  });

  it('keeps only categories it knows and tolerates missing fields', () => {
    const [m] = normalizeJumpseat({
      items: [item({ categories: ['wx', 'brand_new', 7], flightNumber: null, direction: null })],
    });
    expect(m).toMatchObject({ categories: ['wx'], flight: null, direction: null });
    expect(normalizeJumpseat({ items: [item({ categories: undefined })] })[0]!.categories).toEqual([]);
  });

  it('reads the string "null" as no flight number', () => {
    expect(normalizeJumpseat({ items: [item({ flightNumber: 'null' })] })[0]!.flight).toBeNull();
  });

  it('turns CRLF line ends into single newlines', () => {
    expect(normalizeJumpseat({ items: [item({ cleanedText: 'ONE\r\nTWO\rTHREE' })] })[0]!.text).toBe('ONE\nTWO\nTHREE');
  });

  it('sorts newest first and caps the rows', () => {
    const items = Array.from({ length: JUMPSEAT_MAX_ROWS + 5 }, (_, i) =>
      item({ id: i, timestamp: new Date(Date.UTC(2026, 5, 1, 0, i)).toISOString() })
    );
    const out = normalizeJumpseat({ items });
    expect(out).toHaveLength(JUMPSEAT_MAX_ROWS);
    expect(out[0]!.id).toBe(JUMPSEAT_MAX_ROWS + 4);
  });

  it('answers nothing for anything that is not a result list', () => {
    for (const raw of [null, undefined, 'x', {}, { items: 'x' }, { error: 'nope' }]) {
      expect(normalizeJumpseat(raw)).toEqual([]);
    }
  });
});

describe('ensureJumpseat', () => {
  const fetchMock = vi.fn();

  function answer(status: number, body: unknown = { items: [item()] }): void {
    fetchMock.mockResolvedValueOnce({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 5, 2, 14, 37));
    vi.stubGlobal('fetch', fetchMock);
    resetJumpseat();
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('asks the proxy for the registration and the window start, and tells listeners', async () => {
    answer(200);
    const heard: string[] = [];
    const off = subscribeJumpseat((reg) => heard.push(reg));
    ensureJumpseat('n123ab');
    await vi.runAllTimersAsync();
    off();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('/jumpseat/aircraft?reg=N123AB&from=2026-06-01T14:00:00');
    expect(heard).toEqual(['N123AB']);
    expect(getJumpseat('N123AB')).toHaveLength(1);
  });

  it('asks for a dashed registration both ways and merges the answers', async () => {
    answer(200, { items: [item({ id: 1, registration: 'C-FRQK' })] });
    answer(200, { items: [item({ id: 2, registration: 'CFRQK' }), item({ id: 1 })] });
    ensureJumpseat('C-FRQK');
    await vi.runAllTimersAsync();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/jumpseat/aircraft?reg=C-FRQK&from=2026-06-01T14:00:00',
      '/jumpseat/aircraft?reg=CFRQK&from=2026-06-01T14:00:00',
    ]);
    expect(getJumpseat('C-FRQK').map((m) => m.id).sort()).toEqual([1, 2]);
  });

  it('reuses an answer for five minutes, then asks again', async () => {
    answer(200);
    ensureJumpseat('N123AB');
    await vi.runAllTimersAsync();
    ensureJumpseat('N123AB');
    vi.advanceTimersByTime(4 * 60 * 1000);
    ensureJumpseat('N123AB');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    answer(200, { items: [] });
    vi.advanceTimersByTime(2 * 60 * 1000);
    ensureJumpseat('N123AB');
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getJumpseat('N123AB')).toEqual([]);
  });

  it('does not ask twice while a request is out', () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    ensureJumpseat('N123AB');
    ensureJumpseat('N123AB');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never asks without a usable registration', () => {
    ensureJumpseat(null);
    ensureJumpseat('');
    ensureJumpseat('N1 2');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('backs off for a minute after a rate limit, for every aircraft', async () => {
    answer(429);
    ensureJumpseat('N123AB');
    await vi.runAllTimersAsync();
    ensureJumpseat('N456CD');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    answer(200);
    vi.advanceTimersByTime(61 * 1000);
    ensureJumpseat('N456CD');
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('backs off after a network error', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    ensureJumpseat('N123AB');
    await vi.runAllTimersAsync();
    ensureJumpseat('N123AB');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getJumpseat('N123AB')).toEqual([]);
  });

  it.each([401, 402])('goes quiet for the page after a %i', async (status) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    answer(status, { error: 'nope' });
    ensureJumpseat('N123AB');
    await vi.runAllTimersAsync();
    vi.advanceTimersByTime(60 * 60 * 1000);
    ensureJumpseat('N123AB');
    ensureJumpseat('N456CD');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(getJumpseatProblem()).toBe(status === 401 ? 'key' : 'membership');
    warn.mockRestore();
  });
});
