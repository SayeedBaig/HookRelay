import crypto from 'crypto';

const INCOMING_PREFIX = 'whsrc_';
const OUTGOING_PREFIX = 'whdst_';

export const generateIncomingSecret = () =>
  `${INCOMING_PREFIX}${crypto.randomBytes(24).toString('hex')}`;

export const generateOutgoingSecret = () =>
  `${OUTGOING_PREFIX}${crypto.randomBytes(24).toString('hex')}`;

export const generateSourceSlug = () =>
  `src_${crypto.randomBytes(12).toString('hex')}`;
