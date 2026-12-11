import { describe, expect, it } from 'vitest';
import { formatBytes, formatDeletesIn, formatEta, formatPercent, formatSpeed } from '@/lib/format';

describe('formatting', () => {
  it.each([[0, '0 B'], [512, '512 B'], [1024, '1 KB'], [1536, '1.5 KB'], [5 * 1024 ** 2, '5 MB'], [1.25 * 1024 ** 3, '1.3 GB'], [250 * 1024 ** 3, '250 GB'], [NaN, '0 B']])('bytes %d -> %s', (n, s) => {
    expect(formatBytes(n)).toBe(s);
  });
  it('speed', () => {
    expect(formatSpeed(4.2 * 1024 ** 2)).toBe('4.2 MB/s');
    expect(formatSpeed(0)).toBe('0 B/s');
  });
  it.each([[null, 'Calculating time…'], [10, 'Almost done'], [90, '2 min remaining'], [12 * 60, '12 min remaining'], [65 * 60, '1 h 5 min remaining'], [3 * 3600, '3 h remaining'], [30 * 3600, '1 d 6 h remaining']])('eta %s -> %s', (s, out) => {
    expect(formatEta(s)).toBe(out);
  });
  it('deletes-in wording', () => {
    const now = Date.UTC(2026, 0, 1);
    const at = (ms: number) => new Date(now + ms).toISOString();
    expect(formatDeletesIn(at(2 * 24 * 3600e3 + 60e3), now)).toBe('Deletes in 2 days');
    expect(formatDeletesIn(at(5 * 3600e3), now)).toBe('Deletes in 5 hours');
    expect(formatDeletesIn(at(1800e3), now)).toBe('Deletes in under an hour');
    expect(formatDeletesIn(at(-5), now)).toBe('Deletes soon');
    expect(formatDeletesIn(null, now)).toBe('');
  });
  it('percent', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.004)).toBe('<1%');
    expect(formatPercent(0.456)).toBe('45%');
    expect(formatPercent(1)).toBe('100%');
    expect(formatPercent(0.9999)).toBe('99%');
  });
});
