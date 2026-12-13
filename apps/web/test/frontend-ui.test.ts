import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch, formatDate, formatKobo } from '@/lib/api-client';

describe('Frontend API client & formatting helpers', () => {
  it('formats integer kobo values accurately without floating-point drift', () => {
    expect(formatKobo(0n)).toBe('₦0.00');
    expect(formatKobo('20000000')).toBe('₦200,000.00');
    expect(formatKobo(123456n)).toBe('₦1,234.56');
    expect(formatKobo('-5000')).toBe('-₦50.00');
    expect(formatKobo(null)).toBe('₦0.00');
  });

  it('formats dates safely with fallback', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('invalid-date')).toBe('—');
    expect(formatDate('2026-12-12T00:00:00.000Z')).toContain('2026');
  });

  it('parses { success: true, data } responses and surfaces structured { success: false, error } failures', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { role: 'USER' }, error: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, data: null, error: { code: 'kyc_required', message: 'Complete KYC first' } }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
      );

    await expect(apiFetch<{ role: string }>('/api/auth/login', { method: 'POST' })).resolves.toEqual({ role: 'USER' });

    await expect(apiFetch('/api/rules/1/activate', { method: 'POST' })).rejects.toMatchObject({
      status: 403,
      code: 'kyc_required',
      message: 'Complete KYC first',
    });

    fetchSpy.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
    await expect(apiFetch('/api/me')).rejects.toBeInstanceOf(ApiClientError);

    fetchSpy.mockRestore();
  });
});
