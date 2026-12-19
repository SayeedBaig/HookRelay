import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Send,
  RefreshCw,
  Pencil,
  Power,
  KeyRound,
  Trash2,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { destinationsApi, sourcesApi } from '../api/endpoints';
import { getErrorMessage } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import SecretRevealModal from '../components/SecretRevealModal';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';
import { formatDateTime, isValidHttpUrl } from '../utils/format';

export default function DestinationsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSourceFilter = searchParams.get('sourceId') || '';

  const [destinations, setDestinations] = useState([]);
  const [sources, setSources] = useState([]);
  const [sourceFilter, setSourceFilter] = useState(initialSourceFilter);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  // Create / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingDest, setEditingDest] = useState(null);
  const [sourceId, setSourceId] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Secret reveal modal
  const [secretModal, setSecretModal] = useState({
    open: false,
    title: '',
    secretValue: '',
    description: '',
  });

  // Confirmations
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [rotateTarget, setRotateTarget] = useState(null);
  const [rotating, setRotating] = useState(false);
  const [togglingId, setTogglingId] = useState(null);

  const sourceMap = useMemo(() => {
    const map = new Map();
    for (const s of sources) {
      map.set(s.id, s);
    }
    return map;
  }, [sources]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = sourceFilter ? { sourceId: sourceFilter } : undefined;
      const [sourcesRes, destRes] = await Promise.all([
        sourcesApi.list(),
        destinationsApi.list(params),
      ]);
      setSources(sourcesRes.sources || []);
      setDestinations(destRes.destinations || []);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load destinations.'));
    } finally {
      setLoading(false);
    }
  }, [sourceFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSourceFilterChange = (value) => {
    setSourceFilter(value);
    if (value) {
      setSearchParams({ sourceId: value });
    } else {
      setSearchParams({});
    }
  };

  const openCreateModal = () => {
    setEditingDest(null);
    setSourceId(sourceFilter || sources[0]?.id || '');
    setName('');
    setUrl('');
    setIsActive(true);
    setFormError('');
    setFormOpen(true);
  };

  const openEditModal = (dest) => {
    setEditingDest(dest);
    setSourceId(dest.sourceId);
    setName(dest.name);
    setUrl(dest.url);
    setIsActive(dest.isActive);
    setFormError('');
    setFormOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!editingDest && !sourceId) {
      setFormError('Please select a source.');
      return;
    }
    if (!name.trim()) {
      setFormError('Destination name is required.');
      return;
    }
    if (!isValidHttpUrl(url)) {
      setFormError('Please enter a valid http:// or https:// URL.');
      return;
    }

    setSaving(true);
    try {
      if (editingDest) {
        const data = await destinationsApi.update(editingDest.id, {
          name: name.trim(),
          url: url.trim(),
          isActive,
        });
        setDestinations((prev) =>
          prev.map((item) => (item.id === editingDest.id ? data.destination : item))
        );
        setFormOpen(false);
      } else {
        const data = await destinationsApi.create({
          sourceId,
          name: name.trim(),
          url: url.trim(),
          isActive,
        });
        setFormOpen(false);
        await loadData();
        setSecretModal({
          open: true,
          title: `Destination "${data.destination.name}" Created`,
          secretValue: data.outgoingSecret,
          description:
            'HookRelay signs every outgoing delivery to this destination with this secret using the X-HookRelay-Signature header.',
        });
      }
    } catch (err) {
      setFormError(getErrorMessage(err, 'Failed to save destination.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (dest) => {
    setTogglingId(dest.id);
    setActionError('');
    try {
      const data = await destinationsApi.update(dest.id, {
        isActive: !dest.isActive,
      });
      setDestinations((prev) =>
        prev.map((item) => (item.id === dest.id ? data.destination : item))
      );
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to update destination status.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleRotateSecret = async () => {
    if (!rotateTarget) return;
    setRotating(true);
    setActionError('');
    try {
      const data = await destinationsApi.rotateSecret(rotateTarget.id);
      setRotateTarget(null);
      setSecretModal({
        open: true,
        title: `Outgoing Secret Rotated — ${data.destination.name}`,
        secretValue: data.outgoingSecret,
        description:
          'Update your destination server to verify signatures with this new outgoing secret.',
      });
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to rotate outgoing secret.'));
    } finally {
      setRotating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError('');
    try {
      await destinationsApi.remove(deleteTarget.id);
      setDestinations((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to delete destination.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Destinations</h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage target webhook URLs and outgoing HMAC signing secrets.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={loadData} className="btn-secondary">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={sources.length === 0}
            className="btn-primary"
            title={sources.length === 0 ? 'Create a source first' : 'Create destination'}
          >
            <Plus className="h-4 w-4" />
            New Destination
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <label
            htmlFor="dest-source-filter"
            className="text-xs font-medium uppercase tracking-wide text-slate-500"
          >
            Filter by Source
          </label>
          <select
            id="dest-source-filter"
            className="input-field w-64"
            value={sourceFilter}
            onChange={(e) => handleSourceFilterChange(e.target.value)}
          >
            <option value="">All Sources</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-slate-500">
          {destinations.length} destination{destinations.length === 1 ? '' : 's'}
        </p>
      </div>

      <ErrorBanner message={error} onRetry={loadData} />
      <ErrorBanner message={actionError} />

      {loading ? (
        <LoadingState label="Loading destinations..." />
      ) : sources.length === 0 ? (
        <EmptyState
          icon={Send}
          title="Create a source first"
          description="Destinations belong to a webhook source. Create a source before adding delivery endpoints."
          action={
            <Link to="/sources" className="btn-primary">
              Go to Sources
            </Link>
          }
        />
      ) : destinations.length === 0 ? (
        <EmptyState
          icon={Send}
          title="No destinations configured"
          description={
            sourceFilter
              ? 'No destinations are attached to the selected source yet.'
              : 'Add a destination URL to start delivering incoming webhooks.'
          }
          action={
            <button type="button" onClick={openCreateModal} className="btn-primary">
              <Plus className="h-4 w-4" />
              Create Destination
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
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3">Target URL</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Created</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {destinations.map((dest) => {
                  const source = sourceMap.get(dest.sourceId);
                  return (
                    <tr key={dest.id} className="transition-colors hover:bg-slate-50/80">
                      <td className="px-5 py-4 font-medium text-slate-900">
                        {dest.name}
                      </td>
                      <td className="px-5 py-4 text-slate-600">
                        {source?.name || 'Unknown source'}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex max-w-md items-center gap-1.5">
                          <code className="truncate rounded bg-slate-100 px-2 py-1 text-xs text-slate-700">
                            {dest.url}
                          </code>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={dest.isActive ? 'active' : 'inactive'} />
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500">
                        {formatDateTime(dest.createdAt)}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(dest)}
                            title="Edit destination"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(dest)}
                            disabled={togglingId === dest.id}
                            title={dest.isActive ? 'Deactivate destination' : 'Activate destination'}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                          >
                            <Power className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRotateTarget(dest)}
                            title="Rotate outgoing secret"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-amber-600"
                          >
                            <KeyRound className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(dest)}
                            title="Delete destination"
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

      {/* Create / Edit Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingDest ? 'Edit Destination' : 'Create Destination'}
      >
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {formError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          {!editingDest && (
            <div>
              <label htmlFor="dest-source" className="mb-1 block text-sm font-medium text-slate-700">
                Source
              </label>
              <select
                id="dest-source"
                className="input-field"
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                required
              >
                <option value="">Select a source...</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="dest-name" className="mb-1 block text-sm font-medium text-slate-700">
              Destination Name
            </label>
            <input
              id="dest-name"
              type="text"
              className="input-field"
              placeholder="e.g., Billing Worker"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor="dest-url" className="mb-1 block text-sm font-medium text-slate-700">
              Endpoint URL
            </label>
            <input
              id="dest-url"
              type="url"
              className="input-field"
              placeholder="https://api.example.com/webhooks/hookrelay"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Active (receive deliveries from this source)
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving
                ? 'Saving...'
                : editingDest
                ? 'Save Changes'
                : 'Create Destination'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Rotate Secret */}
      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onClose={() => setRotateTarget(null)}
        onConfirm={handleRotateSecret}
        loading={rotating}
        title="Rotate Outgoing Signing Secret?"
        message={`Rotating the outgoing secret for "${rotateTarget?.name}" will immediately invalidate the previous secret.`}
        confirmLabel="Rotate Secret"
      />

      {/* Confirm Delete */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        danger
        title="Delete Destination?"
        message={`Are you sure you want to delete "${deleteTarget?.name}"? Future events for its source will no longer be delivered to this URL.`}
        confirmLabel="Delete Destination"
      />

      {/* Secret Reveal Modal */}
      <SecretRevealModal
        open={secretModal.open}
        onClose={() => setSecretModal((prev) => ({ ...prev, open: false }))}
        title={secretModal.title}
        secretLabel="Outgoing Signing Secret"
        secretValue={secretModal.secretValue}
        description={secretModal.description}
      />
    </div>
  );
}
