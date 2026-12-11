import type { KycStatus, TransferStatus } from './status';

export interface BankInfo {
  code: string;
  name: string;
  logoUrl: string | null;
}

export interface ProvisionedAccount {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface WalletSnapshot {
  providerWalletId: string;
  reference: string;
  status: 'PENDING' | 'ACTIVE' | 'FAILED';
  availableMinor: bigint;
  inTransitMinor: bigint;
  accounts: ProvisionedAccount[];
}

export interface TransferResult {
  providerTransferId: string;
  reference: string;
  status: TransferStatus;
  amountMinor: bigint;
  feeMinor: bigint;
  failureReason: string | null;
}

export interface PaymentProvider {
  createSalaryWallet(input: {
    reference: string;
    userId: string;
    email: string;
    name: string;
    idType: 'BVN' | 'NIN';
    idNumber: string;
  }): Promise<WalletSnapshot>;

  getWallet(reference: string): Promise<WalletSnapshot>;

  creditWallet(input: {
    walletRef: string;
    reference: string;
    amountMinor: bigint;
    narration: string;
  }): Promise<{ providerTxId: string; reference: string }>;

  listBanks(): Promise<BankInfo[]>;

  resolveBankAccount(bankCode: string, accountNumber: string): Promise<{ accountName: string }>;

  createTransfer(input: {
    reference: string;
    sourceWalletRef: string;
    amountMinor: bigint;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    narration: string;
  }): Promise<TransferResult>;

  getTransfer(reference: string): Promise<TransferResult>;

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string): boolean;
}

export interface KycCheckResult {
  status: KycStatus;
  providerRef?: string;
  fullName?: string;
  reason?: string;
}

export interface VerificationProvider {
  readonly region: string;
  verifyIdentity(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
    firstName: string;
    lastName: string;
  }): Promise<KycCheckResult>;

  verifyLiveness(input: {
    idType: 'BVN' | 'NIN';
    idNumber: string;
    selfieBase64: string;
  }): Promise<KycCheckResult>;
}

export interface EmailProvider {
  send(input: { to: string; subject: string; html: string; text: string }): Promise<void>;
}
