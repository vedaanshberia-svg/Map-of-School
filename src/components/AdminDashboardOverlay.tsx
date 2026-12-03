import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Plus,
  Settings,
  ShieldCheck,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import { CAMPUS_PLACES, WALK_NODES, type LocalPoint } from '../data/campusGeometry';
import {
  PLACE_DISPLAY_NAMES,
  formatMinutesAs12HourClock,
  formatMinutesAsClock,
  getIstClockParts,
  parseClockToMinutes,
  type AdminCampusConfig,
  type ScheduleConflictFlag,
  type TimedCampusEvent,
} from '../utils/itinerary';
import type {
  AdminTrafficGroupFilter,
  CampusTrafficSnapshot,
  CampusZoneTrafficSummary,
} from '../utils/trafficDensity';

export interface AdminAuthState {
  mode: 'env' | 'claimed' | 'unclaimed';
  configured: boolean;
  authenticated: boolean;
}

export interface AdminDashboardOverlayProps {
  authState: AdminAuthState;
  adminToken: string | null;
  authError: string | null;
  authBusy: boolean;
  traffic: CampusTrafficSnapshot | null;
  groupFilter: AdminTrafficGroupFilter;
  selectedZoneId: string | null;
  config: AdminCampusConfig;
  conflicts: ScheduleConflictFlag[];
  onGroupFilterChange: (next: AdminTrafficGroupFilter) => void;
  onSelectZone: (zoneId: string | null) => void;
  onBootstrapPassword: (password: string) => Promise<void>;
  onLoginPassword: (password: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onSaveConfig: (nextConfig: AdminCampusConfig) => Promise<boolean>;
}

export const AdminDashboardOverlay: React.FC<AdminDashboardOverlayProps> = ({
  authState,
  adminToken,
  authError,
  authBusy,
  traffic,
  groupFilter,
  selectedZoneId,
  config,
  conflicts,
  onGroupFilterChange,
  onSelectZone,
  onBootstrapPassword,
  onLoginPassword,
  onLogout,
  onSaveConfig,
}) => {
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [draftConfig, setDraftConfig] = useState<AdminCampusConfig>(config);
  const [savingConfig, setSavingConfig] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [newEventGroup, setNewEventGroup] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
  const [newEventPlaceId, setNewEventPlaceId] = useState<string>('spot-art-gallery');
  const [newEventTitle, setNewEventTitle] = useState<string>('');
  const [newEventStart, setNewEventStart] = useState<string>(() =>
    formatMinutesAsClock(getIstClockParts().minutesSinceMidnight),
  );
  const [newEventEnd, setNewEventEnd] = useState<string>(() =>
    formatMinutesAsClock((getIstClockParts().minutesSinceMidnight + 45) % 1440),
  );

  useEffect(() => {
    setDraftConfig(config);
  }, [config]);

  const selectedZone: CampusZoneTrafficSummary | null =
    traffic?.zones.find((z) => z.zoneId === selectedZoneId) ?? null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (passwordInput.trim().length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    if (authState.mode === 'unclaimed') {
      if (passwordInput !== confirmInput) {
        setLocalError('Passwords do not match.');
        return;
      }
      await onBootstrapPassword(passwordInput);
    } else {
      await onLoginPassword(passwordInput);
    }
    setPasswordInput('');
    setConfirmInput('');
  };

  const handleSave = async () => {
    setSavingConfig(true);
    setSaveNotice(null);
    const ok = await onSaveConfig(draftConfig);
    setSavingConfig(false);
    setSaveNotice(ok ? 'Configuration saved.' : 'Failed to save configuration.');
    if (ok) {
      window.setTimeout(() => setSaveNotice(null), 2200);
    }
  };

  const nudgeRedDesk = (dx: number, dz: number) => {
    setDraftConfig((prev) => ({
      ...prev,
      redRegistrationLocal: {
        x: Number((prev.redRegistrationLocal.x + dx).toFixed(2)),
        z: Number((prev.redRegistrationLocal.z + dz).toFixed(2)),
      },
    }));
  };

  const handleAddCustomEvent = () => {
    const startM = parseClockToMinutes(newEventStart);
    const endM = parseClockToMinutes(newEventEnd);
    if (startM === null || endM === null) return;
    const clampedEnd = endM > startM ? endM : Math.min(1439, startM + 30);
    const defaultTitle =
      CAMPUS_PLACES.find((p) => p.id === newEventPlaceId)?.name ??
      PLACE_DISPLAY_NAMES[newEventPlaceId] ??
      newEventPlaceId;
    const item: TimedCampusEvent = {
      id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      groupId: newEventGroup,
      placeId: newEventPlaceId,
      title: newEventTitle.trim() || defaultTitle,
      startMinutes: startM,
      endMinutes: clampedEnd,
    };
    setDraftConfig((prev) => ({
      ...prev,
      customEvents: [...(prev.customEvents ?? []), item].slice(0, 24),
    }));
    setNewEventTitle('');
  };

  const handleRemoveCustomEvent = (id: string) => {
    setDraftConfig((prev) => ({
      ...prev,
      customEvents: (prev.customEvents ?? []).filter((e) => e.id !== id),
    }));
  };

  if (!adminToken || !authState.authenticated) {
    const isBootstrap = authState.mode === 'unclaimed';
    return (
      <div
        data-testid="admin-auth-gate"
        className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-slate-950/65 p-4"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-cyan-400/45 dark:bg-[#14153f] dark:text-slate-100">
          <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-sky-700 uppercase dark:text-cyan-300">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Protected Admin Crowd Monitor</span>
          </div>
          <h2 className="mt-1.5 text-lg font-extrabold">
            {isBootstrap ? 'Create Admin Password' : 'Administrator Sign In'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-indigo-200">
            {isBootstrap
              ? 'First-run setup: set the organizer password to claim the Admin Traffic & Schedule dashboard.'
              : 'Enter the organizer password to view aggregate 3-color campus occupancy zones and manage event controls.'}
          </p>

          <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="admin-password-input"
                className="mb-1 block text-[11px] font-bold text-slate-700 dark:text-indigo-100"
              >
                Admin Password
              </label>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 dark:border-indigo-500/40 dark:bg-[#0e1233]">
                <KeyRound className="h-4 w-4 shrink-0 text-slate-400 dark:text-cyan-300" />
                <input
                  id="admin-password-input"
                  data-testid="admin-password-input"
                  type="password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter password (min 8 chars)"
                  autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                  className="w-full bg-transparent text-xs text-slate-900 focus:outline-none dark:text-white"
                />
              </div>
            </div>

            {isBootstrap && (
              <div>
                <label
                  htmlFor="admin-confirm-password-input"
                  className="mb-1 block text-[11px] font-bold text-slate-700 dark:text-indigo-100"
                >
                  Confirm Password
                </label>
                <div className="flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 dark:border-indigo-500/40 dark:bg-[#0e1233]">
                  <Lock className="h-4 w-4 shrink-0 text-slate-400 dark:text-cyan-300" />
                  <input
                    id="admin-confirm-password-input"
                    data-testid="admin-confirm-password-input"
                    type="password"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    className="w-full bg-transparent text-xs text-slate-900 focus:outline-none dark:text-white"
                  />
                </div>
              </div>
            )}

            {(localError || authError) && (
              <p
                data-testid="admin-auth-error"
                className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/70 dark:text-red-200"
              >
                {localError || authError}
              </p>
            )}

            <button
              type="submit"
              data-testid="admin-login-submit-btn"
              disabled={authBusy}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:bg-slate-800 disabled:opacity-60 dark:bg-fuchsia-600 dark:hover:bg-fuchsia-500"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {authBusy
                  ? 'Verifying…'
                  : isBootstrap
                    ? 'Claim & Open Admin Dashboard'
                    : 'Sign In to Admin Monitor'}
              </span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const levelBadgeClass = (level: 'blue' | 'yellow' | 'red') => {
    if (level === 'red') return 'bg-red-600 text-white';
    if (level === 'yellow') return 'bg-yellow-500 text-slate-950';
    return 'bg-blue-600 text-white';
  };

  const levelLabelText = (level: 'blue' | 'yellow' | 'red') => {
    if (level === 'red') return 'High (≥85%)';
    if (level === 'yellow') return 'Moderate (50–84%)';
    return 'Low (<50%)';
  };

  return (
    <>
      {/* Strictly 3-Color Solid Occupancy Bar + Group Filter */}
      <div
        data-testid="admin-traffic-panel"
        className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white/95 px-3 py-2 text-xs text-slate-900 shadow-lg dark:border-cyan-400/45 dark:bg-[#13173d]/95 dark:text-slate-100"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-extrabold">Zone Density (3 Levels):</span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
            <span className="h-3 w-4 rounded bg-blue-600" />
            Blue (Low &lt;50%)
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
            <span className="h-3 w-4 rounded bg-yellow-500" />
            Yellow (Moderate 50–84%)
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
            <span className="h-3 w-4 rounded bg-red-600" />
            Red (High ≥85%)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <div
            role="group"
            aria-label="Filter Crowd Monitor by Group"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-indigo-500/40 dark:bg-[#0e1233]"
          >
            {(['all', 'A', 'B', 'C'] as const).map((g) => (
              <button
                key={g}
                type="button"
                data-testid={`admin-filter-${g}`}
                onClick={() => onGroupFilterChange(g)}
                className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors ${
                  groupFilter === g
                    ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                {g === 'all' ? 'All Groups' : `Group ${g}`}
              </button>
            ))}
          </div>

          <span
            data-testid="admin-active-visitors"
            title="Active browser-GPS devices tracked inside school boundary"
            className="rounded-md bg-slate-100 px-2.5 py-1 font-bold text-slate-900 dark:bg-indigo-950/80 dark:text-cyan-200"
          >
            Active GPS Devices: {traffic?.totalActiveVisitors ?? 0}
          </span>

          <button
            type="button"
            data-testid="admin-config-toggle-btn"
            onClick={() => setConfigOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-bold text-slate-800 hover:bg-slate-50 dark:border-cyan-400/40 dark:bg-[#1a1c52] dark:text-cyan-200"
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>Schedule &amp; Zones</span>
          </button>

          <button
            type="button"
            data-testid="admin-logout-btn"
            onClick={() => void onLogout()}
            aria-label="Sign out of Admin"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-semibold text-slate-700 hover:bg-slate-100 dark:border-indigo-500/40 dark:bg-[#0e1233] dark:text-indigo-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </div>

      {/* Left Bottom Zone Details Card + Zone List */}
      <aside
        data-testid="admin-zones-panel"
        className="pointer-events-auto fixed bottom-14 left-2.5 z-20 w-[min(370px,calc(100vw-1.25rem))] rounded-xl border border-slate-200 bg-white/95 p-3 text-xs text-slate-900 shadow-2xl sm:bottom-4 sm:left-4 dark:border-cyan-400/45 dark:bg-[#14153f]/95 dark:text-slate-100"
      >
        {selectedZone ? (
          <div data-testid="admin-zone-details-card" className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-cyan-300">
                  Selected Zone Metrics
                </span>
                <h3 className="text-sm font-extrabold">{selectedZone.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => onSelectZone(null)}
                aria-label="Close zone details"
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-indigo-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold ${levelBadgeClass(selectedZone.level)}`}>
                {levelLabelText(selectedZone.level)}
              </span>
              <span className="font-bold">
                {selectedZone.activeDevices} / {selectedZone.capacity} devices ({selectedZone.occupancyPercent}%)
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-[11px]">
              <div className="rounded-lg border border-green-200 bg-green-50 px-2 py-1 text-green-900 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-200">
                <div className="text-[10px] font-semibold">Group A</div>
                <div className="font-extrabold">{selectedZone.groupBreakdown.A}</div>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-red-900 dark:border-red-500/40 dark:bg-red-950/60 dark:text-red-200">
                <div className="text-[10px] font-semibold">Group B</div>
                <div className="font-extrabold">{selectedZone.groupBreakdown.B}</div>
              </div>
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-blue-900 dark:border-blue-500/40 dark:bg-blue-950/60 dark:text-blue-200">
                <div className="text-[10px] font-semibold">Group C</div>
                <div className="font-extrabold">{selectedZone.groupBreakdown.C}</div>
              </div>
            </div>

            <p className="text-[10px] text-slate-500 dark:text-indigo-200">
              Updated {getIstClockParts(selectedZone.lastUpdated).clock12} IST · Aggregate count only (no individual tracking)
            </p>
          </div>
        ) : (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-extrabold">Campus Zones (Click 3D zone or below)</span>
              <span className="text-[10px] text-slate-500 dark:text-indigo-200">
                A:{traffic?.groupCounts.A ?? 0} · B:{traffic?.groupCounts.B ?? 0} · C:{traffic?.groupCounts.C ?? 0}
              </span>
            </div>
            <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
              {(traffic?.zones ?? []).map((z) => (
                <button
                  key={z.zoneId}
                  type="button"
                  data-testid={`admin-zone-row-${z.zoneId}`}
                  onClick={() => onSelectZone(z.zoneId)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] hover:bg-slate-100 dark:border-indigo-700/40 dark:bg-[#0e1233] dark:hover:bg-indigo-950"
                >
                  <span className="truncate font-semibold">{z.name}</span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px]">
                      {z.activeDevices}/{z.capacity} ({z.occupancyPercent}%)
                    </span>
                    <span className={`h-2.5 w-2.5 rounded-full ${levelBadgeClass(z.level)}`} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Admin Schedule Conflict Resolution, Red Desk Position & Capacity Config Modal */}
      {configOpen && (
        <div
          data-testid="admin-config-modal"
          className="pointer-events-auto fixed inset-x-3 top-24 z-40 mx-auto flex max-h-[82vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white text-xs text-slate-900 shadow-2xl dark:border-cyan-400/45 dark:bg-[#14153f] dark:text-slate-100"
        >
          <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-200 p-4 pb-2.5 dark:border-indigo-700/50">
            <div className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-sky-600 dark:text-cyan-300" />
              <div>
                <h2 className="text-sm font-extrabold">Zephyr Event Schedule, Conflicts &amp; Zone Controls</h2>
                <p className="text-[11px] text-slate-500 dark:text-indigo-200">
                  Changes sync live to Group A (Green), Group B (Red), and Group C (Blue) navigators.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              aria-label="Close configuration"
              className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-indigo-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 pt-3">
            {/* Event Date IST & Enforcement */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-indigo-700/40 dark:bg-[#0e1233]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label htmlFor="admin-event-date" className="block font-bold">
                    Event Date (IST)
                  </label>
                  <p className="text-[10px] text-slate-500 dark:text-indigo-200">
                    When enabled, parents visiting outside this IST date see awaiting-event-date status.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="admin-event-date"
                    type="date"
                    value={draftConfig.eventDate}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({ ...prev, eventDate: e.target.value }))
                    }
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs dark:border-indigo-500/40 dark:bg-[#17194b]"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={draftConfig.enforceEventDate}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({ ...prev, enforceEventDate: e.target.checked }))
                      }
                    />
                    <span>Enforce Date</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Schedule Conflict Flags & Editors */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-extrabold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4" />
                <span>Schedule Ambiguities &amp; Overlaps ({conflicts.filter((c) => !c.confirmed).length} unconfirmed)</span>
              </div>

              {/* Group B 12:00 AM typo vs PM */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 dark:border-amber-500/40 dark:bg-amber-950/35">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">Group B Explorations End (&quot;10:30 - 12:00 am&quot; typo)</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={formatMinutesAsClock(draftConfig.schedules.groupB.explorationEndMinutes)}
                      onChange={(e) => {
                        const m = parseClockToMinutes(e.target.value);
                        if (m !== null) {
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupB: { ...prev.schedules.groupB, explorationEndMinutes: m },
                            },
                          }));
                        }
                      }}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs dark:bg-[#17194b]"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1 font-semibold">
                      <input
                        type="checkbox"
                        checked={draftConfig.schedules.groupB.explorationEndConfirmed}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupB: {
                                ...prev.schedules.groupB,
                                explorationEndConfirmed: e.target.checked,
                              },
                            },
                          }))
                        }
                      />
                      <span>Confirm 12:00 PM</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Group B Mime End Time */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 dark:border-amber-500/40 dark:bg-amber-950/35">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">Group B Mime Show End Time (starts 12:10 PM)</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={formatMinutesAsClock(
                        draftConfig.schedules.groupB.mimeEndMinutes ??
                          draftConfig.schedules.groupB.dispersalStartMinutes,
                      )}
                      onChange={(e) => {
                        const m = parseClockToMinutes(e.target.value);
                        if (m !== null) {
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupB: { ...prev.schedules.groupB, mimeEndMinutes: m },
                            },
                          }));
                        }
                      }}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs dark:bg-[#17194b]"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1 font-semibold">
                      <input
                        type="checkbox"
                        checked={draftConfig.schedules.groupB.mimeEndConfirmed}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupB: {
                                ...prev.schedules.groupB,
                                mimeEndConfirmed: e.target.checked,
                              },
                            },
                          }))
                        }
                      />
                      <span>Confirmed</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Group C Mime End Time + 3:50 Overlap */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 dark:border-amber-500/40 dark:bg-amber-950/35">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">Group C Mime Show End &amp; 3:50 PM Overlap</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="time"
                      value={formatMinutesAsClock(
                        draftConfig.schedules.groupC.mimeEndMinutes ??
                          draftConfig.schedules.groupC.dispersalStartMinutes,
                      )}
                      onChange={(e) => {
                        const m = parseClockToMinutes(e.target.value);
                        if (m !== null) {
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupC: { ...prev.schedules.groupC, mimeEndMinutes: m },
                            },
                          }));
                        }
                      }}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs dark:bg-[#17194b]"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1 font-semibold">
                      <input
                        type="checkbox"
                        checked={draftConfig.schedules.groupC.mimeEndConfirmed}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupC: {
                                ...prev.schedules.groupC,
                                mimeEndConfirmed: e.target.checked,
                              },
                            },
                          }))
                        }
                      />
                      <span>End Confirmed</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1 font-semibold">
                      <input
                        type="checkbox"
                        checked={draftConfig.schedules.groupC.overlapConfirmed}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            schedules: {
                              ...prev.schedules,
                              groupC: {
                                ...prev.schedules.groupC,
                                overlapConfirmed: e.target.checked,
                              },
                            },
                          }))
                        }
                      />
                      <span>Overlap Confirmed</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* Red Registration Desk Walkway Coordinates */}
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 dark:border-rose-500/40 dark:bg-rose-950/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-rose-900 dark:text-rose-200">
                  <MapPin className="h-4 w-4" />
                  <span>
                    Group B Red Desk Coordinates: ({draftConfig.redRegistrationLocal.x.toFixed(1)},{' '}
                    {draftConfig.redRegistrationLocal.z.toFixed(1)})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => nudgeRedDesk(-1.5, 0)}
                    className="cursor-pointer rounded border border-rose-300 bg-white px-2 py-0.5 font-bold text-rose-900 hover:bg-rose-100"
                  >
                    West -1.5m
                  </button>
                  <button
                    type="button"
                    onClick={() => nudgeRedDesk(1.5, 0)}
                    className="cursor-pointer rounded border border-rose-300 bg-white px-2 py-0.5 font-bold text-rose-900 hover:bg-rose-100"
                  >
                    East +1.5m
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        redRegistrationLocal: { ...(WALK_NODES.regRed.local as LocalPoint) },
                      }))
                    }
                    className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Reset
                  </button>
                </div>
              </div>
            </div>

            {/* Timed & Simultaneous Events (Auto-Chain on Arrival) */}
            <div
              data-testid="admin-custom-events-section"
              className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 dark:border-cyan-500/40 dark:bg-[#0e1233]"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-extrabold text-sky-900 dark:text-cyan-200">
                  <Clock className="h-4 w-4 shrink-0" />
                  <span>Simultaneous &amp; Timed Events (Auto-Chain on Arrival)</span>
                </div>
                <span className="text-[10px] font-semibold text-slate-500 dark:text-indigo-200">
                  Overlapping slots advance 1 → 2 → 3 on GPS arrival
                </span>
              </div>

              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
                <select
                  aria-label="Event Group"
                  data-testid="custom-event-group-select"
                  value={newEventGroup}
                  onChange={(e) => setNewEventGroup(e.target.value as 'ALL' | 'A' | 'B' | 'C')}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-2 dark:border-indigo-500/40 dark:bg-[#17194b]"
                >
                  <option value="ALL">All Groups</option>
                  <option value="A">Group A</option>
                  <option value="B">Group B</option>
                  <option value="C">Group C</option>
                </select>
                <select
                  aria-label="Event Venue"
                  data-testid="custom-event-place-select"
                  value={newEventPlaceId}
                  onChange={(e) => setNewEventPlaceId(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-4 dark:border-indigo-500/40 dark:bg-[#17194b]"
                >
                  {CAMPUS_PLACES.filter(
                    (p) =>
                      !p.id.startsWith('spot-registration') &&
                      p.id !== 'spot-dispersal-east' &&
                      p.id !== 'spot-parking',
                  ).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Event Title"
                  data-testid="custom-event-title-input"
                  value={newEventTitle}
                  onChange={(e) => setNewEventTitle(e.target.value)}
                  placeholder="Optional title"
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:col-span-2 dark:border-indigo-500/40 dark:bg-[#17194b]"
                />
                <input
                  type="time"
                  aria-label="Start Time"
                  data-testid="custom-event-start-input"
                  value={newEventStart}
                  onChange={(e) => setNewEventStart(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs sm:col-span-2 dark:border-indigo-500/40 dark:bg-[#17194b]"
                />
                <div className="flex items-center gap-1 sm:col-span-2">
                  <input
                    type="time"
                    aria-label="End Time"
                    data-testid="custom-event-end-input"
                    value={newEventEnd}
                    onChange={(e) => setNewEventEnd(e.target.value)}
                    className="w-full min-w-0 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs dark:border-indigo-500/40 dark:bg-[#17194b]"
                  />
                  <button
                    type="button"
                    data-testid="custom-event-add-btn"
                    onClick={handleAddCustomEvent}
                    aria-label="Add timed event"
                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded bg-sky-600 px-2 py-1 text-xs font-bold text-white hover:bg-sky-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </button>
                </div>
              </div>

              {(draftConfig.customEvents ?? []).length > 0 && (
                <div className="mt-2 space-y-1">
                  {(draftConfig.customEvents ?? []).map((ev) => (
                    <div
                      key={ev.id}
                      data-testid={`custom-event-row-${ev.placeId}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-white px-2.5 py-1 text-[11px] dark:border-indigo-700/40 dark:bg-[#17194b]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-indigo-900 dark:text-cyan-200">
                          {ev.groupId === 'ALL' ? 'ALL' : `Grp ${ev.groupId}`}
                        </span>
                        <span className="truncate font-bold">{ev.title}</span>
                        <span className="shrink-0 text-[10px] text-slate-500 dark:text-indigo-200">
                          {formatMinutesAs12HourClock(ev.startMinutes)}–{formatMinutesAs12HourClock(ev.endMinutes)} IST
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomEvent(ev.id)}
                        aria-label={`Remove ${ev.title}`}
                        className="cursor-pointer rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Zone Capacities */}
            <div>
              <div className="mb-1.5 font-bold">Zone Capacities (Devices per Zone)</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {(traffic?.zones ?? []).map((z) => (
                  <div
                    key={z.zoneId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-indigo-700/40 dark:bg-[#0e1233]"
                  >
                    <span className="truncate font-semibold">{z.name}</span>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={draftConfig.zoneCapacities[z.zoneId] ?? z.capacity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val) && val > 0) {
                          setDraftConfig((prev) => ({
                            ...prev,
                            zoneCapacities: { ...prev.zoneCapacities, [z.zoneId]: Math.round(val) },
                          }));
                        }
                      }}
                      className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-xs dark:bg-[#17194b]"
                    />
                  </div>
                ))}
              </div>
            </div>

          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/90 px-4 py-3 dark:border-indigo-700/50 dark:bg-[#0e1233]">
            {saveNotice && (
              <span className="inline-flex items-center gap-1 font-bold text-green-700 dark:text-emerald-300">
                <Check className="h-3.5 w-3.5" />
                {saveNotice}
              </span>
            )}
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="cursor-pointer rounded-xl border border-slate-300 bg-white px-3 py-2 font-bold text-slate-700 hover:bg-slate-100 dark:border-indigo-600/50 dark:bg-[#17194b] dark:text-indigo-100"
            >
              Close
            </button>
            <button
              type="button"
              data-testid="admin-save-config-btn"
              disabled={savingConfig}
              onClick={() => void handleSave()}
              className="cursor-pointer rounded-xl bg-sky-600 px-4 py-2 font-bold text-white shadow hover:bg-sky-500 disabled:opacity-60"
            >
              {savingConfig ? 'Saving…' : 'Save Configuration'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
