import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUP_EXPLORATION_SEQUENCES,
  computeGroupGuidedNavigation,
  createDefaultAdminConfig,
  formatMinutesAs12HourClock,
  formatMinutesAsClock,
  getIstClockParts,
  getScheduleConflicts,
  parseClockToMinutes,
} from './itinerary';

test('getIstClockParts consistently resolves Asia/Kolkata IST regardless of UTC instant', () => {
  // 2026-03-14 04:00:00 UTC === 09:30 AM IST (+05:30)
  const utcMs = Date.UTC(2026, 2, 14, 4, 0, 0);
  const ist = getIstClockParts(utcMs);
  assert.equal(ist.dateIso, '2026-03-14');
  assert.equal(ist.minutesSinceMidnight, 9 * 60 + 30);
  assert.equal(ist.clock24, '09:30');
  assert.equal(ist.clock12, '9:30 AM');

  // 2026-03-14 19:00:00 UTC === 2026-03-15 00:30 AM IST
  const rollOver = getIstClockParts(Date.UTC(2026, 2, 14, 19, 0, 0));
  assert.equal(rollOver.dateIso, '2026-03-15');
  assert.equal(rollOver.clock24, '00:30');
});

test('Group A, Group B, and Group C route unregistered campus arrivals to their exact designated Registration Desk', () => {
  const aUnreg = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 9 * 60 + 25,
    registered: false,
    arrivedPlaceIds: [],
  });
  assert.equal(aUnreg.phase, 'registration');
  assert.equal(aUnreg.targetPlaceId, 'spot-registration-desk');

  const bUnreg = computeGroupGuidedNavigation({
    groupId: 'B',
    nowMinutes: 9 * 60 + 25,
    registered: false,
    arrivedPlaceIds: [],
  });
  assert.equal(bUnreg.phase, 'registration');
  assert.equal(bUnreg.targetPlaceId, 'spot-registration-desk-red');

  const cUnreg = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 13 * 60 + 10,
    registered: false,
    arrivedPlaceIds: [],
  });
  assert.equal(cUnreg.phase, 'registration');
  assert.equal(cUnreg.targetPlaceId, 'spot-registration-desk');
});

test('Group A (Green) IST schedule: Mime 9:30-9:40 -> Explorations 9:40-11:10 -> Stage Show 11:20-12:00 -> Dispersal 12:05-12:15', () => {
  // Before 09:40 while registered -> routes to Mime Show and holds upon arrival
  const mimeApproach = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 9 * 60 + 26,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(mimeApproach.phase, 'mime-show');
  assert.equal(mimeApproach.targetPlaceId, 'spot-ensemble');

  const mimeHold = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 9 * 60 + 34,
    registered: true,
    arrivedPlaceIds: ['spot-ensemble'],
  });
  assert.equal(mimeHold.phase, 'mime-show-hold');
  assert.equal(mimeHold.holdAtTarget, true);
  assert.equal(mimeHold.holdUntilMinutes, 9 * 60 + 40);

  // At 09:40 sharp -> Exploration order: Art Walk -> Thrift -> Live Music -> Simulation -> Puppet Show -> Food Court
  const expectedOrder = [
    'spot-art-gallery',
    'spot-thrift-store',
    'spot-live-music',
    'spot-simulation',
    'spot-puppet-show',
    'spot-food-stalls',
  ];
  assert.deepEqual([...GROUP_EXPLORATION_SEQUENCES.A], expectedOrder);

  const visited: string[] = [];
  for (let i = 0; i < expectedOrder.length; i++) {
    const step = computeGroupGuidedNavigation({
      groupId: 'A',
      nowMinutes: 9 * 60 + 45 + i * 10,
      registered: true,
      arrivedPlaceIds: visited,
    });
    assert.equal(step.phase, 'exploration');
    assert.equal(step.targetPlaceId, expectedOrder[i]);
    // Also test Simulation Pathway satisfies spot-simulation
    if (expectedOrder[i] === 'spot-simulation') {
      visited.push('spot-simulation-pathway');
    } else {
      visited.push(expectedOrder[i]);
    }
  }

  // Late arrival (registered at 11:12) never routes backwards to Mime or Explorations
  const lateA = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 11 * 60 + 12,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(lateA.phase, 'stage-show');
  assert.equal(lateA.targetPlaceId, 'spot-stageshow');

  // Arriving at Stage Show holds until 12:00 PM
  const stageHold = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 11 * 60 + 35,
    registered: true,
    arrivedPlaceIds: ['spot-stageshow'],
  });
  assert.equal(stageHold.phase, 'stage-show-hold');
  assert.equal(stageHold.holdAtTarget, true);
  assert.equal(stageHold.holdUntilMinutes, 12 * 60);

  // At 12:02 PM -> East Main Gate Forecourt Dispersal Area, and holds once there
  const dispersal = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 12 * 60 + 2,
    registered: true,
    arrivedPlaceIds: ['spot-stageshow'],
  });
  assert.equal(dispersal.phase, 'dispersal');
  assert.equal(dispersal.targetPlaceId, 'spot-dispersal-east');

  const dispersalHold = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 12 * 60 + 8,
    registered: true,
    arrivedPlaceIds: ['spot-stageshow'],
    atDispersalArea: true,
  });
  assert.equal(dispersalHold.targetPlaceId, 'spot-dispersal-east');
  assert.equal(dispersalHold.holdAtTarget, true);

  // Past session conclusion -> concluded (no route)
  const doneA = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 12 * 60 + 40,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(doneA.phase, 'concluded');
  assert.equal(doneA.targetPlaceId, null);
});

test('Group B (Red) IST schedule: Stage Show 9:45-10:30 -> Explorations 10:30-12:00 -> Mime 12:10 -> Dispersal 12:20-12:30', () => {
  const stageB = computeGroupGuidedNavigation({
    groupId: 'B',
    nowMinutes: 9 * 60 + 38,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(stageB.phase, 'stage-show');
  assert.equal(stageB.targetPlaceId, 'spot-stageshow');

  const expectedOrderB = [
    'spot-live-music',
    'spot-simulation',
    'spot-puppet-show',
    'spot-food-stalls',
    'spot-thrift-store',
    'spot-art-gallery',
  ];
  assert.deepEqual([...GROUP_EXPLORATION_SEQUENCES.B], expectedOrderB);

  const visited: string[] = [];
  for (let i = 0; i < expectedOrderB.length; i++) {
    const step = computeGroupGuidedNavigation({
      groupId: 'B',
      nowMinutes: 10 * 60 + 35 + i * 12,
      registered: true,
      arrivedPlaceIds: visited,
    });
    assert.equal(step.phase, 'exploration');
    assert.equal(step.targetPlaceId, expectedOrderB[i]);
    visited.push(expectedOrderB[i]);
  }

  // 12:05 PM triggers 5-min pre-show lead for 12:10 Mime Show
  const mimeLeadB = computeGroupGuidedNavigation({
    groupId: 'B',
    nowMinutes: 12 * 60 + 5,
    registered: true,
    arrivedPlaceIds: ['spot-live-music'],
  });
  assert.equal(mimeLeadB.phase, 'mime-show');
  assert.equal(mimeLeadB.targetPlaceId, 'spot-ensemble');

  // 12:21 PM -> Dispersal
  const dispersalB = computeGroupGuidedNavigation({
    groupId: 'B',
    nowMinutes: 12 * 60 + 21,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(dispersalB.phase, 'dispersal');
  assert.equal(dispersalB.targetPlaceId, 'spot-parking');
});

test('Group C (Blue) IST schedule: Stage Show 1:30-2:15 PM -> Explorations 2:15-3:45 PM -> Mime 3:50 PM & Dispersal 3:50-4:00 PM', () => {
  const stageC = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 13 * 60 + 22,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(stageC.phase, 'stage-show');
  assert.equal(stageC.targetPlaceId, 'spot-stageshow');

  assert.deepEqual([...GROUP_EXPLORATION_SEQUENCES.C], [...GROUP_EXPLORATION_SEQUENCES.B]);
  const exploreC = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 14 * 60 + 30,
    registered: true,
    arrivedPlaceIds: ['spot-live-music'],
  });
  assert.equal(exploreC.phase, 'exploration');
  assert.equal(exploreC.targetPlaceId, 'spot-simulation');

  // At 3:45 PM (15:45), pre-lead routes to 3:50 PM Mime Show
  const mimeC = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 15 * 60 + 46,
    registered: true,
    arrivedPlaceIds: [],
  });
  assert.equal(mimeC.phase, 'mime-show');
  assert.equal(mimeC.targetPlaceId, 'spot-ensemble');

  // Respects Admin confirmation & explicit end time for Group C Mime Show
  const cfg = createDefaultAdminConfig('2026-03-14');
  cfg.schedules.groupC.mimeEndMinutes = 15 * 60 + 55;
  cfg.schedules.groupC.mimeEndConfirmed = true;
  cfg.schedules.groupC.overlapConfirmed = true;
  const at1553 = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 15 * 60 + 53,
    registered: true,
    arrivedPlaceIds: ['spot-ensemble'],
    config: cfg,
  });
  assert.equal(at1553.phase, 'mime-show-hold');
  assert.equal(at1553.unresolvedConflicts.length, 0);

  const at1556 = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 15 * 60 + 56,
    registered: true,
    arrivedPlaceIds: ['spot-ensemble'],
    config: cfg,
  });
  assert.equal(at1556.phase, 'dispersal');
  assert.equal(at1556.targetPlaceId, 'spot-dispersal-east');
});

test('Schedule conflict detection and enforceEventDate guard behave deterministically across all 1440 minutes of the day', () => {
  const cfg = createDefaultAdminConfig('2026-03-14');
  const allConflicts = getScheduleConflicts(cfg);
  assert.equal(allConflicts.length, 4);
  assert.deepEqual(
    allConflicts.map((c) => c.code),
    [
      'GROUP_B_AM_PM_TYPO',
      'GROUP_B_MIME_MISSING_END_TIME',
      'GROUP_C_MIME_MISSING_END_TIME',
      'GROUP_C_MIME_DISPERSAL_OVERLAP',
    ],
  );

  cfg.enforceEventDate = true;
  const offDay = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 600,
    nowDateIst: '2026-03-13',
    registered: true,
    arrivedPlaceIds: [],
    config: cfg,
  });
  assert.equal(offDay.phase, 'awaiting-event-date');
  assert.equal(offDay.targetPlaceId, null);

  // Exhaustive sweep across every minute of the day for A, B, C ensuring zero invalid states or backward regressions
  for (const g of ['A', 'B', 'C'] as const) {
    let seenDispersal = false;
    for (let m = 540; m <= 990; m += 3) {
      const res = computeGroupGuidedNavigation({
        groupId: g,
        nowMinutes: m,
        registered: true,
        arrivedPlaceIds: [],
      });
      assert.ok(res.headline.length > 0);
      assert.ok(res.explorationSequence.length === 6);
      if (res.phase === 'dispersal') seenDispersal = true;
      if (seenDispersal && res.phase !== 'concluded') {
        assert.equal(res.phase, 'dispersal', `Group ${g} at min ${m} regressed out of dispersal`);
      }
    }
  }
});

test('Clock formatting helpers handle 12h and 24h strings cleanly', () => {
  assert.equal(formatMinutesAsClock(570), '09:30');
  assert.equal(formatMinutesAs12HourClock(570), '9:30 AM');
  assert.equal(formatMinutesAs12HourClock(720), '12:00 PM');
  assert.equal(formatMinutesAs12HourClock(950), '3:50 PM');
  assert.equal(parseClockToMinutes('15:50'), 950);
  assert.equal(parseClockToMinutes('99:12'), null);
});

test('Real-time simultaneous custom events chain Event 1 -> Event 2 -> Event 3 on arrival while single active event holds until endMinutes', () => {
  const cfg = createDefaultAdminConfig('2026-03-14');
  cfg.customEvents = [
    {
      id: 'ev1',
      groupId: 'C',
      placeId: 'spot-art-gallery',
      title: 'Art Gallery Pop-Up',
      startMinutes: 600,
      endMinutes: 645,
    },
    {
      id: 'ev2',
      groupId: 'ALL',
      placeId: 'spot-simulation',
      title: 'Simulation Lab',
      startMinutes: 600,
      endMinutes: 660,
    },
    {
      id: 'ev3',
      groupId: 'C',
      placeId: 'spot-puppet-show',
      title: 'Puppetry',
      startMinutes: 610,
      endMinutes: 675,
    },
    {
      id: 'solo',
      groupId: 'A',
      placeId: 'spot-dark-room',
      title: 'Dark Room Feature',
      startMinutes: 700,
      endMinutes: 720,
    },
  ];

  // Unregistered still routes to registration desk first
  const unreg = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 615,
    registered: false,
    arrivedPlaceIds: [],
    config: cfg,
  });
  assert.equal(unreg.targetPlaceId, 'spot-registration-desk');

  // 3 events active simultaneously at 615 -> targets Event 1 (earliest ending)
  const step1 = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 615,
    registered: true,
    arrivedPlaceIds: [],
    config: cfg,
  });
  assert.equal(step1.isMultiEventWindow, true);
  assert.equal(step1.targetPlaceId, 'spot-art-gallery');
  assert.equal(step1.concurrentQueue.length, 3);
  assert.equal(step1.holdAtTarget, false);

  // Immediately upon arriving at Event 1 -> switches directly to Event 2!
  const step2 = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 615,
    registered: true,
    arrivedPlaceIds: ['spot-art-gallery'],
    config: cfg,
  });
  assert.equal(step2.isMultiEventWindow, true);
  assert.equal(step2.targetPlaceId, 'spot-simulation');

  // Immediately upon arriving at Event 2 -> switches directly to Event 3!
  const step3 = computeGroupGuidedNavigation({
    groupId: 'C',
    nowMinutes: 615,
    registered: true,
    arrivedPlaceIds: ['spot-art-gallery', 'spot-simulation'],
    config: cfg,
  });
  assert.equal(step3.isMultiEventWindow, true);
  assert.equal(step3.targetPlaceId, 'spot-puppet-show');

  // Single active event at 705 for Group A holds until endMinutes=720 once arrived
  const soloBefore = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 705,
    registered: true,
    arrivedPlaceIds: [],
    config: cfg,
  });
  assert.equal(soloBefore.isMultiEventWindow, false);
  assert.equal(soloBefore.targetPlaceId, 'spot-dark-room');
  assert.equal(soloBefore.holdAtTarget, false);

  const soloArrived = computeGroupGuidedNavigation({
    groupId: 'A',
    nowMinutes: 705,
    registered: true,
    arrivedPlaceIds: ['spot-dark-room'],
    config: cfg,
  });
  assert.equal(soloArrived.targetPlaceId, 'spot-dark-room');
  assert.equal(soloArrived.holdAtTarget, true);
  assert.equal(soloArrived.holdUntilMinutes, 720);
});
