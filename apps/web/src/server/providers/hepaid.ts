import crypto from 'node:crypto';
import type { TransferStatus } from '@paysplit/core';
import type { BankInfo, PaymentProvider, TransferResult, WalletSnapshot } from './ports';

interface HePaidEnvelope<T> {
  success: boolean;
  data: T | null;
  error: { code: string; message: string; details: unknown } | null;
}

interface HePaidWalletDto {
  id: string;
  reference: string;
  status: 'Pending' | 'Active' | 'Closed' | 'Failed';
  balance: { available: number; inTransit: number };
  fundingAccount?: {
    accountName: string;
    accounts: Array<{
      bankCode: string;
      bankName: string;
      accountNumber: string;
      accountName: string;
    }>;
  } | null;
}

interface HePaidTransferDto {
  id: string;
  reference: string;
  status: 'Pending' | 'Processing' | 'Succeeded' | 'Failed' | 'Reversed';
  amount: number;
  fee: number;
  failureReason: string | null;
}

export class HePaidError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function mapTransferStatus(s: HePaidTransferDto['status']): TransferStatus {
  switch (s) {
    case 'Pending':
      return 'PENDING';
    case 'Processing':
      return 'PROCESSING';
    case 'Succeeded':
      return 'SUCCEEDED';
    case 'Failed':
      return 'FAILED';
    case 'Reversed':
      return 'REVERSED';
  }
}

export class HePaidPaymentProvider implements PaymentProvider {
  private readonly baseUrl: string;
  private readonly secretKey: string;
  private readonly webhookSecret: string;

  constructor() {
    this.baseUrl = (process.env.HEPAID_BASE_URL ?? 'https://hepaid-be-dev-14573850302.europe-west1.run.app/v1').replace(/\/$/, '');
    this.secretKey = process.env.HEPAID_SECRET_KEY ?? '';
    this.webhookSecret = process.env.HEPAID_WEBHOOK_SECRET ?? '';
  }

  private async request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    if (!this.secretKey) throw new Error('HEPAID_SECRET_KEY is not configured');
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
    };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = idempotencyKey ?? crypto.randomUUID();
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });

    const json = (await res.json()) as HePaidEnvelope<T>;
    if (!res.ok || !json.success || json.data === null) {
      throw new HePaidError(
        json.error?.code ?? 'hepaid_error',
        json.error?.message ?? `HePaid HTTP ${res.status}`,
        res.status,
      );
    }
    return json.data;
  }

  private mapWallet(dto: HePaidWalletDto): WalletSnapshot {
    const status = dto.status === 'Active' ? 'ACTIVE' : dto.status === 'Failed' ? 'FAILED' : 'PENDING';
    return {
      providerWalletId: dto.id,
      reference: dto.reference,
      status,
      availableMinor: BigInt(dto.balance.available),
      inTransitMinor: BigInt(dto.balance.inTransit),
      accounts: (dto.fundingAccount?.accounts ?? []).map((a) => ({
        bankCode: a.bankCode,
        bankName: a.bankName,
        accountNumber: a.accountNumber,
        accountName: a.accountName,
      })),
    };
  }

  async getProduct(): Promise<{
    productId: string;
    productName: string;
    organizationId: string;
    organizationName: string;
    mode: 'Test' | 'Live';
    keyKind: 'Secret' | 'Public';
  }> {
    return this.request('GET', '/product');
  }

  async getBalances(): Promise<Array<{ currency: string; mode: string; available: number; inTransit: number }>> {
    return this.request('GET', '/balances');
  }

  async getWalletCredit(reference: string): Promise<{ id: string; reference: string; amount: number; currency: string; status?: string }> {
    return this.request('GET', `/wallets/credits/${encodeURIComponent(reference)}`);
  }

  async createSalaryWallet(input: {
    reference: string;
    userId: string;
    email: string;
    name: string;
    idType: 'BVN' | 'NIN';
    idNumber: string;
  }): Promise<WalletSnapshot> {
    // Do NOT pass customer.phone so the customer cannot take exclusive app control over withdrawals.
    const dto = await this.request<HePaidWalletDto>(
      'POST',
      '/wallets',
      {
        reference: input.reference,
        currency: 'NGN',
        customer: {
          externalId: input.userId,
          email: input.email,
          name: input.name,
        },
        identity: {
          type: input.idType === 'BVN' ? 'Bvn' : 'Nin',
          number: input.idNumber,
        },
      },
      `create-wallet-${input.reference}`,
    );
    return this.mapWallet(dto);
  }

  async getWallet(reference: string): Promise<WalletSnapshot> {
    const dto = await this.request<HePaidWalletDto>('GET', `/wallets/${encodeURIComponent(reference)}`);
    return this.mapWallet(dto);
  }

  async creditWallet(input: {
    walletRef: string;
    reference: string;
    amountMinor: bigint;
    narration: string;
  }): Promise<{ providerTxId: string; reference: string }> {
    const dto = await this.request<{ id: string; reference: string }>(
      'POST',
      `/wallets/${encodeURIComponent(input.walletRef)}/credits`,
      {
        reference: input.reference,
        amount: Number(input.amountMinor),
        currency: 'NGN',
        narration: input.narration,
      },
      input.reference,
    );
    return { providerTxId: dto.id, reference: dto.reference };
  }

  async listBanks(): Promise<BankInfo[]> {
    return this.request<BankInfo[]>('GET', '/banks?currency=NGN');
  }

  async resolveBankAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string }> {
    const dto = await this.request<{ accountName: string }>(
      'GET',
      `/banks/resolve?bankCode=${encodeURIComponent(bankCode)}&accountNumber=${encodeURIComponent(accountNumber)}&currency=NGN`,
    );
    return { accountName: dto.accountName };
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
    const dto = await this.request<HePaidTransferDto>(
      'POST',
      '/transfers',
      {
        reference: input.reference,
        amount: Number(input.amountMinor),
        currency: 'NGN',
        sourceWallet: input.sourceWalletRef,
        narration: input.narration,
        recipient: {
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
          accountName: input.accountName,
        },
      },
      input.reference,
    );
    return {
      providerTransferId: dto.id,
      reference: dto.reference,
      status: mapTransferStatus(dto.status),
      amountMinor: BigInt(dto.amount),
      feeMinor: BigInt(dto.fee ?? 0),
      failureReason: dto.failureReason,
    };
  }

  async getTransfer(reference: string): Promise<TransferResult> {
    const dto = await this.request<HePaidTransferDto>('GET', `/transfers/${encodeURIComponent(reference)}`);
    return {
      providerTransferId: dto.id,
      reference: dto.reference,
      status: mapTransferStatus(dto.status),
      amountMinor: BigInt(dto.amount),
      feeMinor: BigInt(dto.fee ?? 0),
      failureReason: dto.failureReason,
    };
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): boolean {
    const secret = process.env.HEPAID_WEBHOOK_SECRET ?? this.webhookSecret;
    if (!secret || !signatureHeader) return false;
    const parts = Object.fromEntries(signatureHeader.split(',').map((p) => p.split('=')));
    const t = parts.t;
    const v1 = parts.v1;
    if (!t || !v1 || !/^\d+$/.test(t)) return false;

    const ageSec = Math.abs(Date.now() / 1000 - Number(t));
    if (ageSec > 300) return false;

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${t}.`)
      .update(rawBody)
      .digest('hex');

    const a = Buffer.from(v1);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

export const hepaidProvider = new HePaidPaymentProvider();
