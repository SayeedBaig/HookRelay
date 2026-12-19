const OBJECT_ID_HEX_REGEX = /^[0-9a-fA-F]{24}$/;
const MAX_URL_LENGTH = 2048;

export const isValidObjectId = (id) =>
  typeof id === 'string' && OBJECT_ID_HEX_REGEX.test(id);

export const validateDestinationUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'url is required' };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Destination URL must use http or https protocol' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Destination URL must not contain embedded credentials' };
  }

  if (!parsed.hostname) {
    return { valid: false, error: 'Destination URL must include a valid hostname' };
  }

  const normalized = parsed.toString();
  if (normalized.length > MAX_URL_LENGTH) {
    return { valid: false, error: `Destination URL must not exceed ${MAX_URL_LENGTH} characters` };
  }

  return { valid: true, url: normalized };
};
