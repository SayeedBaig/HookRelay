import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Clock,
  Send,
  TrendingUp,
  RefreshCw,
  Radio,
  ArrowRight,
  Plus,
  Check,
  Terminal,
  BarChart3,
  Zap,
  ExternalLink,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { deliveriesApi, destinationsApi, sourcesApi, statsApi } from '../api/endpoints';
import { buildIngestUrl, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/StatusBadge';
import CopyButton from '../components/CopyButton';
import { EmptyState, ErrorBanner, LoadingState } from '../components/States';
import { formatDateTime, formatRelativeTime, shortenId } from '../utils/format';

function StatCard({ label, value, subtext, icon: Icon, accentClass, progress }) {
  return (
    <div className="card-interactive p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {value}
          </p>
          {subtext && (
            <p className="mt-1 truncate text-xs text-slate-500">{subtext}</p>
          )}
        </div>
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${accentClass}`}
        >
          <Icon className="h-4 w-4" />
        </div>
      </div>
      {typeof progress === 'number' && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-500"
            style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
          />
        </div>
      )}
    </div>
  );
}

const EVENT_BAR_COLORS = {
  Delivered: '#10b981',
  Failed: '#f43f5e',
  Partial: '#f59e0b',
  Processing: '#0ea5e9',
  Received: '#64748b',
  'No Dest.': '#94a3b8',
};

const DELIVERY_COLORS = {
  Succeeded: '#10b981',
  Failed: '#f43f5e',
  Pending: '#6366f1',
  Processing: '#0ea5e9',
};

function OnboardingChecklist({ resources }) {
  const hasSource = resources.sources > 0;
  const hasDestination = resources.destinations > 0;

  const steps = [
    {
      step: 1,
      title: 'Create a webhook source',
      description:
        'Generate a unique ingest URL and incoming HMAC signing secret for your provider.',
      done: hasSource,
      to: '/sources',
      cta: hasSource ? 'Manage sources' : 'Create source',
    },
    {
      step: 2,
      title: 'Add a destination URL',
      description:
        'Attach one or more HTTPS endpoints to receive signed webhook deliveries.',
      done: hasDestination,
      to: '/destinations',
      cta: hasDestination ? 'Manage destinations' : 'Add destination',
    },
    {
      step: 3,
      title: 'Send your first webhook',
      description:
        'POST a JSON payload to your source ingest URL with X-HookRelay-Signature.',
      done: false,
      to: '/sources',
      cta: 'View ingest URLs',
    },
  ];

  return (
    <div className="card overflow-hidden">
      <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Getting started with HookRelay
            </h2>
            <p className="text-xs text-slate-500">
              Complete these steps to ingest, route, and monitor your first webhook event.
            </p>
          </div>
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-indigo-600/15">
            <Terminal className="h-3.5 w-3.5" />
            {(hasSource ? 1 : 0) + (hasDestination ? 1 : 0)} of 3 ready
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-200 md:grid-cols-3 md:divide-x md:divide-y-0">
        {steps.map((item) => (
          <div key={item.step} className="flex flex-col justify-between p-5">
            <div>
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                    item.done
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {item.done ? <Check className="h-3.5 w-3.5" /> : item.step}
                </span>
                <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                {item.description}
              </p>
            </div>

            <div className="mt-4">
              <Link
                to={item.to}
                className={`inline-flex items-center gap-1 text-xs font-semibold ${
                  item.done
                    ? 'text-slate-600 hover:text-slate-900'
                    : 'text-indigo-600 hover:text-indigo-700'
                }`}
              >
                {item.cta}
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function OverviewPage() {
  const { user } = useAuth();
  const [stats, setStats] = useState(null);
  const [sources, setSources] = useState([]);
  const [destinations, setDestinations] = useState([]);
  const [recentDeliveries, setRecentDeliveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      const [statsRes, sourcesRes, destRes, delivRes] = await Promise.all([
        statsApi.get(),
        sourcesApi.list(),
        destinationsApi.list(),
        deliveriesApi.list({ page: 1, limit: 5 }),
      ]);
      setStats(statsRes);
      setSources(sourcesRes.sources || []);
      setDestinations(destRes.destinations || []);
      setRecentDeliveries(delivRes.deliveries || []);
      setLastUpdated(new Date());
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load dashboard statistics.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = setInterval(() => {
      loadDashboard(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadDashboard]);

  const destCountBySource = useMemo(() => {
    const counts = new Map();
    for (const d of destinations) {
      counts.set(d.sourceId, (counts.get(d.sourceId) || 0) + 1);
    }
    return counts;
  }, [destinations]);

  if (loading) {
    return <LoadingState label="Loading dashboard metrics..." />;
  }

  const events = stats?.events || {
    total: 0,
    delivered: 0,
    failed: 0,
    partialFailure: 0,
    processing: 0,
    received: 0,
    noDestinations: 0,
  };

  const deliveries = stats?.deliveries || {
    total: 0,
    succeeded: 0,
    failed: 0,
    pending: 0,
    processing: 0,
    successRate: 0,
  };

  const resources = stats?.resources || { sources: 0, destinations: 0 };
  const recentEvents = stats?.recentEvents || [];

  const eventChartData = [
    { name: 'Delivered', count: events.delivered },
    { name: 'Failed', count: events.failed },
    { name: 'Partial', count: events.partialFailure },
    { name: 'Processing', count: events.processing },
    { name: 'Received', count: events.received },
    { name: 'No Dest.', count: events.noDestinations },
  ];

  const deliveryChartData = [
    { name: 'Succeeded', value: deliveries.succeeded },
    { name: 'Failed', value: deliveries.failed },
    { name: 'Pending', value: deliveries.pending },
    { name: 'Processing', value: deliveries.processing },
  ].filter((item) => item.value > 0);

  const firstName = user?.name?.trim()?.split(/\s+/)?.[0];
  const activeSourceCount = sources.filter((s) => s.isActive).length;
  const activeDestCount = destinations.filter((d) => d.isActive).length;

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {firstName ? `Welcome back, ${firstName}` : 'Overview'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Real-time webhook ingestion, delivery health, and recent activity.
            {lastUpdated && (
              <span className="ml-2 text-xs text-slate-400">
                · Updated {formatRelativeTime(lastUpdated)}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
              autoRefresh
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                autoRefresh ? 'animate-pulse bg-emerald-500' : 'bg-slate-300'
              }`}
            />
            {autoRefresh ? 'Live (15s)' : 'Auto-refresh'}
          </button>

          <button
            type="button"
            onClick={() => loadDashboard(true)}
            disabled={refreshing}
            className="btn-secondary"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link to="/destinations" className="btn-secondary">
            <Send className="h-4 w-4" />
            Add Destination
          </Link>
          <Link to="/sources" className="btn-primary">
            <Plus className="h-4 w-4" />
            New Source
          </Link>
        </div>
      </div>

      {/* Pipeline Status Strip */}
      <div className="card flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2 font-medium text-slate-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Ingestion Pipeline Online
          </span>
          <span className="hidden h-3.5 w-px bg-slate-200 sm:inline-block" />
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <Zap className="h-3.5 w-3.5 text-indigo-500" />
            <strong>{activeSourceCount}</strong> active source(s) routing to{' '}
            <strong>{activeDestCount}</strong> active destination(s)
          </span>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to="/sources"
            className="font-medium text-indigo-600 hover:text-indigo-700"
          >
            Configure routing →
          </Link>
        </div>
      </div>

      <ErrorBanner message={error} onRetry={() => loadDashboard(false)} />

      {/* Onboarding for workspaces with 0 events */}
      {events.total === 0 && <OnboardingChecklist resources={resources} />}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard
          label="Total Events"
          value={events.total.toLocaleString()}
          subtext={`${events.delivered} delivered · ${events.failed} failed`}
          icon={Activity}
          accentClass="bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-600/10"
        />
        <StatCard
          label="Successful Deliveries"
          value={deliveries.succeeded.toLocaleString()}
          subtext={`Out of ${deliveries.total.toLocaleString()} total deliveries`}
          icon={CheckCircle2}
          accentClass="bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-600/10"
        />
        <StatCard
          label="Failed Deliveries"
          value={deliveries.failed.toLocaleString()}
          subtext={
            deliveries.failed > 0
              ? 'Available for manual replay'
              : 'No failed deliveries'
          }
          icon={XCircle}
          accentClass="bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-600/10"
        />
        <StatCard
          label="Pending Retries"
          value={deliveries.pending.toLocaleString()}
          subtext={`${deliveries.processing} currently processing`}
          icon={Clock}
          accentClass="bg-amber-50 text-amber-600 ring-1 ring-inset ring-amber-600/10"
        />
        <StatCard
          label="Destinations"
          value={resources.destinations.toLocaleString()}
          subtext={`Across ${resources.sources.toLocaleString()} configured source(s)`}
          icon={Send}
          accentClass="bg-sky-50 text-sky-600 ring-1 ring-inset ring-sky-600/10"
        />
        <StatCard
          label="Delivery Success Rate"
          value={`${deliveries.successRate}%`}
          subtext={
            deliveries.total > 0
              ? `${deliveries.succeeded} of ${deliveries.total} succeeded`
              : 'No deliveries recorded yet'
          }
          icon={TrendingUp}
          accentClass="bg-emerald-50 text-emerald-600 ring-1 ring-inset ring-emerald-600/10"
          progress={deliveries.total > 0 ? deliveries.successRate : 0}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Events by Status
              </h2>
              <p className="text-xs text-slate-500">
                Distribution across all ingested webhook events
              </p>
            </div>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
              {events.total} total
            </span>
          </div>

          {events.total === 0 ? (
            <EmptyState
              compact
              icon={BarChart3}
              title="No event data yet"
              description="Status breakdown will appear here once your sources receive their first webhook."
            />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={eventChartData}
                  margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#f8fafc' }}
                    contentStyle={{
                      borderRadius: '0.5rem',
                      borderColor: '#e2e8f0',
                      boxShadow: '0 4px 6px -1px rgb(15 23 42 / 0.08)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="count"
                    name="Events"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={44}
                    isAnimationActive={false}
                  >
                    {eventChartData.map((entry) => (
                      <Cell
                        key={entry.name}
                        fill={EVENT_BAR_COLORS[entry.name] || '#4f46e5'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Delivery Outcomes
              </h2>
              <p className="text-xs text-slate-500">
                Breakdown of delivery attempts by current status
              </p>
            </div>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
              {deliveries.total} total
            </span>
          </div>

          {deliveryChartData.length === 0 ? (
            <EmptyState
              compact
              icon={Send}
              title="No delivery data yet"
              description="Delivery success, failure, and retry ratios will render here once webhooks are dispatched."
            />
          ) : (
            <div className="relative h-64 w-full">
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-6">
                <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                  {deliveries.successRate}%
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  Success Rate
                </span>
              </div>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={deliveryChartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="48%"
                    innerRadius={58}
                    outerRadius={84}
                    paddingAngle={3}
                    isAnimationActive={false}
                  >
                    {deliveryChartData.map((entry) => (
                      <Cell
                        key={entry.name}
                        fill={DELIVERY_COLORS[entry.name] || '#64748b'}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: '0.5rem',
                      borderColor: '#e2e8f0',
                      boxShadow: '0 4px 6px -1px rgb(15 23 42 / 0.08)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Configured Sources & Recent Deliveries */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Configured Sources */}
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Active Webhook Sources
              </h2>
              <p className="text-xs text-slate-500">
                Quick-copy ingest endpoints and destination counts
              </p>
            </div>
            <Link
              to="/sources"
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Manage
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {sources.length === 0 ? (
            <div className="p-5">
              <EmptyState
                compact
                icon={Radio}
                title="No sources created"
                description="Create a source to generate an incoming webhook endpoint."
                action={
                  <Link to="/sources" className="btn-primary">
                    Create Source
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {sources.slice(0, 4).map((source) => {
                const ingestUrl = buildIngestUrl(source.ingestPath);
                const destCount = destCountBySource.get(source.id) || 0;
                return (
                  <div
                    key={source.id}
                    className="flex flex-col gap-2 px-5 py-3.5 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-900">
                          {source.name}
                        </span>
                        <StatusBadge status={source.isActive ? 'active' : 'inactive'} />
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {source.ingestPath}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600">
                        {destCount} dest{destCount === 1 ? '' : 's'}
                      </span>
                      <CopyButton value={ingestUrl} label="Copy URL" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Deliveries */}
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Recent Deliveries
              </h2>
              <p className="text-xs text-slate-500">
                Latest outgoing webhook dispatch results
              </p>
            </div>
            <Link
              to="/deliveries"
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {recentDeliveries.length === 0 ? (
            <div className="p-5">
              <EmptyState
                compact
                icon={Send}
                title="No deliveries yet"
                description="Outgoing delivery attempts and HTTP status codes will appear here."
              />
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {recentDeliveries.map((deliv) => (
                <div
                  key={deliv.id}
                  className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/70"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {deliv.destination?.name || 'Destination'}
                      </span>
                      {deliv.lastHttpStatus && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                          HTTP {deliv.lastHttpStatus}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-slate-500">
                      <span>{deliv.event?.eventType || 'webhook.event'}</span>
                      <span>·</span>
                      <span>
                        {deliv.attemptCount}/{deliv.maxAttempts} attempts
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <StatusBadge status={deliv.status} />
                    {deliv.eventId && (
                      <Link
                        to={`/events/${deliv.eventId}`}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
                        title="Inspect event"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Event Activity */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Recent Webhook Activity
            </h2>
            <p className="text-xs text-slate-500">
              Latest 5 webhook events received across your sources
            </p>
          </div>
          <Link
            to="/events"
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            View all events
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {recentEvents.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={Radio}
              title="No webhook events yet"
              description="Once a webhook is sent to one of your source ingest endpoints, it will appear here."
              action={
                <Link to="/sources" className="btn-primary">
                  Go to Sources
                </Link>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="table-header">
                <tr>
                  <th className="px-5 py-3">Event</th>
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Destinations</th>
                  <th className="px-5 py-3">Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {recentEvents.map((event) => (
                  <tr key={event.id} className="transition-colors hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <Link
                        to={`/events/${event.id}`}
                        className="font-medium text-indigo-600 hover:text-indigo-800"
                      >
                        {event.eventType || 'webhook.event'}
                      </Link>
                      <p className="font-mono text-[11px] text-slate-400">
                        {shortenId(event.id, 12)}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">
                      {event.source?.name || 'Unknown source'}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={event.status} />
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-600">
                      {event.destinationCount}
                    </td>
                    <td
                      className="px-5 py-3.5 text-xs text-slate-500"
                      title={formatDateTime(event.receivedAt)}
                    >
                      {formatRelativeTime(event.receivedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
