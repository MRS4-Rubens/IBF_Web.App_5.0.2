/**
 * Payee (platform collection account) configuration for manual subscription payments.
 *
 * FAILS CLOSED: if any value is missing, malformed, or a known placeholder, the result is
 * `unavailable` and callers must not present payment instructions to customers.
 * Raw values are never included in problems, so results are safe to log.
 */

export type PayeeField = 'upiId' | 'upiName' | 'bankName' | 'accName' | 'accNo' | 'ifsc';
export type PayeeConfig = Readonly<Record<PayeeField, string>>;

export type PayeeProblemReason = 'missing' | 'invalid_format' | 'placeholder' | 'unreadable';

export interface PayeeProblem {
  readonly name: PayeeField | 'PLATFORM_SETTINGS';
  readonly reason: PayeeProblemReason;
}

export type PayeeConfigResult =
  | { readonly status: 'configured'; readonly config: PayeeConfig }
  | { readonly status: 'unavailable'; readonly problems: readonly PayeeProblem[] };

type FieldReadResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly problem: PayeeProblem };

interface FieldRule {
  readonly normalize: (value: string) => string;
  readonly isValid: (value: string) => boolean;
  /** Known dev/template values; compared case-insensitively against the normalised value. */
  readonly placeholders: readonly string[];
}

export const UPI_ID_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const ACCOUNT_NUMBER_PATTERN = /^\d{9,18}$/;
export const DISPLAY_TEXT_PATTERN = /^[^\p{Cc}\p{Cf}]{2,100}$/u;

const keepAsIs = (value: string): string => value;
const isDisplayText = (value: string): boolean => DISPLAY_TEXT_PATTERN.test(value);

// Only money-routing identifiers are deny-listed. Display names/bank names can legitimately
// be any text, so they are format-checked only.
const FIELD_RULES: Readonly<Record<PayeeField, FieldRule>> = {
  upiId: {
    normalize: keepAsIs,
    isValid: (value) => UPI_ID_PATTERN.test(value),
    placeholders: ['admin@okaxis', 'merchant@upi'],
  },
  upiName: { normalize: keepAsIs, isValid: isDisplayText, placeholders: [] },
  bankName: { normalize: keepAsIs, isValid: isDisplayText, placeholders: [] },
  accName: { normalize: keepAsIs, isValid: isDisplayText, placeholders: [] },
  accNo: {
    normalize: (value) => value.replace(/\s+/g, ''),
    isValid: (value) => ACCOUNT_NUMBER_PATTERN.test(value),
    placeholders: ['12345678901', '00000000000'],
  },
  ifsc: {
    normalize: (value) => value.toUpperCase(),
    isValid: (value) => IFSC_PATTERN.test(value),
    placeholders: ['SBIN0001234', 'SBIN0000000'],
  },
};

function readField(rawFields: Record<string, unknown>, field: PayeeField): FieldReadResult {
  const name = field;
  const rule = FIELD_RULES[field];
  const input = rawFields[field];
  const raw = typeof input === 'string' ? input.trim() : '';

  if (raw === '') {
    return { ok: false, problem: { name, reason: 'missing' } };
  }
  const value = rule.normalize(raw);
  if (!rule.isValid(value)) {
    return { ok: false, problem: { name, reason: 'invalid_format' } };
  }
  const lowered = value.toLowerCase();
  if (rule.placeholders.some((placeholder) => placeholder.toLowerCase() === lowered)) {
    return { ok: false, problem: { name, reason: 'placeholder' } };
  }
  return { ok: true, value };
}

export function validatePayeeObject(raw: Record<string, unknown>): PayeeConfigResult {
  const upiId = readField(raw, 'upiId');
  const upiName = readField(raw, 'upiName');
  const bankName = readField(raw, 'bankName');
  const accName = readField(raw, 'accName');
  const accNo = readField(raw, 'accNo');
  const ifsc = readField(raw, 'ifsc');

  if (
    !upiId.ok ||
    !upiName.ok ||
    !bankName.ok ||
    !accName.ok ||
    !accNo.ok ||
    !ifsc.ok
  ) {
    const problems: PayeeProblem[] = [];
    for (const result of [upiId, upiName, bankName, accName, accNo, ifsc]) {
      if (!result.ok) {
        problems.push(result.problem);
      }
    }
    return { status: 'unavailable', problems };
  }

  return {
    status: 'configured',
    config: {
      upiId: upiId.value,
      upiName: upiName.value,
      bankName: bankName.value,
      accName: accName.value,
      accNo: accNo.value,
      ifsc: ifsc.value,
    },
  };
}

/** Field names and reasons only (never values). Safe for logs and the admin UI. */
export function describePayeeProblems(problems: readonly PayeeProblem[]): string {
  return problems.map((problem) => `${problem.name} (${problem.reason})`).join(', ');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export async function getAuthoritativePayeeConfig(): Promise<PayeeConfigResult> {
  try {
    const { db } = await import('@/lib/db/client');
    const { platformSettings } = await import('@/lib/db/schema');
    const { eq } = await import('drizzle-orm');

    const [row] = await db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, 'payee_config'))
      .limit(1);

    if (!row) {
      return { status: 'unavailable', problems: [{ name: 'PLATFORM_SETTINGS', reason: 'missing' }] };
    }

    const result: PayeeConfigResult = isRecord(row.value)
      ? validatePayeeObject(row.value)
      : { status: 'unavailable', problems: [{ name: 'PLATFORM_SETTINGS', reason: 'invalid_format' }] };
    if (result.status === 'unavailable') {
      const { logWarn } = await import('@/lib/actions/_shared/logger');
      logWarn('payee:db-config', describePayeeProblems(result.problems));
    }
    return result;
  } catch {
    // Do not log database exceptions that may contain payment details.
    const { logError } = await import('@/lib/actions/_shared/logger');
    logError('payee:db-config', new Error('Cannot read platform payment settings'));
    return { status: 'unavailable', problems: [{ name: 'PLATFORM_SETTINGS', reason: 'unreadable' }] };
  }
}
