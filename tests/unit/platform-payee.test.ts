import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  validatePayeeObject,
  getAuthoritativePayeeConfig,
  DISPLAY_TEXT_PATTERN,
} from '@/lib/config/payee';
import { updatePlatformPayeeSchema } from '@/lib/validations/admin-payee';

const dbState = {
  row: undefined as { value: unknown } | undefined,
  error: null as unknown,
};

vi.mock('@/lib/db/client', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => {
            if (dbState.error) throw dbState.error;
            return dbState.row ? [dbState.row] : [];
          },
        }),
      }),
    }),
  },
}));

const loggerMock = {
  logWarn: vi.fn(),
  logError: vi.fn(),
};

vi.mock('@/lib/actions/_shared/logger', () => ({
  logWarn: (...args: unknown[]) => loggerMock.logWarn(...args),
  logError: (...args: unknown[]) => loggerMock.logError(...args),
}));

describe('Platform Payee Configuration & Validation', () => {
  const validPayee = {
    upiId: 'merchant@okhdfc',
    upiName: 'Bill Matrix Solutions',
    bankName: 'HDFC Bank',
    accName: 'Bill Matrix Current A/C',
    accNo: '50200012345678',
    ifsc: 'HDFC0001234',
  };

  afterEach(() => {
    vi.clearAllMocks();
    dbState.row = undefined;
    dbState.error = null;
  });

  it('validates a correct payee candidate object', () => {
    const result = validatePayeeObject(validPayee);
    expect(result.status).toBe('configured');
    if (result.status === 'configured') {
      expect(result.config.upiId).toBe('merchant@okhdfc');
      expect(result.config.ifsc).toBe('HDFC0001234');
      expect(result.config.accNo).toBe('50200012345678');
    }
  });

  it('flags placeholder upiId or placeholder accNo as unavailable', () => {
    const invalidUpi = {
      ...validPayee,
      upiId: 'admin@okaxis', // Known placeholder
    };
    const resultUpi = validatePayeeObject(invalidUpi);
    expect(resultUpi.status).toBe('unavailable');
    if (resultUpi.status === 'unavailable') {
      expect(
        resultUpi.problems.some((p) => p.name === 'upiId' && p.reason === 'placeholder')
      ).toBe(true);
    }

    const invalidAcc = {
      ...validPayee,
      accNo: '12345678901', // Known placeholder
    };
    const resultAcc = validatePayeeObject(invalidAcc);
    expect(resultAcc.status).toBe('unavailable');
    if (resultAcc.status === 'unavailable') {
      expect(
        resultAcc.problems.some((p) => p.name === 'accNo' && p.reason === 'placeholder')
      ).toBe(true);
    }
  });

  it('DISPLAY_TEXT_PATTERN rejects invisible/bidi characters and accepts clean names', () => {
    expect(DISPLAY_TEXT_PATTERN.test('HDFC Bank Ltd.')).toBe(true);
    // U+202E (RIGHT-TO-LEFT OVERRIDE)
    expect(DISPLAY_TEXT_PATTERN.test('HDFC\u202E Bank')).toBe(false);
    // U+200B (ZERO WIDTH SPACE)
    expect(DISPLAY_TEXT_PATTERN.test('Bill\u200BMatrix')).toBe(false);
  });

  it('rejects malformed IFSC codes in the update schema', () => {
    const parsed = updatePlatformPayeeSchema.safeParse({
      ...validPayee,
      ifsc: 'INVALID_IFSC',
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts valid payee update payload and normalises IFSC to uppercase', () => {
    const parsed = updatePlatformPayeeSchema.safeParse({
      ...validPayee,
      ifsc: 'hdfc0001234',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.ifsc).toBe('HDFC0001234');
    }
  });

  describe('getAuthoritativePayeeConfig outcomes', () => {
    it('disables payments before initial setup and after removal', async () => {
      const missing = { status: 'unavailable', problems: [{ name: 'PLATFORM_SETTINGS', reason: 'missing' }] };
      expect(await getAuthoritativePayeeConfig()).toEqual(missing);
      dbState.row = { value: validPayee };
      expect(await getAuthoritativePayeeConfig()).toEqual({ status: 'configured', config: validPayee });
      dbState.row = { value: { ...validPayee, upiId: 'updated@okhdfc' } };
      expect(await getAuthoritativePayeeConfig()).toMatchObject({ config: { upiId: 'updated@okhdfc' } });
      dbState.row = undefined;
      expect(await getAuthoritativePayeeConfig()).toEqual(missing);
    });

    it.each([null, {}, { ...validPayee, accNo: 123 }, { ...validPayee, upiId: 'admin@okaxis' }])(
      'rejects malformed or incomplete saved details without logging values (%#)', async value => {
        dbState.row = { value };
        expect((await getAuthoritativePayeeConfig()).status).toBe('unavailable');
        expect(loggerMock.logWarn).toHaveBeenCalled();
        expect(JSON.stringify(loggerMock.logWarn.mock.calls)).not.toContain(validPayee.accNo);
      }
    );

    it.each([{ code: '42P01' }, new Error('Connection timeout')])('disables payments on read errors (%#)', async err => {
      dbState.error = err;
      expect(await getAuthoritativePayeeConfig()).toEqual({
        status: 'unavailable', problems: [{ name: 'PLATFORM_SETTINGS', reason: 'unreadable' }],
      });
      expect(loggerMock.logError).toHaveBeenCalled();
    });
  });
});
