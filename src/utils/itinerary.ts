export const TIME_0920 = 9 * 60 + 20; // 560
export const TIME_0930 = 9 * 60 + 30; // 570
export const TIME_1110 = 11 * 60 + 10; // 670
export const TIME_1115 = 11 * 60 + 15; // 675
export const TIME_1205 = 12 * 60 + 5; // 725
export const TIME_1300 = 13 * 60; // 780 (1:00 PM - No path after 1:00 PM)

export type RouteMode = 'green' | 'blue';

export const MAIN_TOUR_SEQUENCE = [
  'spot-art-gallery',
  'spot-thrift-store',
  'spot-live-music',
  'spot-simulation',
  'spot-simulation-pathway',
  'spot-food-stalls',
  'spot-puppet-show',
] as const;

export type MainTourPlaceId = (typeof MAIN_TOUR_SEQUENCE)[number];

export type GuidedNavigationPhase =
  | 'unregistered'
  | 'before-930-mime'
  | 'tour-active'
  | 'puppet-extended-grace'
  | 'stageshow'
  | 'auditorium' // backward compat
  | 'dispersal'
  | 'concluded';

export interface GuidedNavigationInput {
  registeredAtMinutes: number | null;
  nowMinutes: number;
  completedPlaceIds: readonly string[];
  reachedPuppetBefore1110: boolean;
  routeMode?: RouteMode;
}

export interface GuidedNavigationResult {
  targetPlaceId: string | null;
  phase: GuidedNavigationPhase;
  headline: string;
  detail: string;
  holdAtTargetMarker: boolean;
  stepIndex: number;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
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

export function getMinutesFromTimestamp(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

export function computeGuidedNavigationStep(
  input: GuidedNavigationInput,
): GuidedNavigationResult {
  const {
    registeredAtMinutes,
    nowMinutes,
    completedPlaceIds,
    reachedPuppetBefore1110,
    routeMode = 'green',
  } = input;
  const isBlue = routeMode === 'blue';
  const colorWord = isBlue ? 'blue' : 'green';

  // Past 1:00 PM (13:00 / 780 mins) -> Show NO path
  if (nowMinutes >= TIME_1300) {
    return {
      targetPlaceId: null,
      phase: 'concluded',
      headline: 'Event Concluded',
      detail: 'The Zephyr 2026 event has concluded at 1:00 PM. All guided paths are closed.',
      holdAtTargetMarker: false,
      stepIndex: -1,
    };
  }

  // Unregistered visitor -> direct to mode's registration desk
  if (registeredAtMinutes === null) {
    const targetPlaceId = isBlue ? 'spot-registration-desk-blue' : 'spot-registration-desk';
    return {
      targetPlaceId,
      phase: 'unregistered',
      headline: isBlue ? 'Check In at Blue Registration Desk' : 'Check In at Registration Desk',
      detail: isBlue
        ? 'Enter Registration Desk on the pathway between Stage Show and Dark Room to record arrival time.'
        : 'Enter Registration Desk at Yoga Pavilion to record your arrival time and begin.',
      holdAtTargetMarker: false,
      stepIndex: -1,
    };
  }

  // Past 12:05 PM -> Path directly leading from Dispersal Area towards Main Gate
  if (nowMinutes > TIME_1205) {
    return {
      targetPlaceId: 'gate',
      phase: 'dispersal',
      headline: 'Proceed from Dispersal Area to Main Gate',
      detail: `Time is past 12:05 — follow the direct ${colorWord} path from the Dispersal Area towards the Main Gate.`,
      holdAtTargetMarker: true,
      stepIndex: -1,
    };
  }

  // Past 11:15 AM -> Stage Show performance
  if (nowMinutes >= TIME_1115) {
    return {
      targetPlaceId: 'spot-stageshow',
      phase: 'stageshow',
      headline: 'Proceed to Stage Show',
      detail: `It is past 11:15 — follow the direct ${colorWord} path to the Stage Show in the Auditorium Wing.`,
      holdAtTargetMarker: true,
      stepIndex: -1,
    };
  }

  // 11:10 to 11:14 AM -> Explorations cut off sharp at 11:10
  if (nowMinutes >= TIME_1110) {
    if (registeredAtMinutes < TIME_1110 && reachedPuppetBefore1110) {
      return {
        targetPlaceId: 'spot-puppet-show',
        phase: 'puppet-extended-grace',
        headline: 'Puppet Show (Old Block Front Dais)',
        detail:
          'You reached the Puppet Show dais before 11:10 — stay here until 11:15, then head to the Stage Show.',
        holdAtTargetMarker: true,
        stepIndex: MAIN_TOUR_SEQUENCE.indexOf('spot-puppet-show'),
      };
    }

    return {
      targetPlaceId: 'spot-stageshow',
      phase: 'stageshow',
      headline:
        registeredAtMinutes >= TIME_1110
          ? 'Proceed to Stage Show (Registered Past 11:10)'
          : 'Proceed to Stage Show (Past 11:10)',
      detail: `Explorations ended at 11:10 — follow the direct ${colorWord} path to Stage Show inside the Auditorium Wing.`,
      holdAtTargetMarker: true,
      stepIndex: -1,
    };
  }

  // Before 09:30 AM -> Direct to Mime Show on Football Field
  if (nowMinutes < TIME_0930) {
    return {
      targetPlaceId: 'spot-ensemble',
      phase: 'before-930-mime',
      headline: 'Mime Show · Football Ground (Before 09:30)',
      detail: `Checked in before 09:30 — ${colorWord} path stays directed to the Mime Show until 09:30 sharp.`,
      holdAtTargetMarker: true,
      stepIndex: -1,
    };
  }

  // Between 09:30 and 11:09 inclusive: sequential guided tour
  for (let i = 0; i < MAIN_TOUR_SEQUENCE.length; i++) {
    const placeId = MAIN_TOUR_SEQUENCE[i];
    if (!completedPlaceIds.includes(placeId)) {
      const detailByPlace: Record<MainTourPlaceId, string> = {
        'spot-art-gallery':
          `It is 09:30+ — head directly along the ${colorWord} path to Art Gallery Walk along Bamboo Garden.`,
        'spot-thrift-store':
          `Reached Art Gallery Walk — continue along the ${colorWord} path to Thrift Store on the Basketball Court.`,
        'spot-live-music':
          `Reached Thrift Store — cross directly into Live Music inside the Gray Plaza along the ${colorWord} path.`,
        'spot-simulation':
          `Reached Live Music — move across the Gray Plaza to Simulation Area along the ${colorWord} path.`,
        'spot-simulation-pathway':
          `Reached Gray Plaza Simulation Area — continue along the ${colorWord} path to Simulation Area on the Old–New Block Pathway.`,
        'spot-food-stalls':
          `Reached Pathway Simulation Area — enter Old Academic Block through the right side doorway to Food Stalls on the ground.`,
        'spot-puppet-show':
          `Reached Food Stalls — walk to the elevated dais at the front of Old Academic Block for the Puppet Show.`,
      };
      return {
        targetPlaceId: placeId,
        phase: 'tour-active',
        headline: `Stop ${i + 1} of ${MAIN_TOUR_SEQUENCE.length}`,
        detail: detailByPlace[placeId],
        holdAtTargetMarker: placeId === 'spot-puppet-show',
        stepIndex: i,
      };
    }
  }

  // Completed all stops before 11:10 -> hold on Puppet Show dais until 11:15
  return {
    targetPlaceId: 'spot-puppet-show',
    phase: 'tour-active',
    headline: 'Puppet Show · Old Block Front Dais',
    detail: 'All courtyard stops complete — stay at Puppet Show dais until Stage Show at 11:15.',
    holdAtTargetMarker: true,
    stepIndex: MAIN_TOUR_SEQUENCE.length - 1,
  };
}
