import {
  ZEPHYR_GROUPS,
  ZEPHYR_SCHEDULE_NOTES,
  type ZephyrGroupId,
} from '../data/zephyrConfig';

export type NavigationPhase =
  | 'event-date-not-configured'
  | 'outside-campus'
  | 'registration'
  | 'waiting-for-event'
  | 'going-to-show'
  | 'at-show'
  | 'exploration'
  | 'waiting-for-next-event'
  | 'dispersal'
  | 'schedule-review-required'
  | 'event-complete';

export interface ScheduleResolution {
  groupBExplorationEndConfirmed?: boolean;
  groupBMimeEndMinutes?: number | null;
  groupCMimeAndDispersal?: 'mime-then-dispersal' | 'dispersal-only' | null;
  groupCMimeEndMinutes?: number | null;
}

export interface NavigationDecision {
  phase: NavigationPhase;
  targetPlaceId: string | null;
  destinationName: string | null;
  headline: string;
  detail: string;
  holdAfterArrival: boolean;
  explorationIndex: number;
  scheduleBlocked: boolean;
}

export interface NavigationDecisionInput {
  groupId: ZephyrGroupId;
  nowMinutes: number;
  eventDateConfigured: boolean;
  eventDateIsToday: boolean;
  onCampus: boolean;
  registrationComplete: boolean;
  arrivedAtTargetId?: string | null;
  completedPlaceIds?: readonly string[];
  groupBExplorationEndConfirmed?: boolean;
  groupBMimeEndMinutes?: number | null;
  groupCMimeAndDispersal?: 'mime-then-dispersal' | 'dispersal-only' | null;
  groupCMimeEndMinutes?: number | null;
}

const minute = (hour: number, value: number) => hour * 60 + value;

function decision(
  phase: NavigationPhase,
  targetPlaceId: string | null,
  destinationName: string | null,
  headline: string,
  detail: string,
  holdAfterArrival = false,
  explorationIndex = -1,
  scheduleBlocked = false,
): NavigationDecision {
  return {
    phase,
    targetPlaceId,
    destinationName,
    headline,
    detail,
    holdAfterArrival,
    explorationIndex,
    scheduleBlocked,
  };
}

/**
 * One deterministic schedule/navigation state resolver shared by all group URLs.
 * "Navigation starts" is distinct from "show starts", and arrival never completes an event.
 */
export function resolveZephyrNavigation(input: NavigationDecisionInput): NavigationDecision {
  const {
    groupId,
    nowMinutes,
    eventDateConfigured,
    eventDateIsToday,
    onCampus,
    registrationComplete,
    arrivedAtTargetId = null,
    completedPlaceIds = [],
    groupBExplorationEndConfirmed = ZEPHYR_SCHEDULE_NOTES.groupBExplorationEnd.confirmed,
    groupBMimeEndMinutes = null,
    groupCMimeAndDispersal = ZEPHYR_SCHEDULE_NOTES.groupCMimeAndDispersal.resolution,
    groupCMimeEndMinutes = null,
  } = input;
  const group = ZEPHYR_GROUPS[groupId];
  const completed = new Set(completedPlaceIds);

  if (!onCampus) {
    return decision(
      'outside-campus',
      null,
      null,
      'Campus overview',
      'The complete campus map remains available. Registration navigation activates after reliable campus entry is detected.',
    );
  }
  if (!registrationComplete) {
    return decision(
      'registration',
      group.registrationPlaceId,
      group.registrationName,
      'Proceed to registration',
      `You are on campus. Follow the ${group.label} route to ${group.registrationName}.`,
    );
  }
  if (!eventDateConfigured) {
    return decision(
      'event-date-not-configured',
      null,
      null,
      'Event date not configured',
      'The administrator must set the official Zephyr event date before time-based automatic navigation can run.',
      false,
      -1,
      true,
    );
  }
  if (!eventDateIsToday) {
    return decision(
      'waiting-for-event',
      null,
      null,
      'Waiting for the configured event date',
      'Automatic timetable navigation activates only on the administrator-configured event date in Indian Standard Time.',
    );
  }

  const explore = (start: number, end: number): NavigationDecision | null => {
    if (nowMinutes < start || nowMinutes >= end) return null;
    const index = group.explorationPlaceIds.findIndex((id) => !completed.has(id));
    if (index < 0) {
      return decision(
        'waiting-for-next-event',
        null,
        null,
        'Explorations complete',
        'Your group has completed its configured exploration sequence. Wait for the next scheduled event.',
      );
    }
    const target = group.explorationPlaceIds[index];
    return decision(
      'exploration',
      target,
      target,
      `Exploration ${index + 1} of ${group.explorationPlaceIds.length}`,
      `Continue to the next ${group.label} exploration stop. Reaching this stop advances only the exploration sequence; it does not change the official event timetable.`,
      false,
      index,
    );
  };

  if (groupId === 'A') {
    if (nowMinutes >= minute(9, 25) && nowMinutes < minute(9, 40)) {
      const showStarted = nowMinutes >= minute(9, 30);
      const phase = showStarted && arrivedAtTargetId === 'spot-ensemble' ? 'at-show' : 'going-to-show';
      return decision(phase, 'spot-ensemble', 'Mime Show', showStarted ? 'Mime Show in progress' : 'Proceed to Mime Show', 'The Mime Show begins at 9:30 AM. On arrival, remain at the show until its scheduled end at 9:40 AM.', true);
    }
    const exploreNow = explore(minute(9, 40), minute(11, 10));
    if (exploreNow) return exploreNow;
    if (nowMinutes >= minute(11, 15) && nowMinutes < minute(12, 0)) {
      const showStarted = nowMinutes >= minute(11, 20);
      const phase = showStarted && arrivedAtTargetId === 'spot-stageshow' ? 'at-show' : 'going-to-show';
      return decision(phase, 'spot-stageshow', 'Stage Show · Auditorium', showStarted ? 'Stage Show in progress' : 'Proceed to Stage Show', 'The Stage Show begins at 11:20 AM. Reaching the auditorium does not end the show; remain there until 12:00 PM.', true);
    }
    if (nowMinutes >= minute(9, 40) && nowMinutes < minute(11, 15)) {
      return decision('waiting-for-next-event', null, null, 'Await the next event', 'The exploration window has closed. Stage Show navigation activates at 11:15 AM.');
    }
    if (nowMinutes >= minute(12, 5) && nowMinutes < minute(12, 15)) {
      return decision('dispersal', 'spot-parking', 'Dispersal Area / Main Gate', 'Proceed to dispersal', 'Follow the campus route to the designated dispersal area.', true);
    }
    if (nowMinutes >= minute(12, 15)) {
      return decision('event-complete', null, null, 'Group A programme complete', 'The configured Group A programme has ended.');
    }
    return decision('waiting-for-event', null, null, 'Waiting for scheduled programme', 'The next scheduled Group A navigation begins at 9:25 AM.');
  }

  if (groupId === 'B') {
    if (nowMinutes >= minute(9, 40) && nowMinutes < minute(10, 30)) {
      const showStarted = nowMinutes >= minute(9, 45);
      const phase = showStarted && arrivedAtTargetId === 'spot-stageshow' ? 'at-show' : 'going-to-show';
      return decision(phase, 'spot-stageshow', 'Stage Show · Auditorium', showStarted ? 'Stage Show in progress' : 'Proceed to Stage Show', 'The Stage Show begins at 9:45 AM. Stay at the auditorium until 10:30 AM.', true);
    }
    if (nowMinutes >= minute(10, 30) && !groupBExplorationEndConfirmed) {
      return decision(
        'schedule-review-required',
        null,
        null,
        'Group B exploration end needs confirmation',
        ZEPHYR_SCHEDULE_NOTES.groupBExplorationEnd.message + ' Confirm the noon end before enabling automatic Group B exploration navigation.',
        false,
        -1,
        true,
      );
    }
    const exploreNow = explore(minute(10, 30), minute(12, 0));
    if (exploreNow) return exploreNow;
    if (nowMinutes >= minute(12, 5) && nowMinutes < minute(12, 20)) {
      return decision('going-to-show', 'spot-ensemble', 'Mime Show', 'Proceed to Mime Show', 'The Mime Show begins at 12:10 PM. Reaching the field does not complete the show.', true);
    }
    if (nowMinutes >= minute(12, 20) && nowMinutes < minute(12, 30)) {
      if (groupBMimeEndMinutes === null || groupBMimeEndMinutes === undefined) {
        return decision('schedule-review-required', null, null, 'Administrator confirmation required', 'Group B Mime Show end time is missing. Keep parents at the show; do not start dispersal navigation until its end time is configured.', true, -1, true);
      }
      if (groupBMimeEndMinutes < minute(12, 10) || groupBMimeEndMinutes > minute(12, 25)) {
        return decision('schedule-review-required', null, null, 'Invalid Group B show end time', 'The configured Mime Show end time must be between 12:10 PM and 12:25 PM. Dispersal navigation is blocked.', false, -1, true);
      }
      if (nowMinutes < groupBMimeEndMinutes) {
        const phase = nowMinutes >= minute(12, 10) && arrivedAtTargetId === 'spot-ensemble' ? 'at-show' : 'going-to-show';
        return decision(phase, 'spot-ensemble', 'Mime Show', nowMinutes >= minute(12, 10) ? 'Mime Show in progress' : 'Proceed to Mime Show', 'Remain at the Mime Show until the administrator-configured end time.', true);
      }
      return decision('dispersal', 'spot-parking', 'Dispersal Area / Main Gate', 'Proceed to dispersal', 'The configured Mime Show end time has passed. Follow the campus route to dispersal.', true);
    }
    if (nowMinutes >= minute(12, 30)) {
      return decision('event-complete', null, null, 'Group B programme complete', 'The configured Group B programme has ended.');
    }
    return decision('waiting-for-event', null, null, 'Waiting for scheduled programme', 'Stage Show navigation activates at 9:40 AM.');
  }

  if (nowMinutes >= minute(13, 25) && nowMinutes < minute(14, 15)) {
    const showStarted = nowMinutes >= minute(13, 30);
    const phase = showStarted && arrivedAtTargetId === 'spot-stageshow' ? 'at-show' : 'going-to-show';
    return decision(phase, 'spot-stageshow', 'Stage Show · Auditorium', showStarted ? 'Stage Show in progress' : 'Proceed to Stage Show', 'The Stage Show begins at 1:30 PM. Stay at the auditorium until 2:15 PM.', true);
  }
  const exploreNow = explore(minute(14, 15), minute(15, 45));
  if (exploreNow) return exploreNow;
  if (nowMinutes >= minute(15, 45)) {
    if (!groupCMimeAndDispersal) {
      return decision('schedule-review-required', null, null, 'Administrator confirmation required', ZEPHYR_SCHEDULE_NOTES.groupCMimeAndDispersal.message, false, -1, true);
    }
    if (groupCMimeAndDispersal === 'dispersal-only') {
      if (nowMinutes < minute(16, 0)) {
        return decision('dispersal', 'spot-parking', 'Dispersal Area / Main Gate', 'Proceed to dispersal', 'Administrator resolved the Group C timetable conflict in favour of dispersal. The route activates five minutes before the 3:50 PM dispersal window.', true);
      }
    } else {
      if (groupCMimeEndMinutes === null || groupCMimeEndMinutes === undefined) {
        if (nowMinutes < minute(15, 50)) {
          return decision('going-to-show', 'spot-ensemble', 'Mime Show', 'Proceed to Mime Show', 'The Mime Show is scheduled for 3:50 PM. Its ending time is not configured; automatic dispersal will remain blocked.', true);
        }
        const phase = arrivedAtTargetId === 'spot-ensemble' ? 'at-show' : 'going-to-show';
        return decision(phase, 'spot-ensemble', 'Mime Show', 'Mime Show · end time needs confirmation', 'Remain at the Mime Show. The administrator must configure its end time before automatic dispersal can begin.', true, -1, true);
      }
      if (groupCMimeEndMinutes < minute(15, 50) || groupCMimeEndMinutes > minute(15, 55)) {
        return decision('schedule-review-required', null, null, 'Invalid Group C show end time', 'The Group C Mime Show end time must be between 3:50 PM and 3:55 PM. Dispersal navigation is blocked.', false, -1, true);
      }
      if (nowMinutes < groupCMimeEndMinutes) {
        const phase = nowMinutes >= minute(15, 50) && arrivedAtTargetId === 'spot-ensemble' ? 'at-show' : 'going-to-show';
        return decision(phase, 'spot-ensemble', 'Mime Show', nowMinutes >= minute(15, 50) ? 'Mime Show in progress' : 'Proceed to Mime Show', 'Remain at the Mime Show until its administrator-configured end time.', true);
      }
      if (nowMinutes < minute(16, 0)) {
        return decision('dispersal', 'spot-parking', 'Dispersal Area / Main Gate', 'Proceed to dispersal', 'The configured Mime Show end time has passed. Follow the campus route to dispersal.', true);
      }
    }
    if (nowMinutes >= minute(16, 0)) {
      return decision('event-complete', null, null, 'Group C programme complete', 'The configured Group C programme has ended.');
    }
    return decision('waiting-for-next-event', null, null, 'Await dispersal', 'The configured Mime Show / dispersal programme has ended.');
  }
  return decision('waiting-for-event', null, null, 'Waiting for scheduled programme', 'Stage Show navigation activates at 1:25 PM.');
}

export function getNavigationDecisionForTests(
  input: NavigationDecisionInput,
  resolution?: ScheduleResolution,
): NavigationDecision {
  return resolveZephyrNavigation({
    ...input,
    groupBExplorationEndConfirmed: resolution?.groupBExplorationEndConfirmed,
    groupBMimeEndMinutes: resolution?.groupBMimeEndMinutes,
    groupCMimeAndDispersal: resolution?.groupCMimeAndDispersal,
    groupCMimeEndMinutes: resolution?.groupCMimeEndMinutes,
  });
}
