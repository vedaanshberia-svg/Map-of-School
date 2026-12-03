import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Crosshair,
  Navigation,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type { GeolocationStatus, LiveGpsPosition } from '../hooks/useGeolocation';
import {
  PLACE_DISPLAY_NAMES,
  formatMinutesAs12HourClock,
  type GuidedNavigationResult,
} from '../utils/itinerary';
import type { ArrivalEvaluationResult, GroupThemeSpec } from '../utils/navigationEngine';
import type { ComputedCampusRoute } from '../utils/pathfinding';

export interface GuidedItineraryPanelProps {
  groupTheme: GroupThemeSpec;
  istClock12: string;
  istDateIso: string;
  guided: GuidedNavigationResult;
  activeRoute: ComputedCampusRoute | null;
  gpsStatus: GeolocationStatus;
  gpsPosition: LiveGpsPosition | null;
  onCampus: boolean;
  arrivalEval: ArrivalEvaluationResult | null;
  isManualOverride: boolean;
  manualPlaceName: string | null;
  onEnableGps: () => void;
  onResumeAutoGuide: () => void;
  onPreviewStop: (placeId: string) => void;
}

export const GuidedItineraryPanel: React.FC<GuidedItineraryPanelProps> = ({
  groupTheme,
  istClock12,
  istDateIso,
  guided,
  activeRoute,
  gpsStatus,
  gpsPosition,
  onCampus,
  arrivalEval,
  isManualOverride,
  manualPlaceName,
  onEnableGps,
  onResumeAutoGuide,
  onPreviewStop,
}) => {
  const [expanded, setExpanded] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640,
  );

  const badgeColors =
    groupTheme.routeMode === 'red'
      ? {
          border: 'border-red-300 dark:border-red-400/50',
          headerBg: 'bg-red-600 text-white',
          pill: 'bg-red-50 text-red-900 border-red-200 dark:bg-red-950/80 dark:text-red-200 dark:border-red-400/40',
          stepDone: 'text-red-600 dark:text-red-300',
          stepActive: 'border-red-500 bg-red-50 text-red-950 dark:bg-red-950/70 dark:text-red-100',
          btn: 'bg-red-600 hover:bg-red-500 text-white',
        }
      : groupTheme.routeMode === 'blue'
        ? {
            border: 'border-blue-300 dark:border-blue-400/50',
            headerBg: 'bg-blue-600 text-white',
            pill: 'bg-blue-50 text-blue-900 border-blue-200 dark:bg-blue-950/80 dark:text-blue-200 dark:border-blue-400/40',
            stepDone: 'text-blue-600 dark:text-blue-300',
            stepActive: 'border-blue-500 bg-blue-50 text-blue-950 dark:bg-blue-950/70 dark:text-blue-100',
            btn: 'bg-blue-600 hover:bg-blue-500 text-white',
          }
        : {
            border: 'border-green-300 dark:border-emerald-400/50',
            headerBg: 'bg-green-600 text-white',
            pill: 'bg-green-50 text-green-900 border-green-200 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-400/40',
            stepDone: 'text-green-600 dark:text-emerald-300',
            stepActive: 'border-green-500 bg-green-50 text-green-950 dark:bg-emerald-950/70 dark:text-emerald-100',
            btn: 'bg-green-600 hover:bg-green-500 text-white',
          };

  const holdUntilStr =
    guided.holdUntilMinutes !== null ? formatMinutesAs12HourClock(guided.holdUntilMinutes) : null;

  return (
    <aside
      data-testid="guided-itinerary-panel"
      data-guided-phase={guided.phase}
      data-guided-target={guided.targetPlaceId ?? ''}
      aria-label="Live Guided Schedule"
      className={`pointer-events-auto fixed bottom-14 left-2.5 z-20 w-[min(395px,calc(100vw-1.25rem))] rounded-xl border ${badgeColors.border} bg-white/95 text-slate-900 shadow-2xl sm:bottom-4 sm:left-4 dark:bg-[#14153f]/95 dark:text-slate-100`}
    >
      {/* Group Banner Header */}
      <div className={`flex items-center justify-between gap-2 rounded-t-[11px] px-3 py-2 ${badgeColors.headerBg}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-extrabold tracking-tight">
            <Navigation className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{groupTheme.label}</span>
          </div>
          <p className="truncate text-[10px] font-medium text-white/90">
            {groupTheme.gradeLabel} · {istClock12} IST ({istDateIso})
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-label={expanded ? 'Minimize guided schedule' : 'Expand guided schedule'}
          className="cursor-pointer rounded-md bg-white/15 p-1 text-white transition-colors hover:bg-white/25"
        >
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>
      </div>

      {/* Slim Compact Strip when collapsed */}
      {!expanded && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="min-w-0 flex-1 cursor-pointer text-left"
          >
            <span className="block truncate font-bold text-slate-900 dark:text-white">
              {guided.headline}
            </span>
          </button>
          {(!gpsPosition || gpsStatus === 'idle' || gpsStatus === 'denied') && (
            <button
              type="button"
              data-testid="enable-gps-btn"
              onClick={onEnableGps}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-500"
            >
              <Crosshair className="h-3 w-3" />
              <span>{gpsStatus === 'prompting' ? 'Locating…' : 'Enable GPS'}</span>
            </button>
          )}
        </div>
      )}

      {/* Body */}
      {expanded && (
        <div className="max-h-[46vh] space-y-2.5 overflow-y-auto p-3 text-xs">
          {/* GPS Enable Action when idle/denied/no fix yet */}
          {(!gpsPosition || gpsStatus === 'idle' || gpsStatus === 'denied') && (
            <div
              data-testid="enable-gps-banner"
              className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-950 dark:border-amber-400/50 dark:bg-amber-950/70 dark:text-amber-100"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Compass className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <span className="font-semibold">
                  {gpsStatus === 'denied'
                    ? 'Location blocked in browser settings'
                    : 'Enable device GPS to track & auto-advance'}
                </span>
              </div>
              <button
                type="button"
                data-testid="enable-gps-btn"
                onClick={onEnableGps}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-500"
              >
                <Crosshair className="h-3 w-3" />
                <span>{gpsStatus === 'prompting' ? 'Locating…' : 'Enable GPS'}</span>
              </button>
            </div>
          )}

          {/* GPS Accuracy Warning when near a venue with >3m error */}
          {arrivalEval?.gpsQualityBlocked && (
            <div
              data-testid="gps-accuracy-warning"
              className="flex items-start gap-2 rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-2 text-[11px] text-orange-950 dark:border-orange-400/50 dark:bg-orange-950/70 dark:text-orange-100"
            >
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-300" />
              <span>
                {arrivalEval.reason === 'non-gps-source'
                  ? 'Using network approximation — enable outdoor device GPS (≤3m) to confirm arrival.'
                  : `GPS accuracy is ±${arrivalEval.accuracyMeters.toFixed(1)}m — need ≤3.0m open-sky GPS lock to confirm arrival.`}
              </span>
            </div>
          )}

          {/* Manual Search/Preview Override Banner */}
          {isManualOverride && manualPlaceName && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] dark:border-indigo-500/40 dark:bg-[#0e1233]">
              <span className="truncate font-semibold text-slate-700 dark:text-indigo-100">
                Previewing route to {manualPlaceName}
              </span>
              <button
                type="button"
                data-testid="resume-auto-guide-btn"
                onClick={onResumeAutoGuide}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[10px] font-bold ${badgeColors.btn}`}
              >
                <RotateCcw className="h-3 w-3" />
                <span>Resume Auto Guide</span>
              </button>
            </div>
          )}

          {/* Primary Active Target Card */}
          <div className={`rounded-lg border p-2.5 ${badgeColors.pill}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[10px] font-bold tracking-wider uppercase opacity-80">
                  {guided.holdAtTarget && holdUntilStr
                    ? `Holding at Venue until ${holdUntilStr}`
                    : guided.isMultiEventWindow
                      ? 'Simultaneous Window · Auto-Chain on Arrival'
                      : guided.phase === 'registration'
                        ? 'Step 1 · Required Check-In'
                        : guided.phase === 'dispersal'
                          ? 'Dispersal Guidance'
                          : 'Current Scheduled Target'}
                </div>
                <h2 className="mt-0.5 text-sm font-extrabold">{guided.headline}</h2>
              </div>
              {activeRoute && !isManualOverride && (
                <span className="shrink-0 rounded-md bg-white/80 px-2 py-0.5 text-[10px] font-bold text-slate-900 dark:bg-black/30 dark:text-white">
                  {Math.round(activeRoute.totalMeters)} m · ~{activeRoute.estimatedWalkMinutes} min
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] leading-snug opacity-90">{guided.detail}</p>
            {!onCampus && gpsPosition && (
              <p className="mt-1.5 flex items-center gap-1 text-[10px] font-semibold">
                <Clock className="h-3 w-3 shrink-0" />
                <span>
                  Outside campus — full {groupTheme.routeMode} campus walkway network &amp; route preview active.
                </span>
              </p>
            )}
          </div>

          {/* Unresolved Admin Schedule Conflict Notice */}
          {guided.unresolvedConflicts.length > 0 && (
            <div
              data-testid="group-schedule-conflict-note"
              className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] text-amber-950 dark:border-amber-400/40 dark:bg-amber-950/60 dark:text-amber-100"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
              <div>
                <span className="font-bold">Schedule Notice: </span>
                <span>{guided.unresolvedConflicts[0].title}</span>
              </div>
            </div>
          )}

          {/* Custom Simultaneous Event Queue (shown when Admin timed events overlap in real time) */}
          {guided.concurrentQueue.length > 0 &&
            (guided.concurrentQueue.length !== guided.explorationSequence.length ||
              guided.concurrentQueue.some((item, i) => item.placeId !== guided.explorationSequence[i])) && (
              <div data-testid="concurrent-events-queue">
                <div className="mb-1 flex items-center justify-between text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-indigo-200">
                  <span>
                    Active Events Now ({guided.concurrentQueue.filter((q) => q.completed).length}/
                    {guided.concurrentQueue.length})
                  </span>
                  <span>Auto-next on arrival</span>
                </div>
                <div className="space-y-1">
                  {guided.concurrentQueue.map((item, idx) => {
                    const isCurrent = idx === guided.activeStepIndex && !item.completed;
                    return (
                      <button
                        key={`${item.placeId}-${idx}`}
                        type="button"
                        onClick={() => onPreviewStop(item.placeId)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1 text-left text-[11px] font-semibold transition-colors ${
                          isCurrent
                            ? badgeColors.stepActive
                            : item.completed
                              ? 'border-slate-200 bg-slate-50 text-slate-500 line-through dark:border-indigo-800/60 dark:bg-[#0e1233] dark:text-indigo-300/70'
                              : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-indigo-700/40 dark:bg-[#191b4c] dark:text-slate-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {item.completed ? (
                            <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${badgeColors.stepDone}`} />
                          ) : (
                            <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current text-[9px] font-bold">
                              {idx + 1}
                            </span>
                          )}
                          <span className="truncate">{item.title}</span>
                        </span>
                        <span className="shrink-0 text-[10px] opacity-75">
                          Ends {formatMinutesAs12HourClock(item.endMinutes)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

          {/* Ordered 6-Stop Exploration Checklist */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-indigo-200">
              <span>
                Group {groupTheme.groupId} Explorations ({guided.completedExplorationIds.length}/
                {guided.explorationSequence.length})
              </span>
              {gpsPosition?.rawAccuracy !== undefined && (
                <span>GPS ±{gpsPosition.rawAccuracy.toFixed(1)}m</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {guided.explorationSequence.map((stopId, idx) => {
                const done = guided.completedExplorationIds.includes(stopId);
                const isCurrent = guided.phase === 'exploration' && guided.targetPlaceId === stopId;
                const label = (PLACE_DISPLAY_NAMES[stopId] ?? stopId).replace(/\s*\([^)]*\)/, '');
                return (
                  <button
                    key={stopId}
                    type="button"
                    onClick={() => onPreviewStop(stopId)}
                    className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[11px] font-semibold transition-colors ${
                      isCurrent
                        ? badgeColors.stepActive
                        : done
                          ? 'border-slate-200 bg-slate-50 text-slate-500 line-through dark:border-indigo-800/60 dark:bg-[#0e1233] dark:text-indigo-300/70'
                          : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-indigo-700/40 dark:bg-[#191b4c] dark:text-slate-100'
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${badgeColors.stepDone}`} />
                    ) : (
                      <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current text-[9px] font-bold">
                        {idx + 1}
                      </span>
                    )}
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
