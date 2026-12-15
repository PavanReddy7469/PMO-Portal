import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { assertNotBackdated, getTodayIstDateString } from '../src/common/date.util';

describe('BR-05: No backdating in Asia/Kolkata', () => {
  // 2026-12-15 00:30:00 IST = 2026-12-14 19:00:00 UTC
  const istDec15EarlyMorning = new Date('2026-12-14T19:00:00.000Z');

  it('computes today in IST correctly even when UTC is still previous day', () => {
    expect(getTodayIstDateString(istDec15EarlyMorning)).toBe('2026-12-15');
  });

  it('refuses a date before today IST', () => {
    expect(() =>
      assertNotBackdated('2026-12-14', null, 'dueDate', istDec15EarlyMorning),
    ).toThrow(BadRequestException);
  });

  it('allows today IST and future dates', () => {
    const today = assertNotBackdated(
      '2026-12-15',
      null,
      'dueDate',
      istDec15EarlyMorning,
    );
    expect(today?.toISOString().slice(0, 10)).toBe('2026-12-15');

    const future = assertNotBackdated(
      '2026-12-20',
      null,
      'dueDate',
      istDec15EarlyMorning,
    );
    expect(future?.toISOString().slice(0, 10)).toBe('2026-12-20');
  });

  it('allows clearing a date (null)', () => {
    expect(
      assertNotBackdated(null, new Date('2026-12-01T00:00:00.000Z'), 'dueDate', istDec15EarlyMorning),
    ).toBeNull();
  });

  it('allows keeping an unchanged past date so old tasks remain editable', () => {
    const existingPast = new Date('2026-12-01T00:00:00.000Z');
    const result = assertNotBackdated(
      '2026-12-01',
      existingPast,
      'dueDate',
      istDec15EarlyMorning,
    );
    expect(result?.toISOString().slice(0, 10)).toBe('2026-12-01');
  });
});
