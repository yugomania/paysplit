import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['USER', 'ADMIN']);
export const tokenPurposeEnum = pgEnum('token_purpose', ['VERIFY_EMAIL', 'RESET_PASSWORD']);
export const kycStatusEnum = pgEnum('kyc_status', [
  'NOT_STARTED',
  'IN_PROGRESS',
  'PENDING_REVIEW',
  'ACTION_REQUIRED',
  'APPROVED',
  'REJECTED',
  'REVERIFICATION_REQUIRED',
]);
export const salaryAccountStatusEnum = pgEnum('salary_account_status', ['PENDING', 'ACTIVE', 'FAILED']);
export const destinationTypeEnum = pgEnum('destination_type', ['WALLET', 'BENEFICIARY']);
export const allocationMethodEnum = pgEnum('allocation_method', ['FIXED', 'PERCENTAGE']);
export const ruleStatusEnum = pgEnum('rule_status', ['DRAFT', 'ACTIVE', 'PAUSED', 'DELETED']);
export const salaryCreditStatusEnum = pgEnum('salary_credit_status', ['CONFIRMED', 'SPLITTING', 'SPLIT', 'UNSPLIT']);
export const splitTriggerEnum = pgEnum('split_trigger', ['AUTOMATIC', 'MANUAL']);
export const executionStatusEnum = pgEnum('execution_status', [
  'PENDING',
  'SUCCESSFUL',
  'PARTIALLY_COMPLETED',
  'FAILED',
]);
export const itemStatusEnum = pgEnum('execution_item_status', [
  'PLANNED',
  'SUCCEEDED',
  'PENDING',
  'FAILED',
  'SKIPPED_INSUFFICIENT_FUNDS',
  'SKIPPED_INVALID',
]);
export const transferStatusEnum = pgEnum('transfer_status', [
  'QUEUED',
  'UNCERTAIN',
  'PENDING',
  'PROCESSING',
  'SUCCEEDED',
  'FAILED',
  'REVERSED',
]);
export const ledgerAccountKindEnum = pgEnum('ledger_account_kind', [
  'USER_SALARY',
  'USER_WALLET',
  'USER_IN_FLIGHT',
  'PROVIDER_CLEARING',
]);
export const directionEnum = pgEnum('ledger_direction', ['DEBIT', 'CREDIT']);
export const outboxStatusEnum = pgEnum('outbox_status', ['PENDING', 'SENT', 'FAILED']);
export const jobKindEnum = pgEnum('job_kind', [
  'SPLIT_EXECUTION',
  'TRANSFER_DISPATCH',
  'PROVIDER_RECONCILIATION',
  'EMAIL_NOTIFICATION',
]);
export const jobStatusEnum = pgEnum('job_status', ['PENDING', 'LOCKED', 'COMPLETED', 'DEAD_LETTER']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  role: userRoleEnum('role').notNull().default('USER'),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  country: text('country'),
  phone: text('phone'),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  userAgent: text('user_agent'),
  ip: text('ip'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const emailTokens = pgTable('email_tokens', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  purpose: tokenPurposeEnum('purpose').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const kycProfiles = pgTable('kyc_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  region: text('region').notNull().default('NG'),
  provider: text('provider').notNull().default('dojah'),
  status: kycStatusEnum('status').notNull().default('NOT_STARTED'),
  idType: text('id_type'), // 'BVN' | 'NIN'
  maskedId: text('masked_id'),
  idFingerprint: text('id_fingerprint'),
  providerRef: text('provider_ref'),
  livenessPassed: integer('liveness_passed').notNull().default(0),
  failureReason: text('failure_reason'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Short-lived encrypted BVN/NIN kept only until the HePaid salary wallet is provisioned, then deleted. */
export const kycSecrets = pgTable('kyc_secrets', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  idType: text('id_type').notNull(),
  ciphertext: text('ciphertext').notNull(),
  iv: text('iv').notNull(),
  tag: text('tag').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export interface FundingAccountInfo {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export const salaryAccounts = pgTable('salary_accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  providerWalletRef: text('provider_wallet_ref').notNull().unique(),
  providerWalletId: text('provider_wallet_id'),
  currency: text('currency').notNull().default('NGN'),
  status: salaryAccountStatusEnum('status').notNull().default('PENDING'),
  accounts: jsonb('accounts').$type<FundingAccountInfo[]>().notNull().default([]),
  expectedDayOfMonth: integer('expected_day_of_month'),
  failureReason: text('failure_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const goalWallets = pgTable('goal_wallets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  category: text('category').notNull(),
  targetMinor: bigint('target_minor', { mode: 'bigint' }),
  description: text('description'),
  currency: text('currency').notNull().default('NGN'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const beneficiaries = pgTable('beneficiaries', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  category: text('category').notNull(),
  bankCode: text('bank_code').notNull(),
  bankName: text('bank_name').notNull(),
  accountNumberEnc: text('account_number_enc').notNull(),
  accountLast4: text('account_last4').notNull(),
  accountName: text('account_name').notNull(),
  narration: text('narration'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const splitRules = pgTable(
  'split_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    destinationType: destinationTypeEnum('destination_type').notNull(),
    destinationId: uuid('destination_id').notNull(),
    method: allocationMethodEnum('method').notNull(),
    /** FIXED: minor units (kobo). PERCENTAGE: basis points (10% = 1000). */
    value: bigint('value', { mode: 'bigint' }).notNull(),
    priority: integer('priority').notNull(),
    status: ruleStatusEnum('status').notNull().default('DRAFT'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // At most one non-deleted rule per destination (FR-09, FR-12, FR-14)
    uniqueIndex('split_rules_one_per_dest_idx')
      .on(t.destinationType, t.destinationId)
      .where(sql`${t.status} <> 'DELETED'`),
    check('split_rules_priority_chk', sql`${t.priority} >= 1 AND ${t.priority} <= 10`),
    check('split_rules_value_chk', sql`${t.value} > 0`),
  ],
);

export const salaryCredits = pgTable('salary_credits', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  providerEventId: text('provider_event_id').notNull().unique(),
  providerTxRef: text('provider_tx_ref').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  feeMinor: bigint('fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  netMinor: bigint('net_minor', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull().default('NGN'),
  sender: jsonb('sender'),
  status: salaryCreditStatusEnum('status').notNull().default('CONFIRMED'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const splitExecutions = pgTable(
  'split_executions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Unique when automatic, ensuring a salary credit never splits twice. */
    salaryCreditId: uuid('salary_credit_id')
      .unique()
      .references(() => salaryCredits.id),
    /** Monthly pay-cycle key (`userId:YYYY-MM`) for automatic runs, separate from provider credit ref. */
    payCycleKey: text('pay_cycle_key'),
    idempotencyKey: text('idempotency_key').unique(),
    trigger: splitTriggerEnum('trigger').notNull(),
    salaryAmountMinor: bigint('salary_amount_minor', { mode: 'bigint' }).notNull(),
    totalAllocatedMinor: bigint('total_allocated_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    remainingMinor: bigint('remaining_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: executionStatusEnum('status').notNull().default('PENDING'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('split_exec_pay_cycle_auto_idx')
      .on(t.payCycleKey)
      .where(sql`${t.trigger} = 'AUTOMATIC' AND ${t.payCycleKey} IS NOT NULL`),
  ],
);

export const splitExecutionItems = pgTable(
  'split_execution_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => splitExecutions.id, { onDelete: 'cascade' }),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => splitRules.id),
    ruleNameSnapshot: text('rule_name_snapshot').notNull(),
    destinationType: destinationTypeEnum('destination_type').notNull(),
    destinationId: uuid('destination_id').notNull(),
    destinationLabelSnapshot: text('destination_label_snapshot').notNull(),
    priority: integer('priority').notNull(),
    requestedMinor: bigint('requested_minor', { mode: 'bigint' }).notNull(),
    actualMinor: bigint('actual_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    feeMinor: bigint('fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    availableAtEvalMinor: bigint('available_at_eval_minor', { mode: 'bigint' }).notNull(),
    status: itemStatusEnum('status').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('split_exec_items_exec_rule_idx').on(t.executionId, t.ruleId)],
);

export const transfers = pgTable('transfers', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  executionItemId: uuid('execution_item_id').references(() => splitExecutionItems.id),
  beneficiaryId: uuid('beneficiary_id')
    .notNull()
    .references(() => beneficiaries.id),
  reference: text('reference').notNull().unique(),
  providerTransferId: text('provider_transfer_id'),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  feeMinor: bigint('fee_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  currency: text('currency').notNull().default('NGN'),
  status: transferStatusEnum('status').notNull().default('QUEUED'),
  failureReason: text('failure_reason'),
  retryCount: integer('retry_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: ledgerAccountKindEnum('kind').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    subId: uuid('sub_id'),
    currency: text('currency').notNull().default('NGN'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ledger_acct_unique_idx').on(
      t.kind,
      sql`COALESCE(${t.userId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`COALESCE(${t.subId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.currency,
    ),
  ],
);

export const ledgerTransactions = pgTable('ledger_transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  reference: text('reference').notNull().unique(),
  kind: text('kind').notNull(),
  userId: uuid('user_id').references(() => users.id),
  description: text('description').notNull(),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => ledgerTransactions.id, { onDelete: 'restrict' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: 'restrict' }),
    direction: directionEnum('direction').notNull(),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [check('ledger_entries_positive_chk', sql`${t.amount} > 0`)],
);

export const webhookEvents = pgTable('webhook_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  provider: text('provider').notNull(),
  eventId: text('event_id').notNull().unique(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const emailOutbox = pgTable('email_outbox', {
  id: uuid('id').defaultRandom().primaryKey(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  toEmail: text('to_email').notNull(),
  template: text('template').notNull(),
  subject: text('subject').notNull(),
  payload: jsonb('payload').notNull(),
  status: outboxStatusEnum('status').notNull().default('PENDING'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  kind: text('kind').notNull(),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  metadata: jsonb('metadata'),
  ip: text('ip'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const adminPayinRuns = pgTable('admin_payin_runs', {
  id: uuid('id').defaultRandom().primaryKey(),
  adminUserId: uuid('admin_user_id')
    .notNull()
    .references(() => users.id),
  targetUserId: uuid('target_user_id')
    .notNull()
    .references(() => users.id),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  reference: text('reference').notNull().unique(),
  salaryCreditId: uuid('salary_credit_id').references(() => salaryCredits.id),
  executionId: uuid('execution_id').references(() => splitExecutions.id),
  status: text('status').notNull(),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
});

export const notificationPreferences = pgTable('notification_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  salaryReceived: integer('salary_received').notNull().default(1),
  disbursementReceipt: integer('disbursement_receipt').notNull().default(1),
  failedTransfer: integer('failed_transfer').notNull().default(1),
  monthlySummary: integer('monthly_summary').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const reconciliationRuns = pgTable('reconciliation_runs', {
  id: uuid('id').defaultRandom().primaryKey(),
  checkedWallets: integer('checked_wallets').notNull().default(0),
  checkedTransfers: integer('checked_transfers').notNull().default(0),
  mismatchCount: integer('mismatch_count').notNull().default(0),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const reconciliationFindings = pgTable('reconciliation_findings', {
  id: uuid('id').defaultRandom().primaryKey(),
  runId: uuid('run_id')
    .notNull()
    .references(() => reconciliationRuns.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  severity: text('severity').notNull(),
  ledgerMinor: bigint('ledger_minor', { mode: 'bigint' }),
  providerMinor: bigint('provider_minor', { mode: 'bigint' }),
  details: text('details').notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const durableJobs = pgTable('durable_jobs', {
  id: uuid('id').defaultRandom().primaryKey(),
  kind: jobKindEnum('kind').notNull(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  status: jobStatusEnum('status').notNull().default('PENDING'),
  payload: jsonb('payload').notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(8),
  runAfter: timestamp('run_after', { withTimezone: true }).defaultNow().notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lockedBy: text('locked_by'),
  lastError: text('last_error'),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const paystackSalarySimulations = pgTable('paystack_salary_simulations', {
  id: uuid('id').defaultRandom().primaryKey(),
  adminUserId: uuid('admin_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  targetUserId: uuid('target_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  currency: text('currency').notNull().default('NGN'),
  reference: text('reference').notNull().unique(),
  purpose: text('purpose').notNull().default('SANDBOX_SALARY_SIMULATION'),
  paystackAccessCode: text('paystack_access_code'),
  paystackAuthorizationUrl: text('paystack_authorization_url'),
  status: text('status').notNull().default('PENDING'), // PENDING | COMPLETED | FAILED
  salaryCreditId: uuid('salary_credit_id').references(() => salaryCredits.id),
  executionId: uuid('execution_id').references(() => splitExecutions.id),
  failureReason: text('failure_reason'),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
