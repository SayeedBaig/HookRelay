const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-hookrelay-signature',
  'x-hub-signature',
  'x-hub-signature-256',
  'stripe-signature',
]);

const SENSITIVE_HEADER_PATTERN = /(secret|token|signature|password|authorization|cookie|api-?key)/i;
const SAFE_HEADER_KEY_PATTERN = /^[a-z0-9-]+$/;
const MAX_HEADER_COUNT = 30;
const MAX_HEADER_VALUE_LENGTH = 500;

export const sanitizeHeaders = (headers = {}) => {
  const sanitized = {};
  let count = 0;

  for (const [rawKey, rawValue] of Object.entries(headers)) {
    if (count >= MAX_HEADER_COUNT) break;
    if (typeof rawKey !== 'string') continue;

    const key = rawKey.toLowerCase().trim();
    if (!SAFE_HEADER_KEY_PATTERN.test(key)) continue;
    if (SENSITIVE_HEADER_NAMES.has(key)) continue;
    if (SENSITIVE_HEADER_PATTERN.test(key)) continue;
    if (rawValue === undefined || rawValue === null) continue;

    const valueString = Array.isArray(rawValue)
      ? rawValue.map(String).join(', ')
      : String(rawValue);

    sanitized[key] = valueString.slice(0, MAX_HEADER_VALUE_LENGTH);
    count += 1;
  }

  return sanitized;
};
