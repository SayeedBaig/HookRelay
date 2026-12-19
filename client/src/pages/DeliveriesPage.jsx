import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, RefreshCw, RotateCcw, CheckCircle2 } from 'lucide-react';
import { deliveriesApi } from '../api/endpoints';
import { getErrorMessage } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import Pagination from '../components/Pagination';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';
import { formatDateTime, formatRelativeTime, shortenId } from '../utils/format';

const DELIVERY_STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'succeeded', label: 'Succeeded' },
  { value: 'failed', label: 'Failed' },
  { value: 'pending', label: 'Pending Retry' },
  { value: 'processing', label: 'Processing' },
];

export default function DeliveriesPage() {
  const [deliveries, setDeliveries] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [replayingId, setReplayingId] = useState(null);

  const loadDeliveries = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { page, limit: 15 };
      if (status) params.status = status;

      const data = await deliveriesApi.list(params);
      setDeliveries(data.deliveries || []);
      setPagination(data.pagination || null);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load deliveries.'));
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => {
    loadDeliveries();
  }, [loadDeliveries]);

  const handleReplay = async (deliveryId) => {
    setReplayingId(deliveryId);
    setActionError('');
    setActionSuccess('');
    try {
      await deliveriesApi.replay(deliveryId);
      setActionSuccess(`Replay executed for delivery ${shortenId(deliveryId, 10)}.`);
      await loadDeliveries();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to replay delivery.'));
    } finally {
      setReplayingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Deliveries</h1>
          <p className="mt-1 text-sm text-slate-500">
            Track outgoing webhook attempts, HTTP responses, and replay failed deliveries.
          </p>
        </div>
        <button type="button" onClick={loadDeliveries} className="btn-secondary">
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {/* Filter bar */}
      <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <label
            htmlFor="delivery-status-filter"
            className="text-xs font-medium uppercase tracking-wide text-slate-500"
          >
            Status
          </label>
          <select
            id="delivery-status-filter"
            className="input-field w-52"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            {DELIVERY_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        {pagination && (
          <p className="text-xs text-slate-500">
            {pagination.total} total deliver{pagination.total === 1 ? 'y' : 'ies'}
          </p>
        )}
      </div>

      <ErrorBanner message={error} onRetry={loadDeliveries} />
      <ErrorBanner message={actionError} />

      {actionSuccess && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading deliveries..." />
      ) : deliveries.length === 0 ? (
        <EmptyState
          icon={History}
          title="No deliveries found"
          description={
            status
              ? 'No deliveries match the selected status filter.'
              : 'Deliveries will appear here once incoming events are dispatched to active destinations.'
          }
          action={
            status ? (
              <button
                type="button"
                onClick={() => {
                  setStatus('');
                  setPage(1);
                }}
                className="btn-secondary"
              >
                Show all deliveries
              </button>
            ) : null
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="table-header">
                <tr>
                  <th className="px-5 py-3">Destination</th>
                  <th className="px-5 py-3">Event</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">HTTP</th>
                  <th className="px-5 py-3">Attempts</th>
                  <th className="px-5 py-3">Response / Error</th>
                  <th className="px-5 py-3">Last Attempt</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {deliveries.map((delivery) => (
                  <tr key={delivery.id} className="transition-colors hover:bg-slate-50/80">
                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-900">
                        {delivery.destination?.name || 'Destination'}
                      </p>
                      <p className="max-w-[220px] truncate font-mono text-xs text-slate-500">
                        {delivery.destinationUrl}
                      </p>
                    </td>
                    <td className="px-5 py-4">
                      {delivery.eventId ? (
                        <Link
                          to={`/events/${delivery.eventId}`}
                          className="font-medium text-indigo-600 hover:text-indigo-800"
                        >
                          {delivery.event?.eventType || shortenId(delivery.eventId, 10)}
                        </Link>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <StatusBadge status={delivery.status} />
                    </td>
                    <td className="px-5 py-4 font-mono text-xs text-slate-700">
                      {delivery.lastHttpStatus ?? '—'}
                    </td>
                    <td className="px-5 py-4 text-xs text-slate-600">
                      {delivery.attemptCount}/{delivery.maxAttempts}
                      {delivery.replayCount > 0 && (
                        <span className="ml-1 text-slate-400">
                          (+{delivery.replayCount} replay)
                        </span>
                      )}
                    </td>
                    <td className="max-w-xs px-5 py-4 text-xs">
                      {delivery.lastError ? (
                        <span className="line-clamp-2 text-rose-700">
                          {delivery.lastError}
                        </span>
                      ) : delivery.lastResponseSnippet ? (
                        <code className="line-clamp-2 text-slate-600">
                          {delivery.lastResponseSnippet}
                        </code>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td
                      className="px-5 py-4 text-xs text-slate-500"
                      title={formatDateTime(delivery.lastAttemptAt || delivery.createdAt)}
                    >
                      {formatRelativeTime(delivery.lastAttemptAt || delivery.createdAt)}
                    </td>
                    <td className="px-5 py-4 text-right">
                      {delivery.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => handleReplay(delivery.id)}
                          disabled={replayingId === delivery.id}
                          className="btn-secondary px-2.5 py-1.5 text-xs"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {replayingId === delivery.id ? 'Replaying...' : 'Replay'}
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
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
