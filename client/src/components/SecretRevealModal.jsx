import { ShieldAlert } from 'lucide-react';
import Modal from './Modal';
import CopyButton from './CopyButton';

export default function SecretRevealModal({
  open,
  onClose,
  title,
  secretLabel,
  secretValue,
  endpointUrl,
  description,
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-xl">
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p>
            <strong>Save this secret now.</strong> For security reasons, HookRelay
            cannot display this signing secret again once you close this dialog.
            If you lose it, you will need to rotate the secret.
          </p>
        </div>

        {description && <p className="text-sm text-slate-600">{description}</p>}

        {endpointUrl && (
          <div>
            <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
              Incoming Webhook Endpoint
            </label>
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
              <code className="flex-1 overflow-x-auto text-xs text-slate-800">
                {endpointUrl}
              </code>
              <CopyButton value={endpointUrl} label="Copy URL" />
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
            {secretLabel}
          </label>
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-900 p-2.5">
            <code className="flex-1 overflow-x-auto text-xs text-emerald-300">
              {secretValue}
            </code>
            <CopyButton value={secretValue} label="Copy Secret" />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button type="button" onClick={onClose} className="btn-primary">
            I have saved this secret
          </button>
        </div>
      </div>
    </Modal>
  );
}
