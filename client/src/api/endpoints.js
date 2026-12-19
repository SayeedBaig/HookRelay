import api from './client';

export const authApi = {
  register: (payload) => api.post('/auth/register', payload).then((r) => r.data),
  login: (payload) => api.post('/auth/login', payload).then((r) => r.data),
  me: () => api.get('/auth/me').then((r) => r.data),
};

export const statsApi = {
  get: () => api.get('/stats').then((r) => r.data),
};

export const sourcesApi = {
  list: () => api.get('/sources').then((r) => r.data),
  get: (id) => api.get(`/sources/${id}`).then((r) => r.data),
  create: (payload) => api.post('/sources', payload).then((r) => r.data),
  update: (id, payload) => api.patch(`/sources/${id}`, payload).then((r) => r.data),
  rotateSecret: (id) => api.post(`/sources/${id}/rotate-secret`).then((r) => r.data),
  remove: (id) => api.delete(`/sources/${id}`).then((r) => r.data),
};

export const destinationsApi = {
  list: (params) => api.get('/destinations', { params }).then((r) => r.data),
  get: (id) => api.get(`/destinations/${id}`).then((r) => r.data),
  create: (payload) => api.post('/destinations', payload).then((r) => r.data),
  update: (id, payload) => api.patch(`/destinations/${id}`, payload).then((r) => r.data),
  rotateSecret: (id) => api.post(`/destinations/${id}/rotate-secret`).then((r) => r.data),
  remove: (id) => api.delete(`/destinations/${id}`).then((r) => r.data),
};

export const eventsApi = {
  list: (params) => api.get('/events', { params }).then((r) => r.data),
  get: (id) => api.get(`/events/${id}`).then((r) => r.data),
  replay: (id) => api.post(`/events/${id}/replay`).then((r) => r.data),
};

export const deliveriesApi = {
  list: (params) => api.get('/deliveries', { params }).then((r) => r.data),
  replay: (id) => api.post(`/deliveries/${id}/replay`).then((r) => r.data),
};
