import { BadRequestException } from '@nestjs/common';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns YYYY-MM-DD for "today" in Asia/Kolkata (IST).
 */
export function getTodayIstDateString(now: Date = new Date()): string {
  const istTime = new Date(now.getTime() + IST_OFFSET_MS);
  return istTime.toISOString().slice(0, 10);
}

/**
 * Parses a date input (YYYY-MM-DD or Date) to a UTC midnight Date representing that calendar day.
 */
export function parseCalendarDate(input: string | Date): Date {
  const str =
    input instanceof Date ? input.toISOString().slice(0, 10) : input.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw new BadRequestException(`Invalid date format: ${input}`);
  }
  return new Date(`${str}T00:00:00.000Z`);
}

/**
 * BR-05: Moving a start, due or end date to before today (midnight IST) is refused,
 * for every role including Administrator.
 * Clearing a date (null) is allowed.
 * An unchanged date is never refused, so old tasks stay editable.
 */
export function assertNotBackdated(
  newDateInput: string | Date | null | undefined,
  existingDate: Date | null | undefined,
  fieldName: string,
  now: Date = new Date(),
): Date | null | undefined {
  if (newDateInput === undefined) {
    return undefined;
  }
  if (newDateInput === null || newDateInput === '') {
    return null;
  }

  const parsedNew = parseCalendarDate(newDateInput);
  const newStr = parsedNew.toISOString().slice(0, 10);
  const existingStr = existingDate
    ? existingDate.toISOString().slice(0, 10)
    : null;

  // Unchanged date is never refused
  if (existingStr && newStr === existingStr) {
    return parsedNew;
  }

  const todayIst = getTodayIstDateString(now);
  if (newStr < todayIst) {
    throw new BadRequestException(
      `Cannot set ${fieldName} (${newStr}) before today (${todayIst} IST). Backdating is not allowed (BR-05).`,
    );
  }

  return parsedNew;
}
