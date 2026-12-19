import crypto from 'crypto';

const SIGNATURE_PREFIX = 'sha256=';
const SIGNATURE_REGEX = /^sha256=([0-9a-fA-F]{64})$/;

/**
 * Compute HMAC-SHA256 signature header value for an exact raw payload.
 * Format: "sha256=<64-char-lowercase-hex>"
 */
export const signPayload = (rawBody, secret) => {
  if (typeof secret !== 'string' || !secret) {
    throw new Error('Signing secret must be a non-empty string');
  }

  const buffer = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(String(rawBody), 'utf8');

  const digest = crypto.createHmac('sha256', secret).update(buffer).digest('hex');
  return `${SIGNATURE_PREFIX}${digest}`;
};

/**
 * Verify an HMAC-SHA256 signature header against the exact raw request body
 * using constant-time comparison.
 */
export const verifySignature = (rawBody, signatureHeader, secret) => {
  if (
    typeof signatureHeader !== 'string' ||
    typeof secret !== 'string' ||
    !secret
  ) {
    return false;
  }

  const match = SIGNATURE_REGEX.exec(signatureHeader.trim());
  if (!match) {
    return false;
  }

  const buffer = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(String(rawBody), 'utf8');

  const expectedDigest = crypto.createHmac('sha256', secret).update(buffer).digest();
  const providedDigest = Buffer.from(match[1], 'hex');

  if (expectedDigest.length !== providedDigest.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedDigest, providedDigest);
};
