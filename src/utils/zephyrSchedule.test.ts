import test from 'node:test';
import assert from 'node:assert/strict';
import { ZEPHYR_GROUPS, getMinutesInKolkata, groupIdFromPath } from '../data/zephyrConfig';
import { resolveZephyrNavigation } from './zephyrSchedule';

const base = {
  eventDateConfigured: true,
  eventDateIsToday: true,
  onCampus: true,
  registrationComplete: true,
} as const;

test('three group URLs bind only to their own fixed route identity', () => {
  assert.equal(groupIdFromPath('/group-a'), 'A');
  assert.equal(groupIdFromPath('/group-b'), 'B');
  assert.equal(groupIdFromPath('/group-c'), 'C');
  assert.equal(groupIdFromPath('/campus-map-red'), 'B');
  assert.equal(groupIdFromPath('/campus-map-blue'), 'C');
  assert.equal(ZEPHYR_GROUPS.A.routeMode, 'green');
  assert.equal(ZEPHYR_GROUPS.B.routeMode, 'red');
  assert.equal(ZEPHYR_GROUPS.C.routeMode, 'blue');
  assert.deepEqual(ZEPHYR_GROUPS.A.explorationPlaceIds, [
    'spot-art-gallery', 'spot-thrift-store', 'spot-live-music',
    'spot-simulation', 'spot-puppet-show', 'spot-food-stalls',
  ]);
  assert.deepEqual(ZEPHYR_GROUPS.B.explorationPlaceIds, [
    'spot-live-music', 'spot-simulation', 'spot-puppet-show',
    'spot-food-stalls', 'spot-thrift-store', 'spot-art-gallery',
  ]);
  assert.deepEqual(ZEPHYR_GROUPS.C.explorationPlaceIds, [...ZEPHYR_GROUPS.B.explorationPlaceIds]);
});

test('registration is allocated to the exact existing campus locations', () => {
  assert.equal(ZEPHYR_GROUPS.A.registrationPlaceId, 'spot-registration-desk');
  assert.equal(ZEPHYR_GROUPS.C.registrationPlaceId, 'spot-registration-desk');
  // Reuses the existing Simulation block-pathway marker and its walk-graph node.
  assert.equal(ZEPHYR_GROUPS.B.registrationPlaceId, 'spot-simulation-pathway');
});

test('registration stays higher priority than timetable navigation while inside campus', () => {
  const result = resolveZephyrNavigation({
    ...base, groupId: 'B', nowMinutes: 9 * 60 + 50, registrationComplete: false,
  });
  assert.equal(result.phase, 'registration');
  assert.equal(result.targetPlaceId, 'spot-simulation-pathway');
});

test('Group A automatic navigation transition times are exact', () => {
  const mime = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 565 });
  assert.equal(mime.targetPlaceId, 'spot-ensemble');
  assert.equal(mime.phase, 'going-to-show');
  const explore = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 580 });
  assert.equal(explore.targetPlaceId, 'spot-art-gallery');
  const waitForStage = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 670 });
  assert.equal(waitForStage.phase, 'waiting-for-next-event');
  const stage = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 675 });
  assert.equal(stage.targetPlaceId, 'spot-stageshow');
  assert.equal(stage.holdAfterArrival, true);
  const dispersal = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 725 });
  assert.equal(dispersal.targetPlaceId, 'spot-parking');
});

test('show arrival is independent from show start and never advances the event schedule', () => {
  const approaching = resolveZephyrNavigation({
    ...base, groupId: 'A', nowMinutes: 9 * 60 + 34,
  });
  assert.equal(approaching.targetPlaceId, 'spot-ensemble');
  assert.equal(approaching.phase, 'going-to-show');

  const arrived = resolveZephyrNavigation({
    ...base, groupId: 'A', nowMinutes: 9 * 60 + 34,
    arrivedAtTargetId: 'spot-ensemble',
  });
  assert.equal(arrived.targetPlaceId, 'spot-ensemble');
  assert.equal(arrived.phase, 'at-show');
  assert.equal(arrived.holdAfterArrival, true);

  const stageApproaching = resolveZephyrNavigation({
    ...base, groupId: 'C', nowMinutes: 13 * 60 + 40,
  });
  assert.equal(stageApproaching.targetPlaceId, 'spot-stageshow');
  assert.equal(stageApproaching.phase, 'going-to-show');

  const stageArrived = resolveZephyrNavigation({
    ...base, groupId: 'C', nowMinutes: 13 * 60 + 40,
    arrivedAtTargetId: 'spot-stageshow',
  });
  assert.equal(stageArrived.phase, 'at-show');
  assert.equal(stageArrived.targetPlaceId, 'spot-stageshow');
});

test('Group B stage and exploration transitions are exact, and noon typo blocks automatic handoff', () => {
  const stage = resolveZephyrNavigation({ ...base, groupId: 'B', nowMinutes: 580 });
  assert.equal(stage.targetPlaceId, 'spot-stageshow');
  const unconfirmedExplore = resolveZephyrNavigation({ ...base, groupId: 'B', nowMinutes: 630 });
  assert.equal(unconfirmedExplore.phase, 'schedule-review-required');
  assert.equal(unconfirmedExplore.targetPlaceId, null);
  const explore = resolveZephyrNavigation({
    ...base, groupId: 'B', nowMinutes: 630, groupBExplorationEndConfirmed: true,
  });
  assert.equal(explore.targetPlaceId, 'spot-live-music');
  const blocked = resolveZephyrNavigation({ ...base, groupId: 'B', nowMinutes: 720 });
  assert.equal(blocked.phase, 'schedule-review-required');
  assert.equal(blocked.targetPlaceId, null);
  const confirmed = resolveZephyrNavigation({
    ...base, groupId: 'B', nowMinutes: 725, groupBExplorationEndConfirmed: true,
  });
  assert.equal(confirmed.targetPlaceId, 'spot-ensemble');
  const missingMimeEnd = resolveZephyrNavigation({
    ...base, groupId: 'B', nowMinutes: 12 * 60 + 20, groupBExplorationEndConfirmed: true,
  });
  assert.equal(missingMimeEnd.phase, 'schedule-review-required');
  const configuredMimeEnd = resolveZephyrNavigation({
    ...base, groupId: 'B', nowMinutes: 12 * 60 + 25,
    groupBExplorationEndConfirmed: true,
    groupBMimeEndMinutes: 12 * 60 + 25,
  });
  assert.equal(configuredMimeEnd.targetPlaceId, 'spot-parking');
});

test('Group C timetable conflict is never silently resolved', () => {
  const stage = resolveZephyrNavigation({ ...base, groupId: 'C', nowMinutes: 805 });
  assert.equal(stage.targetPlaceId, 'spot-stageshow');
  const explore = resolveZephyrNavigation({ ...base, groupId: 'C', nowMinutes: 855 });
  assert.equal(explore.targetPlaceId, 'spot-live-music');
  const blocked = resolveZephyrNavigation({ ...base, groupId: 'C', nowMinutes: 945 });
  assert.equal(blocked.phase, 'schedule-review-required');
  assert.equal(blocked.targetPlaceId, null);
  const resolved = resolveZephyrNavigation({
    ...base, groupId: 'C', nowMinutes: 945, groupCMimeAndDispersal: 'mime-then-dispersal',
  });
  assert.equal(resolved.targetPlaceId, 'spot-ensemble');
  const beforeConfiguredEnd = resolveZephyrNavigation({
    ...base, groupId: 'C', nowMinutes: 950, groupCMimeAndDispersal: 'mime-then-dispersal',
  });
  assert.equal(beforeConfiguredEnd.targetPlaceId, 'spot-ensemble');
  assert.equal(beforeConfiguredEnd.phase, 'going-to-show');

  const atConfiguredEnd = resolveZephyrNavigation({
    ...base, groupId: 'C', nowMinutes: 955,
    groupCMimeAndDispersal: 'mime-then-dispersal',
    groupCMimeEndMinutes: 955,
  });
  assert.equal(atConfiguredEnd.targetPlaceId, 'spot-parking');

  const dispersalOnly = resolveZephyrNavigation({
    ...base, groupId: 'C', nowMinutes: 945, groupCMimeAndDispersal: 'dispersal-only',
  });
  assert.equal(dispersalOnly.targetPlaceId, 'spot-parking');
});

test('event date and geofence are required before navigation can activate', () => {
  const dateMissing = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 565, eventDateConfigured: false });
  assert.equal(dateMissing.phase, 'event-date-not-configured');
  assert.equal(dateMissing.targetPlaceId, null);
  const outside = resolveZephyrNavigation({ ...base, groupId: 'A', nowMinutes: 565, onCampus: false });
  assert.equal(outside.phase, 'outside-campus');
  assert.equal(outside.targetPlaceId, null);
});

test('deterministic schedule stress: 1,000 minute-by-minute cases never cross a group route assignment', () => {
  for (let i = 0; i < 1000; i++) {
    const nowMinutes = (i * 37) % 1440;
    for (const groupId of ['A', 'B', 'C'] as const) {
      const result = resolveZephyrNavigation({ ...base, groupId, nowMinutes });
      const registration = ZEPHYR_GROUPS[groupId].registrationPlaceId;
      if (result.phase === 'registration') assert.equal(result.targetPlaceId, registration);
      if (result.phase === 'exploration') {
        assert.ok(ZEPHYR_GROUPS[groupId].explorationPlaceIds.includes(result.targetPlaceId ?? ''));
      }
      if (groupId === 'A' && result.targetPlaceId === 'spot-simulation-pathway') {
        assert.fail('Group A must not receive the Group B registration-only target');
      }
    }
  }
});

test('Kolkata clock helper returns a valid minute-of-day independent of browser local timezone', () => {
  const value = getMinutesInKolkata(new Date('2026-12-03T00:00:00.000Z'));
  assert.ok(Number.isInteger(value));
  assert.ok(value >= 0 && value < 1440);
});
