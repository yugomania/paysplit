export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  let json: { success?: boolean; data?: T; error?: { code?: string; message?: string } } | null = null;
  try {
    json = (await res.json()) as { success?: boolean; data?: T; error?: { code?: string; message?: string } };
  } catch {
    // Non-JSON error response
  }

  if (!res.ok || !json?.success) {
    const code = json?.error?.code ?? `http_${res.status}`;
    const fallback =
      res.status === 401
        ? 'Your session has expired. Please sign in again.'
        : res.status === 403
          ? 'You do not have permission or KYC approval for this action.'
          : res.status === 429
            ? 'Too many requests. Please wait a moment and try again.'
            : 'Request failed. Please try again.';
    throw new ApiClientError(res.status, code, json?.error?.message ?? fallback);
  }

  return json.data as T;
}

export function formatKobo(minor: string | number | bigint | null | undefined): string {
  if (minor === null || minor === undefined) return '₦0.00';
  const val = typeof minor === 'bigint' ? minor : BigInt(String(minor));
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const naira = abs / 100n;
  const kobo = abs % 100n;
  const formattedNaira = naira.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}₦${formattedNaira}.${kobo.toString().padStart(2, '0')}`;
}

export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
