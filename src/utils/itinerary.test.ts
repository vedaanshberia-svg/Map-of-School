import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAIN_TOUR_SEQUENCE,
  TIME_0930,
  TIME_1110,
  TIME_1115,
  TIME_1205,
  TIME_1300,
  computeGuidedNavigationStep,
  formatMinutesAsClock,
  parseClockToMinutes,
} from './itinerary';

test('unregistered visitors are directed to respective Registration Desk based on routeMode', () => {
  const greenStep = computeGuidedNavigationStep({
    registeredAtMinutes: null,
    nowMinutes: TIME_0930 - 15,
    completedPlaceIds: [],
    reachedPuppetBefore1110: false,
    routeMode: 'green',
  });
  assert.equal(greenStep.phase, 'unregistered');
  assert.equal(greenStep.targetPlaceId, 'spot-registration-desk');

  const blueStep = computeGuidedNavigationStep({
    registeredAtMinutes: null,
    nowMinutes: TIME_0930 - 15,
    completedPlaceIds: [],
    reachedPuppetBefore1110: false,
    routeMode: 'blue',
  });
  assert.equal(blueStep.phase, 'unregistered');
  assert.equal(blueStep.targetPlaceId, 'spot-registration-desk-blue');
});

test('before 09:30 always directs to Mime Show, then switches sharp at 09:30 to Art Gallery Walk', () => {
  const at0915 = computeGuidedNavigationStep({
    registeredAtMinutes: 9 * 60 + 5,
    nowMinutes: 9 * 60 + 15,
    completedPlaceIds: ['spot-ensemble'],
    reachedPuppetBefore1110: false,
  });
  assert.equal(at0915.phase, 'before-930-mime');
  assert.equal(at0915.targetPlaceId, 'spot-ensemble');
  assert.equal(at0915.holdAtTargetMarker, true);

  const at0929 = computeGuidedNavigationStep({
    registeredAtMinutes: 9 * 60 + 5,
    nowMinutes: TIME_0930 - 1,
    completedPlaceIds: [],
    reachedPuppetBefore1110: false,
  });
  assert.equal(at0929.targetPlaceId, 'spot-ensemble');

  const sharp0930 = computeGuidedNavigationStep({
    registeredAtMinutes: 9 * 60 + 5,
    nowMinutes: TIME_0930,
    completedPlaceIds: [],
    reachedPuppetBefore1110: false,
  });
  assert.equal(sharp0930.phase, 'tour-active');
  assert.equal(sharp0930.targetPlaceId, 'spot-art-gallery');
});

test('09:30–11:10 progression walks sequentially: Art Gallery -> Thrift Store -> Live Music -> Simulation Gray -> Simulation Pathway -> Food Stalls -> Puppet Show', () => {
  const expected = [
    'spot-art-gallery',
    'spot-thrift-store',
    'spot-live-music',
    'spot-simulation',
    'spot-simulation-pathway',
    'spot-food-stalls',
    'spot-puppet-show',
  ];
  assert.deepEqual([...MAIN_TOUR_SEQUENCE], expected);

  const completed: string[] = [];
  for (let i = 0; i < expected.length; i++) {
    const res = computeGuidedNavigationStep({
      registeredAtMinutes: 9 * 60 + 40,
      nowMinutes: 10 * 60 + i * 10,
      completedPlaceIds: completed,
      reachedPuppetBefore1110: false,
      routeMode: 'blue',
    });
    assert.equal(res.targetPlaceId, expected[i]);
    completed.push(expected[i]);
  }

  // Once Puppet Show is reached before 11:10, marker holds on Puppet Show dais
  const afterComplete = computeGuidedNavigationStep({
    registeredAtMinutes: 9 * 60 + 40,
    nowMinutes: 11 * 60 + 5,
    completedPlaceIds: completed,
    reachedPuppetBefore1110: true,
  });
  assert.equal(afterComplete.targetPlaceId, 'spot-puppet-show');
  assert.equal(afterComplete.holdAtTargetMarker, true);
});

test('11:10–11:14 distinguishes reached Puppet Show dais vs tours ended -> redirects to Stage Show', () => {
  const reachedBefore = computeGuidedNavigationStep({
    registeredAtMinutes: 10 * 60 + 15,
    nowMinutes: TIME_1110 + 2,
    completedPlaceIds: [...MAIN_TOUR_SEQUENCE],
    reachedPuppetBefore1110: true,
  });
  assert.equal(reachedBefore.phase, 'puppet-extended-grace');
  assert.equal(reachedBefore.targetPlaceId, 'spot-puppet-show');

  const notReachedYet = computeGuidedNavigationStep({
    registeredAtMinutes: 10 * 60 + 15,
    nowMinutes: TIME_1110 + 2,
    completedPlaceIds: ['spot-art-gallery'],
    reachedPuppetBefore1110: false,
  });
  assert.equal(notReachedYet.phase, 'stageshow');
  assert.equal(notReachedYet.targetPlaceId, 'spot-stageshow');

  const registeredAfter1110 = computeGuidedNavigationStep({
    registeredAtMinutes: TIME_1110,
    nowMinutes: TIME_1110 + 3,
    completedPlaceIds: [],
    reachedPuppetBefore1110: false,
  });
  assert.equal(registeredAfter1110.phase, 'stageshow');
  assert.equal(registeredAfter1110.targetPlaceId, 'spot-stageshow');
});

test('11:15–12:05 directs everyone to Stage Show; past 12:05 directs from Dispersal Area to Main Gate; past 1:00 PM shows NO path', () => {
  const at1115 = computeGuidedNavigationStep({
    registeredAtMinutes: 9 * 60,
    nowMinutes: TIME_1115,
    completedPlaceIds: [...MAIN_TOUR_SEQUENCE],
    reachedPuppetBefore1110: true,
  });
  assert.equal(at1115.phase, 'stageshow');
  assert.equal(at1115.targetPlaceId, 'spot-stageshow');
  assert.equal(at1115.holdAtTargetMarker, true);

  const at1205 = computeGuidedNavigationStep({
    registeredAtMinutes: 11 * 60 + 20,
    nowMinutes: TIME_1205,
    completedPlaceIds: ['spot-stageshow'],
    reachedPuppetBefore1110: false,
  });
  assert.equal(at1205.targetPlaceId, 'spot-stageshow');

  // Past 12:05 PM -> Path leads from Dispersal Area to Main Gate
  const after1205 = computeGuidedNavigationStep({
    registeredAtMinutes: 10 * 60,
    nowMinutes: TIME_1205 + 1,
    completedPlaceIds: ['spot-stageshow'],
    reachedPuppetBefore1110: true,
  });
  assert.equal(after1205.phase, 'dispersal');
  assert.equal(after1205.targetPlaceId, 'gate');
  assert.equal(after1205.holdAtTargetMarker, true);

  // Past 1:00 PM (13:00 / 780 minutes) -> NO path
  const after1300 = computeGuidedNavigationStep({
    registeredAtMinutes: 10 * 60,
    nowMinutes: TIME_1300 + 5,
    completedPlaceIds: ['spot-stageshow'],
    reachedPuppetBefore1110: true,
  });
  assert.equal(after1300.phase, 'concluded');
  assert.equal(after1300.targetPlaceId, null);
  assert.equal(after1300.holdAtTargetMarker, false);
});

test('clock formatting and parsing round-trip cleanly', () => {
  assert.equal(formatMinutesAsClock(570), '09:30');
  assert.equal(formatMinutesAsClock(670), '11:10');
  assert.equal(parseClockToMinutes('11:15'), 675);
  assert.equal(parseClockToMinutes('12:05'), 725);
  assert.equal(parseClockToMinutes('13:00'), 780);
  assert.equal(parseClockToMinutes('25:99'), null);
});
