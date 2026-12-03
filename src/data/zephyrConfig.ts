export type ZephyrGroupId = 'A' | 'B' | 'C';
export type ZephyrRouteMode = 'green' | 'red' | 'blue';

export interface ZephyrGroupConfig {
  id: ZephyrGroupId;
  slug: string;
  label: string;
  routeMode: ZephyrRouteMode;
  colour: string;
  lightColour: string;
  registrationPlaceId: string;
  registrationName: string;
  explorationPlaceIds: readonly string[];
  reportingMinutes: number;
}

export const ZEPHYR_GROUPS: Record<ZephyrGroupId, ZephyrGroupConfig> = {
  A: {
    id: 'A',
    slug: 'group-a',
    label: 'Group A',
    routeMode: 'green',
    colour: '#16A34A',
    lightColour: '#86EFAC',
    registrationPlaceId: 'spot-registration-desk',
    registrationName: 'Yoga Pavilion Registration',
    explorationPlaceIds: [
      'spot-art-gallery',
      'spot-thrift-store',
      'spot-live-music',
      'spot-simulation',
      'spot-puppet-show',
      'spot-food-stalls',
    ],
    reportingMinutes: 9 * 60 + 20,
  },
  B: {
    id: 'B',
    slug: 'group-b',
    label: 'Group B',
    routeMode: 'red',
    colour: '#DC2626',
    lightColour: '#FCA5A5',
    registrationPlaceId: 'spot-simulation-pathway',
    registrationName: 'Red Registration · Simulation Pathway',
    explorationPlaceIds: [
      'spot-live-music',
      'spot-simulation',
      'spot-puppet-show',
      'spot-food-stalls',
      'spot-thrift-store',
      'spot-art-gallery',
    ],
    reportingMinutes: 9 * 60 + 30,
  },
  C: {
    id: 'C',
    slug: 'group-c',
    label: 'Group C',
    routeMode: 'blue',
    colour: '#2563EB',
    lightColour: '#93C5FD',
    registrationPlaceId: 'spot-registration-desk',
    registrationName: 'Yoga Pavilion Registration',
    explorationPlaceIds: [
      'spot-live-music',
      'spot-simulation',
      'spot-puppet-show',
      'spot-food-stalls',
      'spot-thrift-store',
      'spot-art-gallery',
    ],
    reportingMinutes: 13 * 60 + 15,
  },
};

export function groupIdFromPath(pathname: string): ZephyrGroupId {
  const path = pathname.toLowerCase();
  if (path === '/group-b' || path.startsWith('/group-b/')) return 'B';
  if (path === '/group-c' || path.startsWith('/group-c/')) return 'C';
  if (path.includes('red')) return 'B';
  if (path.includes('blue')) return 'C';
  return 'A';
}

export function isAdminPath(pathname: string): boolean {
  return pathname.toLowerCase().startsWith('/admin');
}

export const ZEPHYR_TIME_ZONE = 'Asia/Kolkata';

export function getMinutesInKolkata(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: ZEPHYR_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function getDateInKolkata(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZEPHYR_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const ZEPHYR_SCHEDULE_NOTES = {
  groupBExplorationEnd: {
    minutes: 12 * 60,
    confirmed: false,
    message: 'Group B source timetable shows 12:00 AM, which conflicts with the 12:10 PM Mime Show. Administrator confirmation is required before the noon transition.',
  },
  groupCMimeAndDispersal: {
    minutes: 15 * 60 + 50,
    resolution: null as 'mime-then-dispersal' | 'dispersal-only' | null,
    message: 'Group C lists Mime Show and dispersal as beginning at 3:50 PM. Administrator must choose the intended priority before live navigation reaches this point.',
  },
};

export const DEFAULT_ARRIVAL_REQUIREMENTS = {
  maximumReportedAccuracyMeters: 3,
  consecutiveReadings: 3,
  destinationRadiusMeters: 8,
  maximumReadingAgeMs: 8_000,
} as const;
