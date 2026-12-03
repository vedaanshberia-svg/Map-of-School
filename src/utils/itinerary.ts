import { WALK_NODES, type LocalPoint } from '../data/campusGeometry';
import type { GroupId } from './navigationEngine';

export const IST_TIMEZONE = 'Asia/Kolkata';

export interface IstClockParts {
  dateIso: string; // YYYY-MM-DD in IST
  minutesSinceMidnight: number;
  clock24: string;
  clock12: string;
}

export function getIstClockParts(ms: number = Date.now()): IstClockParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const year = map.year || '2026';
  const month = map.month || '01';
  const day = map.day || '01';
  const hour = Number(map.hour ?? 0) % 24;
  const minute = Number(map.minute ?? 0) % 60;
  const totalMinutes = hour * 60 + minute;

  return {
    dateIso: `${year}-${month}-${day}`,
    minutesSinceMidnight: totalMinutes,
    clock24: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    clock12: formatMinutesAs12HourClock(totalMinutes),
  };
}

export function getMinutesFromTimestamp(ms: number): number {
  return getIstClockParts(ms).minutesSinceMidnight;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatMinutesAs12HourClock(totalMinutes: number): string {
  const clamped = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function parseClockToMinutes(clock: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export type ScheduleConflictCode =
  | 'GROUP_B_AM_PM_TYPO'
  | 'GROUP_B_MIME_MISSING_END_TIME'
  | 'GROUP_C_MIME_MISSING_END_TIME'
  | 'GROUP_C_MIME_DISPERSAL_OVERLAP';

export interface ScheduleConflictFlag {
  code: ScheduleConflictCode;
  groupId: 'B' | 'C';
  title: string;
  description: string;
  confirmed: boolean;
}

export interface GroupScheduleOverrides {
  groupA: {
    reportingMinutes: number; // 09:20 -> 560
    mimeStartMinutes: number; // 09:30 -> 570
    mimeEndMinutes: number; // 09:40 -> 580
    explorationStartMinutes: number; // 09:40 -> 580
    explorationEndMinutes: number; // 11:10 -> 670
    seatedByMinutes: number; // 11:15 -> 675
    stageStartMinutes: number; // 11:20 -> 680
    stageEndMinutes: number; // 12:00 -> 720
    dispersalStartMinutes: number; // 12:05 -> 725
    dispersalEndMinutes: number; // 12:15 -> 735
  };
  groupB: {
    reportingMinutes: number; // 09:30 -> 570
    seatedByMinutes: number; // 09:40 -> 580
    stageStartMinutes: number; // 09:45 -> 585
    stageEndMinutes: number; // 10:30 -> 630
    explorationStartMinutes: number; // 10:30 -> 630
    explorationEndMinutes: number; // Official table typo says "10:30 - 12:00 am"; tentative 12:00 PM (720) pending Admin confirm
    explorationEndConfirmed: boolean;
    mimeStartMinutes: number; // 12:10 -> 730
    mimeEndMinutes: number | null; // Missing end time in source table; tentative null -> resolves to dispersal
    mimeEndConfirmed: boolean;
    dispersalStartMinutes: number; // 12:20 -> 740
    dispersalEndMinutes: number; // 12:30 -> 750
  };
  groupC: {
    reportingMinutes: number; // 13:15 -> 795
    seatedByMinutes: number; // 13:25 -> 805
    stageStartMinutes: number; // 13:30 -> 810
    stageEndMinutes: number; // 14:15 -> 855
    explorationStartMinutes: number; // 14:15 -> 855
    explorationEndMinutes: number; // 15:45 -> 945
    mimeStartMinutes: number; // 15:50 -> 950
    mimeEndMinutes: number | null; // Missing end time in source table + overlaps dispersal 15:50-16:00
    mimeEndConfirmed: boolean;
    dispersalStartMinutes: number; // 15:50 -> 950
    dispersalEndMinutes: number; // 16:00 -> 960
    overlapConfirmed: boolean;
  };
}

export interface TimedCampusEvent {
  id: string;
  groupId: GroupId | 'ALL';
  placeId: string;
  title: string;
  startMinutes: number;
  endMinutes: number;
}

export interface AdminCampusConfig {
  eventDate: string; // YYYY-MM-DD in IST
  enforceEventDate: boolean; // When true, shows awaiting-event-date status outside eventDate
  redRegistrationLocal: LocalPoint;
  schedules: GroupScheduleOverrides;
  zoneCapacities: Record<string, number>;
  customEvents?: TimedCampusEvent[];
  updatedAt: number;
}

export const GROUP_EXPLORATION_SEQUENCES: Record<GroupId, readonly string[]> = {
  A: [
    'spot-art-gallery',
    'spot-thrift-store',
    'spot-live-music',
    'spot-simulation',
    'spot-puppet-show',
    'spot-food-stalls',
  ],
  B: [
    'spot-live-music',
    'spot-simulation',
    'spot-puppet-show',
    'spot-food-stalls',
    'spot-thrift-store',
    'spot-art-gallery',
  ],
  C: [
    'spot-live-music',
    'spot-simulation',
    'spot-puppet-show',
    'spot-food-stalls',
    'spot-thrift-store',
    'spot-art-gallery',
  ],
};

// Backward-compatible constant alias
export const MAIN_TOUR_SEQUENCE = GROUP_EXPLORATION_SEQUENCES.A;

export function createDefaultAdminConfig(todayIstIso: string = getIstClockParts().dateIso): AdminCampusConfig {
  return {
    eventDate: todayIstIso,
    enforceEventDate: false,
    redRegistrationLocal: { ...WALK_NODES.regRed.local },
    schedules: {
      groupA: {
        reportingMinutes: 9 * 60 + 20,
        mimeStartMinutes: 9 * 60 + 30,
        mimeEndMinutes: 9 * 60 + 40,
        explorationStartMinutes: 9 * 60 + 40,
        explorationEndMinutes: 11 * 60 + 10,
        seatedByMinutes: 11 * 60 + 15,
        stageStartMinutes: 11 * 60 + 20,
        stageEndMinutes: 12 * 60,
        dispersalStartMinutes: 12 * 60 + 5,
        dispersalEndMinutes: 12 * 60 + 15,
      },
      groupB: {
        reportingMinutes: 9 * 60 + 30,
        seatedByMinutes: 9 * 60 + 40,
        stageStartMinutes: 9 * 60 + 45,
        stageEndMinutes: 10 * 60 + 30,
        explorationStartMinutes: 10 * 60 + 30,
        explorationEndMinutes: 12 * 60,
        explorationEndConfirmed: false,
        mimeStartMinutes: 12 * 60 + 10,
        mimeEndMinutes: null,
        mimeEndConfirmed: false,
        dispersalStartMinutes: 12 * 60 + 20,
        dispersalEndMinutes: 12 * 60 + 30,
      },
      groupC: {
        reportingMinutes: 13 * 60 + 15,
        seatedByMinutes: 13 * 60 + 25,
        stageStartMinutes: 13 * 60 + 30,
        stageEndMinutes: 14 * 60 + 15,
        explorationStartMinutes: 14 * 60 + 15,
        explorationEndMinutes: 15 * 60 + 45,
        mimeStartMinutes: 15 * 60 + 50,
        mimeEndMinutes: null,
        mimeEndConfirmed: false,
        dispersalStartMinutes: 15 * 60 + 50,
        dispersalEndMinutes: 16 * 60,
        overlapConfirmed: false,
      },
    },
    zoneCapacities: {},
    customEvents: [],
    updatedAt: Date.now(),
  };
}

export function getScheduleConflicts(config: AdminCampusConfig, groupId?: GroupId): ScheduleConflictFlag[] {
  const flags: ScheduleConflictFlag[] = [
    {
      code: 'GROUP_B_AM_PM_TYPO',
      groupId: 'B',
      title: 'Group B Exploration End Time ("10:30 - 12:00 am")',
      description:
        'Official schedule table lists "10:30 - 12:00 am" instead of 12:00 PM. Currently using 12:00 PM (tentative) until confirmed by Admin.',
      confirmed: config.schedules.groupB.explorationEndConfirmed,
    },
    {
      code: 'GROUP_B_MIME_MISSING_END_TIME',
      groupId: 'B',
      title: 'Group B Mime Show Missing End Time (12:10 PM)',
      description:
        'Official table lists start time 12:10 PM without an end time before 12:20–12:30 PM dispersal. Set or confirm Mime Show end time in Admin Controls.',
      confirmed: config.schedules.groupB.mimeEndConfirmed,
    },
    {
      code: 'GROUP_C_MIME_MISSING_END_TIME',
      groupId: 'C',
      title: 'Group C Mime Show Missing End Time (3:50 PM)',
      description:
        'Official table lists start time 3:50 PM without an explicit end time. Set or confirm end time in Admin Controls.',
      confirmed: config.schedules.groupC.mimeEndConfirmed,
    },
    {
      code: 'GROUP_C_MIME_DISPERSAL_OVERLAP',
      groupId: 'C',
      title: 'Group C Mime Show & Dispersal Overlap (3:50 PM)',
      description:
        'Official table lists both Mime Show (3:50 PM) and Dispersal & cars cleared (3:50–4:00 PM) starting at 3:50 PM. Confirm transition rule in Admin Controls.',
      confirmed: config.schedules.groupC.overlapConfirmed,
    },
  ];
  return groupId ? flags.filter((f) => f.groupId === groupId) : flags;
}

export type GuidedNavigationPhase =
  | 'awaiting-event-date'
  | 'registration'
  | 'mime-show'
  | 'mime-show-hold'
  | 'stage-show'
  | 'stage-show-hold'
  | 'exploration'
  | 'dispersal'
  | 'concluded';

export interface GuidedNavigationInput {
  groupId: GroupId;
  nowMinutes: number;
  nowDateIst?: string;
  registered: boolean;
  arrivedPlaceIds: readonly string[];
  config?: AdminCampusConfig;
  atDispersalArea?: boolean;
}

export interface GuidedNavigationResult {
  groupId: GroupId;
  phase: GuidedNavigationPhase;
  targetPlaceId: string | null;
  targetLabel: string;
  headline: string;
  detail: string;
  holdAtTarget: boolean;
  holdUntilMinutes: number | null;
  explorationSequence: readonly string[];
  completedExplorationIds: string[];
  activeStepIndex: number;
  isMultiEventWindow: boolean;
  concurrentQueue: Array<{
    placeId: string;
    title: string;
    endMinutes: number;
    completed: boolean;
  }>;
  unresolvedConflicts: ScheduleConflictFlag[];
}

export function isSimulationVisited(arrivedPlaceIds: readonly string[]): boolean {
  return (
    arrivedPlaceIds.includes('spot-simulation') ||
    arrivedPlaceIds.includes('spot-simulation-pathway')
  );
}

function isStopVisited(placeId: string, arrivedPlaceIds: readonly string[]): boolean {
  if (placeId === 'spot-simulation') return isSimulationVisited(arrivedPlaceIds);
  return arrivedPlaceIds.includes(placeId);
}

export const PLACE_DISPLAY_NAMES: Record<string, string> = {
  'spot-registration-desk': 'Registration Desk (Yoga Pavilion)',
  'spot-registration-desk-red': 'Registration Desk (Red Walkway)',
  'spot-ensemble': 'Mime Show (Football Field)',
  'spot-stageshow': 'Stage Show Hall',
  'spot-art-gallery': 'Art Walk (Art Gallery Walk)',
  'spot-thrift-store': 'Thrift Store (Basketball Court)',
  'spot-live-music': 'Live Music (Gray Plaza)',
  'spot-simulation': 'Simulation Area',
  'spot-simulation-pathway': 'Simulation Area (Block Pathway)',
  'spot-puppet-show': 'Puppet Show (Old Block Dais)',
  'spot-food-stalls': 'Food Court (Old Block Stalls)',
  'spot-dispersal-east': 'Dispersal Area (Main Gate Entry)',
  'spot-parking': 'Red Entry & Dispersal',
  gate: 'Main Gate Exit',
};

export function computeGroupGuidedNavigation(
  input: GuidedNavigationInput,
): GuidedNavigationResult {
  const {
    groupId,
    nowMinutes,
    nowDateIst,
    registered,
    arrivedPlaceIds,
    atDispersalArea = false,
  } = input;
  const config = input.config ?? createDefaultAdminConfig(nowDateIst);
  const explorationSequence = GROUP_EXPLORATION_SEQUENCES[groupId];
  const completedExplorationIds = explorationSequence.filter((id) =>
    isStopVisited(id, arrivedPlaceIds),
  );
  const unresolvedConflicts = getScheduleConflicts(config, groupId).filter((c) => !c.confirmed);

  const regPlaceId =
    groupId === 'B' ? 'spot-registration-desk-red' : 'spot-registration-desk';

  const emptyQueue: GuidedNavigationResult['concurrentQueue'] = [];

  if (config.enforceEventDate && nowDateIst && nowDateIst !== config.eventDate) {
    return {
      groupId,
      phase: 'awaiting-event-date',
      targetPlaceId: null,
      targetLabel: 'Scheduled Event Date Pending',
      headline: `Scheduled for ${config.eventDate} (IST)`,
      detail: `Today is ${nowDateIst} IST. Guided event routes activate automatically on ${config.eventDate}.`,
      holdAtTarget: false,
      holdUntilMinutes: null,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Evaluate any custom simultaneous or standalone timed events configured for this group in real time
  const activeCustomEvents = (config.customEvents ?? [])
    .filter(
      (ev) =>
        (ev.groupId === groupId || ev.groupId === 'ALL') &&
        ev.startMinutes <= nowMinutes &&
        nowMinutes < ev.endMinutes,
    )
    .sort((a, b) => a.endMinutes - b.endMinutes || a.startMinutes - b.startMinutes);

  if (registered && activeCustomEvents.length > 0) {
    const queue = activeCustomEvents.map((ev) => ({
      placeId: ev.placeId,
      title: ev.title || PLACE_DISPLAY_NAMES[ev.placeId] || ev.placeId,
      endMinutes: ev.endMinutes,
      completed: isStopVisited(ev.placeId, arrivedPlaceIds),
    }));
    const isMulti = queue.length > 1;
    const nextIdx = queue.findIndex((item) => !item.completed);
    if (isMulti && nextIdx >= 0) {
      const target = queue[nextIdx];
      return {
        groupId,
        phase: 'exploration',
        targetPlaceId: target.placeId,
        targetLabel: PLACE_DISPLAY_NAMES[target.placeId] ?? target.title,
        headline: `Event ${nextIdx + 1} of ${queue.length}: ${target.title}`,
        detail: `${queue.length} simultaneous events active now. Reaching ${target.title} automatically switches the route to Event ${Math.min(nextIdx + 2, queue.length)}.`,
        holdAtTarget: false,
        holdUntilMinutes: target.endMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: nextIdx,
        isMultiEventWindow: true,
        concurrentQueue: queue,
        unresolvedConflicts,
      };
    }
    if (!isMulti) {
      const only = queue[0];
      return {
        groupId,
        phase: only.completed ? 'stage-show-hold' : 'stage-show',
        targetPlaceId: only.placeId,
        targetLabel: PLACE_DISPLAY_NAMES[only.placeId] ?? only.title,
        headline: only.completed
          ? `At ${only.title} · Hold until ${formatMinutesAs12HourClock(only.endMinutes)} IST`
          : `Proceed to ${only.title} (Ends ${formatMinutesAs12HourClock(only.endMinutes)} IST)`,
        detail: only.completed
          ? `Arrival confirmed. Route stays locked here until ${formatMinutesAs12HourClock(only.endMinutes)} IST.`
          : `Single active event (${formatMinutesAs12HourClock(activeCustomEvents[0].startMinutes)}–${formatMinutesAs12HourClock(only.endMinutes)} IST).`,
        holdAtTarget: only.completed,
        holdUntilMinutes: only.endMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: 0,
        isMultiEventWindow: false,
        concurrentQueue: queue,
        unresolvedConflicts,
      };
    }
  }

  // Group A Schedule Logic (IST)
  if (groupId === 'A') {
    const s = config.schedules.groupA;
    // Past dispersal window (after 12:15 PM) -> concluded
    if (nowMinutes >= s.dispersalEndMinutes + 15) {
      return {
        groupId,
        phase: 'concluded',
        targetPlaceId: null,
        targetLabel: 'Session Concluded',
        headline: 'Group A Program Concluded',
        detail: `Group A schedule concluded after ${formatMinutesAs12HourClock(s.dispersalEndMinutes)} IST.`,
        holdAtTarget: false,
        holdUntilMinutes: null,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Priority 1: Always route unregistered visitors on campus to Group A Yoga Pavilion Registration Desk
    if (!registered) {
      return {
        groupId,
        phase: 'registration',
        targetPlaceId: regPlaceId,
        targetLabel: PLACE_DISPLAY_NAMES[regPlaceId],
        headline: 'Head to Yoga Pavilion Registration Desk',
        detail:
          'Complete GPS arrival within 3m accuracy at the Yoga Pavilion Registration Desk to unlock live timed guidance.',
        holdAtTarget: false,
        holdUntilMinutes: null,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Dispersal phase (12:00 end of Stage Show / 12:05–12:15 dispersal) -> East Main Gate Forecourt Dispersal Area (same entry point as Green)
    if (nowMinutes >= s.stageEndMinutes) {
      const arrivedAtDispersal = atDispersalArea || arrivedPlaceIds.includes('spot-dispersal-east');
      return {
        groupId,
        phase: 'dispersal',
        targetPlaceId: 'spot-dispersal-east',
        targetLabel: PLACE_DISPLAY_NAMES['spot-dispersal-east'],
        headline: arrivedAtDispersal
          ? 'At Main Gate Dispersal Area'
          : 'Proceed to Dispersal Area (Main Gate Entry)',
        detail: `Stage Show ended at ${formatMinutesAs12HourClock(s.stageEndMinutes)} IST. Dispersal & cars cleared ${formatMinutesAs12HourClock(s.dispersalStartMinutes)}–${formatMinutesAs12HourClock(s.dispersalEndMinutes)} at the Main Gate Forecourt.`,
        holdAtTarget: arrivedAtDispersal,
        holdUntilMinutes: s.dispersalEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Stage Show window: activates at 11:10 cutoff (5+ min before 11:20 show & seated by 11:15) until 12:00
    if (nowMinutes >= s.explorationEndMinutes) {
      const atStage = arrivedPlaceIds.includes('spot-stageshow');
      return {
        groupId,
        phase: atStage ? 'stage-show-hold' : 'stage-show',
        targetPlaceId: 'spot-stageshow',
        targetLabel: PLACE_DISPLAY_NAMES['spot-stageshow'],
        headline: atStage
          ? `At Stage Show · Hold until ${formatMinutesAs12HourClock(s.stageEndMinutes)} IST`
          : `Proceed to Stage Show (Seated by ${formatMinutesAs12HourClock(s.seatedByMinutes)})`,
        detail: atStage
          ? `Arrival confirmed. Route stays locked at Stage Show until ${formatMinutesAs12HourClock(s.stageEndMinutes)} IST.`
          : `Stage Show runs ${formatMinutesAs12HourClock(s.stageStartMinutes)}–${formatMinutesAs12HourClock(s.stageEndMinutes)} IST.`,
        holdAtTarget: atStage,
        holdUntilMinutes: s.stageEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Mime Show window: early arrivals or active show until 09:40 end (activates 5 min before 09:30, also holds early arrivals until 09:40)
    if (nowMinutes < s.mimeEndMinutes) {
      const atMime = arrivedPlaceIds.includes('spot-ensemble');
      const withinPreLead = nowMinutes >= s.mimeStartMinutes - 5;
      return {
        groupId,
        phase: atMime ? 'mime-show-hold' : 'mime-show',
        targetPlaceId: 'spot-ensemble',
        targetLabel: PLACE_DISPLAY_NAMES['spot-ensemble'],
        headline: atMime
          ? `At Mime Show · Hold until ${formatMinutesAs12HourClock(s.mimeEndMinutes)} IST`
          : withinPreLead
            ? `Mime Show Starting Soon (${formatMinutesAs12HourClock(s.mimeStartMinutes)})`
            : `Proceed to Mime Show (${formatMinutesAs12HourClock(s.mimeStartMinutes)}–${formatMinutesAs12HourClock(s.mimeEndMinutes)})`,
        detail: atMime
          ? `Arrival confirmed. Navigation will advance to Explorations when Mime Show ends at ${formatMinutesAs12HourClock(s.mimeEndMinutes)} IST.`
          : 'Follow the green route to the Football Field Main Stage.',
        holdAtTarget: atMime,
        holdUntilMinutes: s.mimeEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Explorations (09:40 - 11:10): Art Walk -> Thrift -> Live Music -> Simulation -> Puppet Show -> Food Court
    const exploreQueue = explorationSequence.map((id) => ({
      placeId: id,
      title: PLACE_DISPLAY_NAMES[id] ?? id,
      endMinutes: s.explorationEndMinutes,
      completed: isStopVisited(id, arrivedPlaceIds),
    }));
    const nextIdx = explorationSequence.findIndex((id) => !isStopVisited(id, arrivedPlaceIds));
    if (nextIdx >= 0) {
      const targetId = explorationSequence[nextIdx];
      return {
        groupId,
        phase: 'exploration',
        targetPlaceId: targetId,
        targetLabel: PLACE_DISPLAY_NAMES[targetId] ?? targetId,
        headline: `Exploration Stop ${nextIdx + 1} of ${explorationSequence.length}: ${PLACE_DISPLAY_NAMES[targetId]}`,
        detail: `Concurrent Explorations active (${formatMinutesAs12HourClock(s.explorationStartMinutes)}–${formatMinutesAs12HourClock(s.explorationEndMinutes)} IST). Reaching Stop ${nextIdx + 1} automatically routes to the next venue.`,
        holdAtTarget: false,
        holdUntilMinutes: s.explorationEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: nextIdx,
        isMultiEventWindow: true,
        concurrentQueue: exploreQueue,
        unresolvedConflicts,
      };
    }

    // All 6 exploration venues completed before 11:10 -> wait at Stage Show for 11:20 show
    const atStageEarly = arrivedPlaceIds.includes('spot-stageshow');
    return {
      groupId,
      phase: atStageEarly ? 'stage-show-hold' : 'stage-show',
      targetPlaceId: 'spot-stageshow',
      targetLabel: PLACE_DISPLAY_NAMES['spot-stageshow'],
      headline: `All Explorations Done · Head to Stage Show`,
      detail: `Be seated by ${formatMinutesAs12HourClock(s.seatedByMinutes)} IST for the ${formatMinutesAs12HourClock(s.stageStartMinutes)} Stage Show.`,
      holdAtTarget: atStageEarly,
      holdUntilMinutes: s.stageEndMinutes,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: explorationSequence.length - 1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Group B Schedule Logic (IST)
  if (groupId === 'B') {
    const s = config.schedules.groupB;
    if (nowMinutes >= s.dispersalEndMinutes + 15) {
      return {
        groupId,
        phase: 'concluded',
        targetPlaceId: null,
        targetLabel: 'Session Concluded',
        headline: 'Group B Program Concluded',
        detail: `Group B schedule concluded after ${formatMinutesAs12HourClock(s.dispersalEndMinutes)} IST.`,
        holdAtTarget: false,
        holdUntilMinutes: null,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    if (!registered) {
      return {
        groupId,
        phase: 'registration',
        targetPlaceId: regPlaceId,
        targetLabel: PLACE_DISPLAY_NAMES[regPlaceId],
        headline: 'Head to Group B Red Registration Desk',
        detail:
          'Enter from the South Driveway Red Entry and check in at the Red Registration Desk in front of the Simulation Area (GPS ≤ 3m).',
        holdAtTarget: false,
        holdUntilMinutes: null,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    const effectiveMimeEnd = s.mimeEndMinutes ?? s.dispersalStartMinutes;

    // Dispersal (12:20 - 12:30 PM) or post Mime end -> South Entry & Dispersal Bay (spot-parking)
    if (nowMinutes >= Math.max(s.dispersalStartMinutes, effectiveMimeEnd)) {
      const arrivedAtRedDispersal = atDispersalArea || arrivedPlaceIds.includes('spot-parking');
      return {
        groupId,
        phase: 'dispersal',
        targetPlaceId: 'spot-parking',
        targetLabel: PLACE_DISPLAY_NAMES['spot-parking'],
        headline: arrivedAtRedDispersal
          ? 'At South Entry & Dispersal Bay'
          : 'Proceed to Red Entry & Dispersal Area',
        detail: `Dispersal & cars cleared ${formatMinutesAs12HourClock(s.dispersalStartMinutes)}–${formatMinutesAs12HourClock(s.dispersalEndMinutes)} IST along the South Driveway.`,
        holdAtTarget: arrivedAtRedDispersal,
        holdUntilMinutes: s.dispersalEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Mime Show priority window: activates 5 min before 12:10 PM (12:05 PM) OR once 12:00 PM exploration ends
    const mimeActivationMinutes = Math.min(s.mimeStartMinutes - 5, s.explorationEndMinutes);
    if (nowMinutes >= mimeActivationMinutes) {
      const atMime = arrivedPlaceIds.includes('spot-ensemble');
      const endLabel = s.mimeEndMinutes
        ? `${formatMinutesAs12HourClock(s.mimeEndMinutes)} IST`
        : `${formatMinutesAs12HourClock(s.dispersalStartMinutes)} dispersal`;
      return {
        groupId,
        phase: atMime ? 'mime-show-hold' : 'mime-show',
        targetPlaceId: 'spot-ensemble',
        targetLabel: PLACE_DISPLAY_NAMES['spot-ensemble'],
        headline: atMime
          ? `At Mime Show · Hold until ${endLabel}`
          : `Proceed to Mime Show (${formatMinutesAs12HourClock(s.mimeStartMinutes)} IST)`,
        detail: s.mimeEndConfirmed
          ? `Mime Show starts ${formatMinutesAs12HourClock(s.mimeStartMinutes)} IST.`
          : 'Mime Show starts at 12:10 PM IST (end time pending Admin confirmation).',
        holdAtTarget: atMime,
        holdUntilMinutes: effectiveMimeEnd,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Early reporting + Stage Show (09:45 - 10:30 AM, seated by 09:40 AM)
    if (nowMinutes < s.stageEndMinutes) {
      const atStage = arrivedPlaceIds.includes('spot-stageshow');
      return {
        groupId,
        phase: atStage ? 'stage-show-hold' : 'stage-show',
        targetPlaceId: 'spot-stageshow',
        targetLabel: PLACE_DISPLAY_NAMES['spot-stageshow'],
        headline: atStage
          ? `At Stage Show · Hold until ${formatMinutesAs12HourClock(s.stageEndMinutes)} IST`
          : `Proceed to Stage Show (Seated by ${formatMinutesAs12HourClock(s.seatedByMinutes)})`,
        detail: `Group B Stage Show runs ${formatMinutesAs12HourClock(s.stageStartMinutes)}–${formatMinutesAs12HourClock(s.stageEndMinutes)} IST.`,
        holdAtTarget: atStage,
        holdUntilMinutes: s.stageEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: -1,
        isMultiEventWindow: false,
        concurrentQueue: emptyQueue,
        unresolvedConflicts,
      };
    }

    // Explorations (10:30 - 12:00 PM tentative): Live Music -> Simulation -> Puppet Show -> Food Court -> Thrift -> Art Walk
    const exploreQueueB = explorationSequence.map((id) => ({
      placeId: id,
      title: PLACE_DISPLAY_NAMES[id] ?? id,
      endMinutes: s.explorationEndMinutes,
      completed: isStopVisited(id, arrivedPlaceIds),
    }));
    const nextIdx = explorationSequence.findIndex((id) => !isStopVisited(id, arrivedPlaceIds));
    if (nextIdx >= 0) {
      const targetId = explorationSequence[nextIdx];
      return {
        groupId,
        phase: 'exploration',
        targetPlaceId: targetId,
        targetLabel: PLACE_DISPLAY_NAMES[targetId] ?? targetId,
        headline: `Exploration Stop ${nextIdx + 1} of ${explorationSequence.length}: ${PLACE_DISPLAY_NAMES[targetId]}`,
        detail: s.explorationEndConfirmed
          ? `Concurrent Explorations (${formatMinutesAs12HourClock(s.explorationStartMinutes)}–${formatMinutesAs12HourClock(s.explorationEndMinutes)} IST). Reaching Stop ${nextIdx + 1} auto-routes next.`
          : `Concurrent Explorations (10:30 AM–12:00 PM tentative; Admin confirmation flagged). Reaching Stop ${nextIdx + 1} auto-routes next.`,
        holdAtTarget: false,
        holdUntilMinutes: s.explorationEndMinutes,
        explorationSequence,
        completedExplorationIds,
        activeStepIndex: nextIdx,
        isMultiEventWindow: true,
        concurrentQueue: exploreQueueB,
        unresolvedConflicts,
      };
    }

    // Completed explorations early -> proceed toward Mime Show
    const atMimeEarly = arrivedPlaceIds.includes('spot-ensemble');
    return {
      groupId,
      phase: atMimeEarly ? 'mime-show-hold' : 'mime-show',
      targetPlaceId: 'spot-ensemble',
      targetLabel: PLACE_DISPLAY_NAMES['spot-ensemble'],
      headline: 'All Explorations Done · Head to Mime Show',
      detail: `Mime Show starts at ${formatMinutesAs12HourClock(s.mimeStartMinutes)} IST on the Football Field.`,
      holdAtTarget: atMimeEarly,
      holdUntilMinutes: effectiveMimeEnd,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: explorationSequence.length - 1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Group C Schedule Logic (IST)
  const s = config.schedules.groupC;
  if (nowMinutes >= s.dispersalEndMinutes + 15) {
    return {
      groupId,
      phase: 'concluded',
      targetPlaceId: null,
      targetLabel: 'Session Concluded',
      headline: 'Group C Program Concluded',
      detail: `Group C schedule concluded after ${formatMinutesAs12HourClock(s.dispersalEndMinutes)} IST.`,
      holdAtTarget: false,
      holdUntilMinutes: null,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  if (!registered) {
    return {
      groupId,
      phase: 'registration',
      targetPlaceId: regPlaceId,
      targetLabel: PLACE_DISPLAY_NAMES[regPlaceId],
      headline: 'Head to Yoga Pavilion Registration Desk',
      detail:
        'Group C (Blue) checks in at the Yoga Pavilion Registration Desk (GPS ≤ 3m) to begin timed blue-route guidance.',
      holdAtTarget: false,
      holdUntilMinutes: null,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Overlap resolution: if mimeEndMinutes is configured past dispersalStartMinutes, respect Admin end time, else transition to East Main Gate Dispersal Area
  const mimeEffectiveEnd = s.mimeEndMinutes ?? s.dispersalStartMinutes;

  // Dispersal starts when both dispersal window begins AND active Mime hold is complete (or after dispersalEnd)
  if (
    nowMinutes >= s.dispersalEndMinutes ||
    (nowMinutes >= s.dispersalStartMinutes &&
      (s.overlapConfirmed ? nowMinutes >= mimeEffectiveEnd : arrivedPlaceIds.includes('spot-dispersal-east')))
  ) {
    const arrivedAtDispersal = atDispersalArea || arrivedPlaceIds.includes('spot-dispersal-east');
    return {
      groupId,
      phase: 'dispersal',
      targetPlaceId: 'spot-dispersal-east',
      targetLabel: PLACE_DISPLAY_NAMES['spot-dispersal-east'],
      headline: arrivedAtDispersal
        ? 'At Main Gate Dispersal Area'
        : 'Proceed to Dispersal Area (Main Gate Entry)',
      detail: `Dispersal & cars cleared ${formatMinutesAs12HourClock(s.dispersalStartMinutes)}–${formatMinutesAs12HourClock(s.dispersalEndMinutes)} IST at the Main Gate Forecourt.`,
      holdAtTarget: arrivedAtDispersal,
      holdUntilMinutes: s.dispersalEndMinutes,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Mime Show window (activates 5 min before 3:50 PM = 3:45 PM when Explorations end)
  const mimeStartLead = Math.min(s.mimeStartMinutes - 5, s.explorationEndMinutes);
  if (nowMinutes >= mimeStartLead && nowMinutes < Math.max(s.mimeStartMinutes + 5, mimeEffectiveEnd)) {
    const atMime = arrivedPlaceIds.includes('spot-ensemble');
    return {
      groupId,
      phase: atMime ? 'mime-show-hold' : 'mime-show',
      targetPlaceId: 'spot-ensemble',
      targetLabel: PLACE_DISPLAY_NAMES['spot-ensemble'],
      headline: atMime
        ? 'At Mime Show · Hold until Dispersal'
        : `Proceed to Mime Show (${formatMinutesAs12HourClock(s.mimeStartMinutes)})`,
      detail:
        s.mimeEndConfirmed && s.overlapConfirmed
          ? `Mime Show at ${formatMinutesAs12HourClock(s.mimeStartMinutes)} IST followed by Dispersal until ${formatMinutesAs12HourClock(s.dispersalEndMinutes)}.`
          : 'Mime Show starts at 3:50 PM IST (end time & 3:50 PM dispersal overlap flagged for Admin confirmation).',
      holdAtTarget: atMime,
      holdUntilMinutes: mimeEffectiveEnd,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Dispersal if after mimeEffectiveEnd -> East Main Gate Forecourt Dispersal Area
  if (nowMinutes >= s.dispersalStartMinutes) {
    const arrivedAtDispersal = atDispersalArea || arrivedPlaceIds.includes('spot-dispersal-east');
    return {
      groupId,
      phase: 'dispersal',
      targetPlaceId: 'spot-dispersal-east',
      targetLabel: PLACE_DISPLAY_NAMES['spot-dispersal-east'],
      headline: arrivedAtDispersal
        ? 'At Main Gate Dispersal Area'
        : 'Proceed to Dispersal Area (Main Gate Entry)',
      detail: `Dispersal & cars cleared ${formatMinutesAs12HourClock(s.dispersalStartMinutes)}–${formatMinutesAs12HourClock(s.dispersalEndMinutes)} IST at the Main Gate Forecourt.`,
      holdAtTarget: arrivedAtDispersal,
      holdUntilMinutes: s.dispersalEndMinutes,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Stage Show (1:30 - 2:15 PM, seated by 1:25 PM)
  if (nowMinutes < s.stageEndMinutes) {
    const atStage = arrivedPlaceIds.includes('spot-stageshow');
    return {
      groupId,
      phase: atStage ? 'stage-show-hold' : 'stage-show',
      targetPlaceId: 'spot-stageshow',
      targetLabel: PLACE_DISPLAY_NAMES['spot-stageshow'],
      headline: atStage
        ? `At Stage Show · Hold until ${formatMinutesAs12HourClock(s.stageEndMinutes)} IST`
        : `Proceed to Stage Show (Seated by ${formatMinutesAs12HourClock(s.seatedByMinutes)})`,
      detail: `Group C Stage Show runs ${formatMinutesAs12HourClock(s.stageStartMinutes)}–${formatMinutesAs12HourClock(s.stageEndMinutes)} IST.`,
      holdAtTarget: atStage,
      holdUntilMinutes: s.stageEndMinutes,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: -1,
      isMultiEventWindow: false,
      concurrentQueue: emptyQueue,
      unresolvedConflicts,
    };
  }

  // Explorations (2:15 - 3:45 PM): Live Music -> Simulation -> Puppet Show -> Food Court -> Thrift -> Art Walk
  const exploreQueueC = explorationSequence.map((id) => ({
    placeId: id,
    title: PLACE_DISPLAY_NAMES[id] ?? id,
    endMinutes: s.explorationEndMinutes,
    completed: isStopVisited(id, arrivedPlaceIds),
  }));
  const nextIdx = explorationSequence.findIndex((id) => !isStopVisited(id, arrivedPlaceIds));
  if (nextIdx >= 0) {
    const targetId = explorationSequence[nextIdx];
    return {
      groupId,
      phase: 'exploration',
      targetPlaceId: targetId,
      targetLabel: PLACE_DISPLAY_NAMES[targetId] ?? targetId,
      headline: `Exploration Stop ${nextIdx + 1} of ${explorationSequence.length}: ${PLACE_DISPLAY_NAMES[targetId]}`,
      detail: `Concurrent Explorations (${formatMinutesAs12HourClock(s.explorationStartMinutes)}–${formatMinutesAs12HourClock(s.explorationEndMinutes)} IST). Reaching Stop ${nextIdx + 1} automatically routes next.`,
      holdAtTarget: false,
      holdUntilMinutes: s.explorationEndMinutes,
      explorationSequence,
      completedExplorationIds,
      activeStepIndex: nextIdx,
      isMultiEventWindow: true,
      concurrentQueue: exploreQueueC,
      unresolvedConflicts,
    };
  }

  const atMimeEarly = arrivedPlaceIds.includes('spot-ensemble');
  return {
    groupId,
    phase: atMimeEarly ? 'mime-show-hold' : 'mime-show',
    targetPlaceId: 'spot-ensemble',
    targetLabel: PLACE_DISPLAY_NAMES['spot-ensemble'],
    headline: 'All Explorations Done · Head to Mime Show',
    detail: `Mime Show starts at ${formatMinutesAs12HourClock(s.mimeStartMinutes)} IST on the Football Field.`,
    holdAtTarget: atMimeEarly,
    holdUntilMinutes: mimeEffectiveEnd,
    explorationSequence,
    completedExplorationIds,
    activeStepIndex: explorationSequence.length - 1,
    isMultiEventWindow: false,
    concurrentQueue: emptyQueue,
    unresolvedConflicts,
  };
}
