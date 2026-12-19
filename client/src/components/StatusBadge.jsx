const STATUS_CONFIG = {
  delivered: {
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    dot: 'bg-emerald-500',
    label: 'Delivered',
  },
  succeeded: {
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    dot: 'bg-emerald-500',
    label: 'Succeeded',
  },
  active: {
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    dot: 'bg-emerald-500',
    label: 'Active',
  },
  failed: {
    pill: 'bg-rose-50 text-rose-700 ring-rose-600/20',
    dot: 'bg-rose-500',
    label: 'Failed',
  },
  partial_failure: {
    pill: 'bg-amber-50 text-amber-700 ring-amber-600/25',
    dot: 'bg-amber-500',
    label: 'Partial Failure',
  },
  processing: {
    pill: 'bg-sky-50 text-sky-700 ring-sky-600/20',
    dot: 'bg-sky-500',
    label: 'Processing',
  },
  pending: {
    pill: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
    dot: 'bg-indigo-500',
    label: 'Pending Retry',
  },
  received: {
    pill: 'bg-slate-100 text-slate-700 ring-slate-500/20',
    dot: 'bg-slate-400',
    label: 'Received',
  },
  no_destinations: {
    pill: 'bg-slate-100 text-slate-600 ring-slate-400/30',
    dot: 'bg-slate-400',
    label: 'No Destinations',
  },
  inactive: {
    pill: 'bg-slate-100 text-slate-600 ring-slate-400/30',
    dot: 'bg-slate-400',
    label: 'Inactive',
  },
};

export default function StatusBadge({ status }) {
  const key = status || 'received';
  const cfg = STATUS_CONFIG[key] || {
    pill: 'bg-slate-100 text-slate-700 ring-slate-500/20',
    dot: 'bg-slate-400',
    label: key.replace(/_/g, ' '),
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${cfg.pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}
