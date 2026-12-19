import axios from 'axios';

export const TOKEN_STORAGE_KEY = 'hookrelay_token';

const rawBaseUrl = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export const API_BASE_URL = rawBaseUrl;

/**
 * Compute the display origin for full incoming webhook URLs (e.g., http://localhost:5000).
 */
export const getIngestBaseOrigin = () => {
  if (/^https?:\/\//i.test(API_BASE_URL)) {
    try {
      return new URL(API_BASE_URL).origin;
    } catch {
      return window.location.origin;
    }
  }
  return window.location.origin;
};

export const buildIngestUrl = (ingestPath) => {
  if (!ingestPath) return '';
  return `${getIngestBaseOrigin()}${ingestPath}`;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const requestUrl = error.config?.url || '';
    const isAuthCredentialEndpoint =
      requestUrl.includes('/auth/login') || requestUrl.includes('/auth/register');

    if (status === 401 && !isAuthCredentialEndpoint) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent('hookrelay:auth-expired'));
    }

    return Promise.reject(error);
  }
);

export const getErrorMessage = (error, fallback = 'Something went wrong. Please try again.') => {
  if (error?.response?.data?.error) {
    return error.response.data.error;
  }
  if (error?.code === 'ECONNABORTED') {
    return 'Request timed out. Please verify the backend server is running.';
  }
  if (error?.message === 'Network Error') {
    return 'Unable to reach the backend API. Check your server and VITE_API_BASE_URL.';
  }
  return error?.message || fallback;
};

export default api;
