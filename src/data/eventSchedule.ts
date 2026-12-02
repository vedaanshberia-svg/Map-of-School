export interface CampusEventSlot {
  id: string;
  title: string;
  placeId: string;
  /** Minutes since midnight (e.g. 10:30 AM = 630) */
  startMinutes: number;
  /** Minutes since midnight (e.g. 11:15 AM = 675) */
  endMinutes: number;
  /** Optional prerequisite venue (e.g. 'spot-registration-desk' after check-in) */
  afterPlaceId?: string;
}

export interface NextEventsRecommendation {
  mode: 'none' | 'single' | 'concurrent';
  events: CampusEventSlot[];
  /** Shortest remaining time until the next recommended event ends (in minutes) */
  soonestEndInMinutes: number | null;
}

/**
 * Timed schedule slots for Zephyr 2026 event chaining.
 * Populated once exact event timings are provided; left empty until then so no unwanted paths auto-draw.
 */
export const CAMPUS_EVENT_SCHEDULE: CampusEventSlot[] = [];

/**
 * Given the user's visited/reached venues and current time of day (in minutes since midnight),
 * selects the next unvisited active/upcoming event(s) prioritizing whichever ends soonest.
 * If 2-3 events overlap simultaneously or end within the same window, returns up to 3 concurrent events
 * so the 3D map can render simultaneous routes to each of them.
 */
export function recommendNextEvents(params: {
  schedule?: CampusEventSlot[];
  currentPlaceId?: string | null;
  visitedPlaceIds?: string[];
  nowMinutes: number;
  maxConcurrent?: number;
}): NextEventsRecommendation {
  const {
    schedule = CAMPUS_EVENT_SCHEDULE,
    currentPlaceId = null,
    visitedPlaceIds = [],
    nowMinutes,
    maxConcurrent = 3,
  } = params;

  if (schedule.length === 0) {
    return { mode: 'none', events: [], soonestEndInMinutes: null };
  }

  const visited = new Set(visitedPlaceIds);
  if (currentPlaceId) visited.add(currentPlaceId);

  const candidates = schedule.filter((slot) => {
    if (visited.has(slot.placeId)) return false;
    if (slot.endMinutes <= nowMinutes) return false;
    if (slot.afterPlaceId && !visited.has(slot.afterPlaceId)) return false;
    return true;
  });

  if (candidates.length === 0) {
    return { mode: 'none', events: [], soonestEndInMinutes: null };
  }

  // Prefer currently ongoing events first, sorted by soonest end time
  const activeNow = candidates
    .filter((s) => s.startMinutes <= nowMinutes && s.endMinutes > nowMinutes)
    .sort((a, b) => a.endMinutes - b.endMinutes);

  if (activeNow.length > 0) {
    // If multiple events are active at the same time (up to maxConcurrent), return all concurrent active ones
    const picked = activeNow.slice(0, maxConcurrent);
    return {
      mode: picked.length > 1 ? 'concurrent' : 'single',
      events: picked,
      soonestEndInMinutes: picked[0].endMinutes - nowMinutes,
    };
  }

  // Otherwise pick the next upcoming events starting soonest (and any simultaneous ones at that start time)
  const upcoming = [...candidates].sort(
    (a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes,
  );
  const firstStart = upcoming[0].startMinutes;
  const simultaneousUpcoming = upcoming
    .filter((s) => Math.abs(s.startMinutes - firstStart) <= 5)
    .slice(0, maxConcurrent);

  return {
    mode: simultaneousUpcoming.length > 1 ? 'concurrent' : 'single',
    events: simultaneousUpcoming,
    soonestEndInMinutes: simultaneousUpcoming[0].endMinutes - nowMinutes,
  };
}
