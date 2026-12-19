import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, RefreshCw, Search, ArrowRight } from 'lucide-react';
import { eventsApi, sourcesApi } from '../api/endpoints';
import { getErrorMessage } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import Pagination from '../components/Pagination';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';
import { formatDateTime, formatRelativeTime, shortenId } from '../utils/format';

const EVENT_STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'failed', label: 'Failed' },
  { value: 'partial_failure', label: 'Partial Failure' },
  { value: 'processing', label: 'Processing' },
  { value: 'received', label: 'Received' },
  { value: 'no_destinations', label: 'No Destinations' },
];

export default function EventsPage() {
  const [events, setEvents] = useState([]);
  const [sources, setSources] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sourceId, setSourceId] = useState('');

  useEffect(() => {
    sourcesApi
      .list()
      .then((res) => setSources(res.sources || []))
      .catch(() => {});
  }, []);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { page, limit: 15 };
      if (search.trim()) params.search = search.trim();
      if (status) params.status = status;
      if (sourceId) params.sourceId = sourceId;

      const data = await eventsApi.list(params);
      setEvents(data.events || []);
      setPagination(data.pagination || null);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load events.'));
    } finally {
      setLoading(false);
    }
  }, [page, search, status, sourceId]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput);
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatus('');
    setSourceId('');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Events</h1>
          <p className="mt-1 text-sm text-slate-500">
            Inspect incoming webhook payloads, delivery status, and trigger replays.
          </p>
        </div>
        <button type="button" onClick={loadEvents} className="btn-secondary">
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <form
        onSubmit={handleSearchSubmit}
        className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            className="input-field pl-9"
            placeholder="Search event type or ID..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>

        <select
          className="input-field"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          {EVENT_STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          className="input-field"
          value={sourceId}
          onChange={(e) => {
            setSourceId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All Sources</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <button type="submit" className="btn-primary flex-1">
            Apply
          </button>
          {(search || status || sourceId) && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn-secondary"
            >
              Clear
            </button>
          )}
        </div>
      </form>

      <ErrorBanner message={error} onRetry={loadEvents} />

      {loading ? (
        <LoadingState label="Loading events..." />
      ) : events.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No events found"
          description={
            search || status || sourceId
              ? 'No webhook events match your current filters.'
              : 'Send a webhook to one of your source endpoints to see events appear here.'
          }
          action={
            search || status || sourceId ? (
              <button type="button" onClick={handleResetFilters} className="btn-secondary">
                Clear filters
              </button>
            ) : (
              <Link to="/sources" className="btn-primary">
                View Sources
              </Link>
            )
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="table-header">
                <tr>
                  <th className="px-5 py-3">Event Type</th>
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Destinations</th>
                  <th className="px-5 py-3">Received</th>
                  <th className="px-5 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {events.map((event) => (
                  <tr key={event.id} className="transition-colors hover:bg-slate-50/80">
                    <td className="px-5 py-4">
                      <Link
                        to={`/events/${event.id}`}
                        className="font-medium text-indigo-600 hover:text-indigo-800"
                      >
                        {event.eventType || 'webhook.event'}
                      </Link>
                      <p className="font-mono text-xs text-slate-400">
                        {shortenId(event.id, 14)}
                      </p>
                    </td>
                    <td className="px-5 py-4 text-slate-700">
                      {event.source?.name || 'Unknown source'}
                    </td>
                    <td className="px-5 py-4">
                      <StatusBadge status={event.status} />
                    </td>
                    <td className="px-5 py-4 text-slate-600">
                      {event.destinationCount}
                    </td>
                    <td
                      className="px-5 py-4 text-xs text-slate-500"
                      title={formatDateTime(event.receivedAt)}
                    >
                      {formatRelativeTime(event.receivedAt)}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Link
                        to={`/events/${event.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                      >
                        Inspect
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination pagination={pagination} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
