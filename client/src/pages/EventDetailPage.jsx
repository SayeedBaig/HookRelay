import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { deliveriesApi, eventsApi } from '../api/endpoints';
import { getErrorMessage } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import CopyButton from '../components/CopyButton';
import { ErrorBanner, LoadingState } from '../components/States';
import { formatDateTime, formatJson } from '../utils/format';

export default function EventDetailPage() {
  const { id } = useParams();

  const [event, setEvent] = useState(null);
  const [deliveries, setDeliveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [replayingAll, setReplayingAll] = useState(false);
  const [replayingDeliveryId, setReplayingDeliveryId] = useState(null);
  const [activeTab, setActiveTab] = useState('payload');

  const loadEvent = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await eventsApi.get(id);
      setEvent(data.event);
      setDeliveries(data.deliveries || []);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load event details.'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadEvent();
  }, [loadEvent]);

  const handleReplayAllFailed = async () => {
    setReplayingAll(true);
    setActionError('');
    setActionSuccess('');
    try {
      const result = await eventsApi.replay(id);
      setActionSuccess(
        `Replayed ${result.replayedCount ?? 0} failed delivery(ies).`
      );
      await loadEvent();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to replay failed deliveries.'));
    } finally {
      setReplayingAll(false);
    }
  };

  const handleReplaySingle = async (deliveryId) => {
    setReplayingDeliveryId(deliveryId);
    setActionError('');
    setActionSuccess('');
    try {
      await deliveriesApi.replay(deliveryId);
      setActionSuccess('Delivery replay triggered.');
      await loadEvent();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to replay delivery.'));
    } finally {
      setReplayingDeliveryId(null);
    }
  };

  if (loading) {
    return <LoadingState label="Loading event details..." />;
  }

  if (error && !event) {
    return (
      <div className="space-y-4">
        <Link
          to="/events"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Events
        </Link>
        <ErrorBanner message={error} onRetry={loadEvent} />
      </div>
    );
  }

  if (!event) return null;

  const hasFailedDeliveries = deliveries.some((d) => d.status === 'failed');
  const payloadString = formatJson(event.payload);
  const headersString = formatJson(event.headers);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            to="/events"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Events
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {event.eventType || 'webhook.event'}
            </h1>
            <StatusBadge status={event.status} />
          </div>
          <p className="mt-1 font-mono text-xs text-slate-500">ID: {event.id}</p>
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={loadEvent} className="btn-secondary">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          {hasFailedDeliveries && (
            <button
              type="button"
              onClick={handleReplayAllFailed}
              disabled={replayingAll}
              className="btn-primary"
            >
              <RotateCcw className="h-4 w-4" />
              {replayingAll ? 'Replaying...' : 'Replay Failed Deliveries'}
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={actionError} />

      {actionSuccess && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Metadata */}
      <div className="card grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Source
          </p>
          <p className="mt-1 text-sm font-medium text-slate-900">
            {event.source?.name || 'Unknown source'}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Destinations
          </p>
          <p className="mt-1 text-sm font-medium text-slate-900">
            {event.destinationCount}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Received At
          </p>
          <p className="mt-1 text-sm text-slate-700">
            {formatDateTime(event.receivedAt)}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Last Updated
          </p>
          <p className="mt-1 text-sm text-slate-700">
            {formatDateTime(event.updatedAt)}
          </p>
        </div>
      </div>

      {/* Payload and Headers */}
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('payload')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                activeTab === 'payload'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              JSON Payload
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('headers')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                activeTab === 'headers'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Request Headers
            </button>
          </div>
          <CopyButton
            value={activeTab === 'payload' ? payloadString : headersString}
            label={activeTab === 'payload' ? 'Copy JSON' : 'Copy Headers'}
          />
        </div>
        <pre className="max-h-96 overflow-auto bg-[#0b1222] p-5 font-mono text-xs leading-relaxed text-emerald-300">
          {activeTab === 'payload' ? payloadString : headersString}
        </pre>
      </div>

      {/* Deliveries & Attempt History */}
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Deliveries ({deliveries.length})
        </h2>

        {deliveries.length === 0 ? (
          <div className="card p-6 text-sm text-slate-500">
            No deliveries were created for this event (e.g., no active destinations were
            attached to the source when it was received).
          </div>
        ) : (
          deliveries.map((delivery) => (
            <div key={delivery.id} className="card overflow-hidden">
              <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-semibold text-slate-900">
                      {delivery.destination?.name || 'Destination'}
                    </span>
                    <StatusBadge status={delivery.status} />
                    {delivery.lastHttpStatus && (
                      <span className="rounded bg-slate-200/70 px-2 py-0.5 font-mono text-xs text-slate-700">
                        HTTP {delivery.lastHttpStatus}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate font-mono text-xs text-slate-500">
                    {delivery.destinationUrl}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right text-xs text-slate-500">
                    <p>
                      Attempts: {delivery.attemptCount}/{delivery.maxAttempts}
                    </p>
                    {delivery.replayCount > 0 && (
                      <p>Replays: {delivery.replayCount}</p>
                    )}
                  </div>
                  {delivery.status === 'failed' && (
                    <button
                      type="button"
                      onClick={() => handleReplaySingle(delivery.id)}
                      disabled={replayingDeliveryId === delivery.id}
                      className="btn-secondary text-xs"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {replayingDeliveryId === delivery.id ? 'Replaying...' : 'Replay'}
                    </button>
                  )}
                </div>
              </div>

              {(delivery.lastError || delivery.lastResponseSnippet) && (
                <div className="grid grid-cols-1 gap-3 border-b border-slate-200 px-5 py-3 text-xs sm:grid-cols-2">
                  {delivery.lastError && (
                    <div>
                      <span className="font-medium text-rose-700">Last Error: </span>
                      <span className="text-slate-700">{delivery.lastError}</span>
                    </div>
                  )}
                  {delivery.lastResponseSnippet && (
                    <div>
                      <span className="font-medium text-slate-700">Response Snippet: </span>
                      <code className="break-all text-slate-600">
                        {delivery.lastResponseSnippet}
                      </code>
                    </div>
                  )}
                </div>
              )}

              {/* Attempt history */}
              <div className="px-5 py-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
                  <Clock className="h-3.5 w-3.5" />
                  Attempt History ({delivery.attempts?.length || 0})
                </p>

                {!delivery.attempts || delivery.attempts.length === 0 ? (
                  <p className="py-2 text-xs text-slate-500">
                    No delivery attempts recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                      <thead className="text-slate-500">
                        <tr>
                          <th className="py-2 pr-4 font-medium">#</th>
                          <th className="py-2 pr-4 font-medium">Type</th>
                          <th className="py-2 pr-4 font-medium">Status</th>
                          <th className="py-2 pr-4 font-medium">HTTP</th>
                          <th className="py-2 pr-4 font-medium">Duration</th>
                          <th className="py-2 pr-4 font-medium">Attempted At</th>
                          <th className="py-2 font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {delivery.attempts.map((attempt, idx) => (
                          <tr key={`${attempt.attemptNumber}-${idx}`}>
                            <td className="py-2 pr-4 font-mono text-slate-700">
                              {attempt.attemptNumber}
                            </td>
                            <td className="py-2 pr-4 capitalize text-slate-600">
                              {(attempt.kind || 'initial').replace(/_/g, ' ')}
                            </td>
                            <td className="py-2 pr-4">
                              <StatusBadge status={attempt.status} />
                            </td>
                            <td className="py-2 pr-4 font-mono text-slate-700">
                              {attempt.httpStatus ?? '—'}
                            </td>
                            <td className="py-2 pr-4 text-slate-600">
                              {attempt.durationMs != null ? `${attempt.durationMs} ms` : '—'}
                            </td>
                            <td className="py-2 pr-4 text-slate-500">
                              {formatDateTime(attempt.attemptedAt)}
                            </td>
                            <td className="max-w-xs truncate py-2 text-slate-600">
                              {attempt.errorMessage || attempt.responseBodySnippet || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
