export const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const parsePagination = (query = {}, { defaultLimit = 20, maxLimit = 100 } = {}) => {
  let page = 1;
  let limit = defaultLimit;

  if (query.page !== undefined) {
    if (typeof query.page !== 'string' || !/^\d+$/.test(query.page)) {
      return { error: 'page must be a positive integer' };
    }
    page = Number(query.page);
    if (!Number.isSafeInteger(page) || page < 1) {
      return { error: 'page must be a positive integer' };
    }
  }

  if (query.limit !== undefined) {
    if (typeof query.limit !== 'string' || !/^\d+$/.test(query.limit)) {
      return { error: `limit must be an integer between 1 and ${maxLimit}` };
    }
    limit = Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit) {
      return { error: `limit must be an integer between 1 and ${maxLimit}` };
    }
  }

  return { page, limit, skip: (page - 1) * limit };
};

export const parseDateParam = (value, paramName) => {
  if (typeof value !== 'string' || !value.trim()) {
    return { error: `${paramName} must be a valid ISO date string` };
  }
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) {
    return { error: `${paramName} must be a valid ISO date string` };
  }
  return { date };
};
