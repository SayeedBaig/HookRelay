import { parseAndValidateDestinationUrl } from './ssrf.js';

const OBJECT_ID_HEX_REGEX = /^[0-9a-fA-F]{24}$/;

export const isValidObjectId = (id) =>
  typeof id === 'string' && OBJECT_ID_HEX_REGEX.test(id);

export const validateDestinationUrl = (rawUrl) => {
  const result = parseAndValidateDestinationUrl(rawUrl);
  if (!result.valid) {
    return { valid: false, error: result.error };
  }
  return { valid: true, url: result.url };
};
