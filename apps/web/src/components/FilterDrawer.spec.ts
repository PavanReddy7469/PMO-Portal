import { describe, it, expect } from 'vitest';
import {
  countActiveFilters,
  EMPTY_TASK_FILTERS,
  filtersToQueryString,
} from './FilterDrawer';

describe('FilterDrawer helpers', () => {
  it('counts active filter sections and serializes query string', () => {
    expect(countActiveFilters(EMPTY_TASK_FILTERS)).toBe(0);
    expect(filtersToQueryString(EMPTY_TASK_FILTERS)).toBe('');

    const filters = {
      ...EMPTY_TASK_FILTERS,
      statuses: ['OPEN', 'IN_REVIEW'],
      taskListIds: ['3', 'none'],
      priorities: [1, 2],
      dueFrom: '2026-12-15',
    };
    expect(countActiveFilters(filters)).toBe(4);
    expect(filtersToQueryString(filters)).toBe(
      'statuses=OPEN%2CIN_REVIEW&taskListIds=3%2Cnone&priorities=1%2C2&dueFrom=2026-12-15',
    );
  });
});
