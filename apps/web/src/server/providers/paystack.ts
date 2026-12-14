import crypto from 'node:crypto';
import type { TransferStatus } from '@paysplit/core';
import type { BankInfo, PaymentProvider, TransferResult, WalletSnapshot } from './ports';

interface PaystackEnvelope<T> {
  status: boolean;
  message: string;
  data: T;
}

export class PaystackError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function mapTransferStatus(status: string): TransferStatus {
  switch (status.toLowerCase()) {
    case 'success':
      return 'SUCCEEDED';
    case 'failed':
    case 'abandoned':
    case 'blocked':
    case 'rejected':
      return 'FAILED';
    case 'reversed':
      return 'REVERSED';
    case 'otp':
    case 'pending':
    case 'received':
    case 'queued':
      return 'PENDING';
    default:
      return 'PROCESSING';
  }
}

export class PaystackPaymentProvider implements PaymentProvider {
  private readonly baseUrl: string;
  private readonly secretKey: string;
  private readonly publicKey: string;
  private readonly webhookSecret: string;

  constructor() {
    this.baseUrl = (process.env.PAYSTACK_BASE_URL ?? 'https://api.paystack.co').replace(/\/$/, '');
    this.secretKey = process.env.PAYSTACK_SECRET_KEY ?? '';
    this.publicKey = process.env.PAYSTACK_PUBLIC_KEY ?? '';
    this.webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET ?? '';
  }

  private assertTestModeSafe() {
    if (!this.secretKey) throw new Error('PAYSTACK_SECRET_KEY is not configured');
    if (process.env.NODE_ENV !== 'production' && this.secretKey.startsWith('sk_live_')) {
      throw new PaystackError(
        'paystack_live_key_blocked',
        'Live Paystack credentials (sk_live_) are blocked outside production.',
        403,
      );
    }
  }

  async testTransferRequest<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (this.baseUrl !== 'https://api.paystack.co' || !this.secretKey.startsWith('sk_test_') ||
        (path !== '/bank/resolve?account_number=1000000001&bank_code=057' && !/^\/transfer(?:recipient|\/finalize_transfer|\/verify\/pszen_[a-f0-9]{32})?$/.test(path))) {
      throw new Error('Paystack test transfer configuration invalid');
    }
    return this.request<T>(method, path, body);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    this.assertTestModeSafe();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
    };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });

    const json = (await res.json().catch(() => ({
      status: false,
      message: `Paystack HTTP ${res.status}`,
      data: null,
    }))) as PaystackEnvelope<T>;

    if (!res.ok || !json.status) {
      throw new PaystackError(
        res.status === 403 ? 'paystack_account_restricted' : 'paystack_error',
        json.message || `Paystack HTTP ${res.status}`,
        res.status,
      );
    }
    return json.data;
  }

  getPublicKey(): string {
    if (process.env.NODE_ENV !== 'production' && this.publicKey.startsWith('pk_live_')) {
      throw new PaystackError('paystack_live_key_blocked', 'Live Paystack public key blocked in non-production.', 403);
    }
    return this.publicKey;
  }

  async getBalances(): Promise<Array<{ currency: string; balance: number }>> {
    return this.request('GET', '/balance');
  }

  async createOrFetchCustomer(input: {
    email: string;
    firstName: string;
    lastName: string;
    phone?: string;
  }): Promise<{ customerCode: string; id: number }> {
    const dto = await this.request<{ customer_code: string; id: number }>('POST', '/customer', {
      email: input.email,
      first_name: input.firstName,
      last_name: input.lastName,
      phone: input.phone,
    });
    return { customerCode: dto.customer_code, id: dto.id };
  }

  async initializeTransaction(input: {
    email: string;
    amountMinor: bigint;
    reference: string;
    callbackUrl?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ authorizationUrl: string; accessCode: string; reference: string }> {
    const dto = await this.request<{ authorization_url: string; access_code: string; reference: string }>(
      'POST',
      '/transaction/initialize',
      {
        email: input.email,
        amount: Number(input.amountMinor),
        currency: 'NGN',
        reference: input.reference,
        callback_url: input.callbackUrl,
        metadata: input.metadata,
      },
    );
    return {
      authorizationUrl: dto.authorization_url,
      accessCode: dto.access_code,
      reference: dto.reference,
    };
  }

  async verifyTransaction(reference: string): Promise<{
    domain?: string;
    reference: string;
    status: string;
    amountMinor: bigint;
    currency: string;
    customerEmail: string | null;
    metadata: Record<string, unknown> | null;
    channel: string | null;
  }> {
    const dto = await this.request<{
      domain?: string;
      reference: string;
      status: string;
      amount: number;
      currency: string;
      channel?: string;
      customer?: { email?: string };
      metadata?: Record<string, unknown>;
    }>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    let metadata = dto.metadata ?? null;
    if (typeof metadata === 'string') {
      try { metadata = JSON.parse(metadata); } catch { metadata = null; }
    }
    return {
      domain: dto.domain,
      reference: dto.reference,
      status: dto.status,
      amountMinor: BigInt(dto.amount),
      currency: dto.currency,
      customerEmail: dto.customer?.email ?? null,
      metadata,
      channel: dto.channel ?? null,
    };
  }

  async createSalaryWallet(input: {
    reference: string;
    userId: string;
    email: string;
    name: string;
    idType: 'BVN' | 'NIN';
    idNumber: string;
  }): Promise<WalletSnapshot> {
    const [firstName, ...rest] = input.name.trim().split(/\s+/);
    const lastName = rest.join(' ') || firstName || 'Customer';
    const customer = await this.createOrFetchCustomer({
      email: input.email,
      firstName: firstName || 'Customer',
      lastName,
    });

    const preferredBank = this.secretKey.startsWith('sk_test_') ? 'test-bank' : 'wema-bank';
    const dva = await this.request<{
      id: number;
      account_name: string;
      account_number: string;
      active: boolean;
      bank?: { name?: string; slug?: string; id?: number };
    }>('POST', '/dedicated_account', {
      customer: customer.customerCode,
      preferred_bank: preferredBank,
    });

    return {
      providerWalletId: String(dva.id),
      reference: `ps_pk_${customer.customerCode}`,
      status: dva.active ? 'ACTIVE' : 'PENDING',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: [
        {
          bankCode: dva.bank?.slug ?? preferredBank,
          bankName: dva.bank?.name ?? 'Paystack Test Bank',
          accountNumber: dva.account_number,
          accountName: dva.account_name,
        },
      ],
    };
  }

  async getWallet(reference: string): Promise<WalletSnapshot> {
    const customerCode = reference.replace(/^ps_pk_/, '');
    const dto = await this.request<{
      id: number;
      customer_code: string;
      dedicated_account?: {
        id: number;
        account_name: string;
        account_number: string;
        active: boolean;
        bank?: { name?: string; slug?: string };
      } | null;
    }>('GET', `/customer/${encodeURIComponent(customerCode)}`);

    const dva = dto.dedicated_account;
    return {
      providerWalletId: dva ? String(dva.id) : String(dto.id),
      reference,
      status: dva?.active ? 'ACTIVE' : 'PENDING',
      availableMinor: 0n,
      inTransitMinor: 0n,
      accounts: dva
        ? [
            {
              bankCode: dva.bank?.slug ?? 'test-bank',
              bankName: dva.bank?.name ?? 'Paystack Test Bank',
              accountNumber: dva.account_number,
              accountName: dva.account_name,
            },
          ]
        : [],
    };
  }

  async creditWallet(): Promise<{ providerTxId: string; reference: string }> {
    throw new PaystackError(
      'paystack_unsupported_operation',
      'Paystack does not support direct API wallet crediting; use Paystack Checkout or Dedicated Virtual Account deposits.',
      400,
    );
  }

  async listBanks(): Promise<BankInfo[]> {
    const rows = await this.request<Array<{ code: string; name: string }>>(
      'GET',
      '/bank?country=nigeria&perPage=100',
    );
    return rows.map((b) => ({ code: b.code, name: b.name, logoUrl: null }));
  }

  async resolveBankAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string }> {
    const dto = await this.request<{ account_name: string }>(
      'GET',
      `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    );
    return { accountName: dto.account_name };
  }

  async createTransfer(input: {
    reference: string;
    sourceWalletRef: string;
    amountMinor: bigint;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    narration: string;
  }): Promise<TransferResult> {
    const recipient = await this.request<{ recipient_code: string }>('POST', '/transferrecipient', {
      type: 'nuban',
      name: input.accountName,
      account_number: input.accountNumber,
      bank_code: input.bankCode,
      currency: 'NGN',
    });

    const tr = await this.request<{
      id: number;
      transfer_code: string;
      reference: string;
      status: string;
      amount: number;
    }>('POST', '/transfer', {
      source: 'balance',
      amount: Number(input.amountMinor),
      recipient: recipient.recipient_code,
      reason: input.narration,
      reference: input.reference,
    });

    return {
      providerTransferId: tr.transfer_code || String(tr.id),
      reference: tr.reference,
      status: mapTransferStatus(tr.status),
      amountMinor: BigInt(tr.amount),
      feeMinor: 0n,
      failureReason: null,
    };
  }

  async getTransfer(reference: string): Promise<TransferResult> {
    const tr = await this.request<{
      id: number;
      transfer_code: string;
      reference: string;
      status: string;
      amount: number;
      failures?: string | null;
    }>('GET', `/transfer/verify/${encodeURIComponent(reference)}`);

    return {
      providerTransferId: tr.transfer_code || String(tr.id),
      reference: tr.reference,
      status: mapTransferStatus(tr.status),
      amountMinor: BigInt(tr.amount),
      feeMinor: 0n,
      failureReason: tr.failures ?? null,
    };
  }

  /**
   * Verifies Paystack v2 `Paystack-Signature` (`t=<unix>,v1=<kid>:<hmac-sha512>`)
   * using `PAYSTACK_WEBHOOK_SECRET` (`whsec_...`) with 300s replay protection.
   * Also supports legacy `x-paystack-signature` (raw-body HMAC-SHA512 with `PAYSTACK_SECRET_KEY`)
   * when passed without `t=`/`v1=` prefixes.
   */
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): boolean {
    if (!signatureHeader) return false;

    // Paystack v2: t=<unix>,v1=<kid>:<hex> (or multiple comma-separated v1 entries)
    if (signatureHeader.includes('t=') && signatureHeader.includes('v1=')) {
      const secret = process.env.PAYSTACK_WEBHOOK_SECRET ?? this.webhookSecret;
      if (!secret) return false;

      const segments = signatureHeader.split(',').map((s) => s.trim());
      const tPart = segments.find((s) => s.startsWith('t='));
      const v1Parts = segments.filter((s) => s.startsWith('v1='));
      if (!tPart || v1Parts.length === 0) return false;

      const t = tPart.slice(2);
      if (!/^\d+$/.test(t)) return false;

      const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(t));
      if (ageSec > 300) return false;

      const expected = crypto
        .createHmac('sha512', secret)
        .update(`${t}.`)
        .update(rawBody)
        .digest('hex');

      const expectedBuf = Buffer.from(expected, 'utf8');
      for (const v1 of v1Parts) {
        const val = v1.slice(3);
        const receivedHex = val.includes(':') ? val.split(':').slice(1).join(':') : val;
        if (!/^[0-9a-f]{128}$/i.test(receivedHex)) continue;
        const recvBuf = Buffer.from(receivedHex.toLowerCase(), 'utf8');
        if (recvBuf.length === expectedBuf.length && crypto.timingSafeEqual(recvBuf, expectedBuf)) {
          return true;
        }
      }
      return false;
    }

    // Legacy x-paystack-signature: HMAC-SHA512 of rawBody using PAYSTACK_SECRET_KEY
    const sk = process.env.PAYSTACK_SECRET_KEY ?? this.secretKey;
    if (!sk || !/^[0-9a-f]{128}$/i.test(signatureHeader)) return false;
    const expectedLegacy = crypto.createHmac('sha512', sk).update(rawBody).digest('hex');
    const a = Buffer.from(signatureHeader.toLowerCase(), 'utf8');
    const b = Buffer.from(expectedLegacy, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

export const paystackProvider = new PaystackPaymentProvider();
