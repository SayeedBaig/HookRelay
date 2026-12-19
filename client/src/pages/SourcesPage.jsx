import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  KeyRound,
  Power,
  Eye,
  Send,
  AlertCircle,
} from 'lucide-react';
import { sourcesApi } from '../api/endpoints';
import { buildIngestUrl, getErrorMessage } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import CopyButton from '../components/CopyButton';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import SecretRevealModal from '../components/SecretRevealModal';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';
import { formatDateTime } from '../utils/format';

export default function SourcesPage() {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState('');
  const [creating, setCreating] = useState(false);

  // Secret reveal modal (create or rotate)
  const [secretModal, setSecretModal] = useState({
    open: false,
    title: '',
    secretValue: '',
    endpointUrl: '',
    description: '',
  });

  // Detail modal
  const [detailSource, setDetailSource] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Delete / rotate confirmations
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [rotateTarget, setRotateTarget] = useState(null);
  const [rotating, setRotating] = useState(false);
  const [togglingId, setTogglingId] = useState(null);

  const loadSources = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await sourcesApi.list();
      setSources(data.sources || []);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load sources.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSources();
  }, [loadSources]);

  const openCreateModal = () => {
    setName('');
    setDescription('');
    setIsActive(true);
    setFormError('');
    setCreateOpen(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!name.trim()) {
      setFormError('Source name is required.');
      return;
    }

    setCreating(true);
    try {
      const data = await sourcesApi.create({
        name: name.trim(),
        description: description.trim(),
        isActive,
      });
      setCreateOpen(false);
      await loadSources();
      setSecretModal({
        open: true,
        title: `Source "${data.source.name}" Created`,
        secretValue: data.incomingSecret,
        endpointUrl: buildIngestUrl(data.source.ingestPath),
        description:
          'Send webhooks to the endpoint below and sign payloads with this incoming secret using X-HookRelay-Signature.',
      });
    } catch (err) {
      setFormError(getErrorMessage(err, 'Failed to create source.'));
    } finally {
      setCreating(false);
    }
  };

  const handleViewDetails = async (sourceId) => {
    setDetailLoading(true);
    setActionError('');
    try {
      const data = await sourcesApi.get(sourceId);
      setDetailSource(data.source);
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to load source details.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleToggleActive = async (source) => {
    setTogglingId(source.id);
    setActionError('');
    try {
      const data = await sourcesApi.update(source.id, {
        isActive: !source.isActive,
      });
      setSources((prev) =>
        prev.map((item) => (item.id === source.id ? data.source : item))
      );
      if (detailSource?.id === source.id) {
        setDetailSource(data.source);
      }
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to update source status.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleRotateSecret = async () => {
    if (!rotateTarget) return;
    setRotating(true);
    setActionError('');
    try {
      const data = await sourcesApi.rotateSecret(rotateTarget.id);
      setRotateTarget(null);
      setSecretModal({
        open: true,
        title: `Incoming Secret Rotated — ${data.source.name}`,
        secretValue: data.incomingSecret,
        endpointUrl: buildIngestUrl(data.source.ingestPath),
        description:
          'The previous incoming signing secret is now invalid. Update your webhook provider with this new secret immediately.',
      });
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to rotate incoming secret.'));
    } finally {
      setRotating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError('');
    try {
      await sourcesApi.remove(deleteTarget.id);
      setSources((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      if (detailSource?.id === deleteTarget.id) {
        setDetailSource(null);
      }
      setDeleteTarget(null);
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to delete source.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Sources</h1>
          <p className="mt-1 text-sm text-slate-500">
            Configure incoming webhook endpoints and manage signing secrets.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={loadSources} className="btn-secondary">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          <button type="button" onClick={openCreateModal} className="btn-primary">
            <Plus className="h-4 w-4" />
            New Source
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={loadSources} />
      <ErrorBanner message={actionError} />

      {loading ? (
        <LoadingState label="Loading sources..." />
      ) : sources.length === 0 ? (
        <EmptyState
          icon={Radio}
          title="No webhook sources yet"
          description="Create your first source to get a unique incoming webhook URL and HMAC signing secret."
          action={
            <button type="button" onClick={openCreateModal} className="btn-primary">
              <Plus className="h-4 w-4" />
              Create Source
            </button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="table-header">
                <tr>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Incoming Webhook Endpoint</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Created</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {sources.map((source) => {
                  const ingestUrl = buildIngestUrl(source.ingestPath);
                  return (
                    <tr key={source.id} className="transition-colors hover:bg-slate-50/80">
                      <td className="px-5 py-4">
                        <button
                          type="button"
                          onClick={() => handleViewDetails(source.id)}
                          className="font-medium text-slate-900 hover:text-indigo-600"
                        >
                          {source.name}
                        </button>
                        {source.description && (
                          <p className="mt-0.5 max-w-xs truncate text-xs text-slate-500">
                            {source.description}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex max-w-md items-center gap-2">
                          <code className="truncate rounded bg-slate-100 px-2 py-1 text-xs text-slate-700">
                            {ingestUrl}
                          </code>
                          <CopyButton value={ingestUrl} label="Copy" />
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={source.isActive ? 'active' : 'inactive'} />
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500">
                        {formatDateTime(source.createdAt)}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleViewDetails(source.id)}
                            title="View source details"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(source)}
                            disabled={togglingId === source.id}
                            title={source.isActive ? 'Deactivate source' : 'Activate source'}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                          >
                            <Power className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRotateTarget(source)}
                            title="Rotate incoming secret"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-amber-600"
                          >
                            <KeyRound className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(source)}
                            title="Delete source"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Source Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Webhook Source"
      >
        <form onSubmit={handleCreate} className="space-y-4" noValidate>
          {formError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label htmlFor="source-name" className="mb-1 block text-sm font-medium text-slate-700">
              Source Name
            </label>
            <input
              id="source-name"
              type="text"
              className="input-field"
              placeholder="e.g., Stripe Billing"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div>
            <label
              htmlFor="source-description"
              className="mb-1 block text-sm font-medium text-slate-700"
            >
              Description <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="source-description"
              rows={3}
              className="input-field"
              placeholder="Production payment and subscription webhooks"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Active immediately (accept incoming webhooks)
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={creating} className="btn-primary">
              {creating ? 'Creating...' : 'Create Source'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Source Detail Modal */}
      <Modal
        open={Boolean(detailSource) || detailLoading}
        onClose={() => setDetailSource(null)}
        title={detailSource ? `Source: ${detailSource.name}` : 'Loading source...'}
        maxWidth="max-w-xl"
      >
        {detailLoading ? (
          <LoadingState label="Loading source details..." />
        ) : (
          detailSource && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <StatusBadge status={detailSource.isActive ? 'active' : 'inactive'} />
                <span className="font-mono text-xs text-slate-500">
                  Slug: {detailSource.slug}
                </span>
              </div>

              {detailSource.description && (
                <p className="text-sm text-slate-600">{detailSource.description}</p>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
                  Incoming Webhook Endpoint
                </label>
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <code className="flex-1 overflow-x-auto text-xs text-slate-800">
                    {buildIngestUrl(detailSource.ingestPath)}
                  </code>
                  <CopyButton
                    value={buildIngestUrl(detailSource.ingestPath)}
                    label="Copy URL"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                <p className="font-medium text-slate-800">Incoming Signing Secret</p>
                <p className="mt-1">
                  The incoming signing secret is hashed/hidden after creation and cannot be
                  retrieved again. Rotate the secret if you need a new one.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs text-slate-500">
                <div>
                  <span className="block font-medium text-slate-700">Created</span>
                  {formatDateTime(detailSource.createdAt)}
                </div>
                <div>
                  <span className="block font-medium text-slate-700">Last Updated</span>
                  {formatDateTime(detailSource.updatedAt)}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
                <Link
                  to={`/destinations?sourceId=${detailSource.id}`}
                  className="btn-secondary text-xs"
                >
                  <Send className="h-3.5 w-3.5" />
                  Manage Destinations
                </Link>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(detailSource)}
                    disabled={togglingId === detailSource.id}
                    className="btn-secondary text-xs"
                  >
                    {detailSource.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotateTarget(detailSource)}
                    className="btn-secondary text-xs"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Rotate Secret
                  </button>
                </div>
              </div>
            </div>
          )
        )}
      </Modal>

      {/* Confirm Rotate Secret */}
      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onClose={() => setRotateTarget(null)}
        onConfirm={handleRotateSecret}
        loading={rotating}
        title="Rotate Incoming Signing Secret?"
        message={`Rotating the secret for "${rotateTarget?.name}" will immediately invalidate the current incoming secret.`}
        confirmLabel="Rotate Secret"
      />

      {/* Confirm Delete */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        danger
        title="Delete Source?"
        message={`Are you sure you want to delete "${deleteTarget?.name}"? All associated destinations, events, and deliveries will also be deleted.`}
        confirmLabel="Delete Source"
      />

      {/* Secret Reveal Modal */}
      <SecretRevealModal
        open={secretModal.open}
        onClose={() => setSecretModal((prev) => ({ ...prev, open: false }))}
        title={secretModal.title}
        secretLabel="Incoming Signing Secret"
        secretValue={secretModal.secretValue}
        endpointUrl={secretModal.endpointUrl}
        description={secretModal.description}
      />
    </div>
  );
}
