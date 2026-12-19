export const formatDateTime = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
};

export const formatRelativeTime = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const diffSeconds = Math.round((date.getTime() - Date.now()) / 1000);
  const absSeconds = Math.abs(diffSeconds);

  if (absSeconds < 60) {
    return diffSeconds >= 0 ? `in ${absSeconds}s` : `${absSeconds}s ago`;
  }
  const mins = Math.round(absSeconds / 60);
  if (mins < 60) {
    return diffSeconds >= 0 ? `in ${mins}m` : `${mins}m ago`;
  }
  const hours = Math.round(mins / 60);
  if (hours < 24) {
    return diffSeconds >= 0 ? `in ${hours}h` : `${hours}h ago`;
  }
  return formatDateTime(value);
};

export const shortenId = (id, length = 8) => {
  if (!id) return '—';
  const str = String(id);
  return str.length > length ? `${str.slice(0, length)}…` : str;
};

export const formatJson = (value) => {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value ?? '');
  }
};

export const isValidHttpUrl = (raw) => {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};
