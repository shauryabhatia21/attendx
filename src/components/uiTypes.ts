import type { UseAuthState } from '../hooks/useAuth';
import type {
  AttendanceStatus,
  AvatarStyleId,
  DayOfWeek,
  ThemeMode,
  TimetableSlot,
} from '../types/domain';
import type {
  AdminFirebaseOverviewResult,
  createAttendanceRepo,
  DetailedHealthCheckResult,
  OtpBackendHealthStatus,
  OtpClientService,
  LoginActivityEvent,
  TrackedUserAccount,
} from '../services/firebase';

export type AttendanceRepo = ReturnType<typeof createAttendanceRepo>;
export type { DetailedHealthCheckResult };

export type AppTab = 'home' | 'timetable' | 'bunk' | 'analytics' | 'backend' | 'settings';

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'error';
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

export interface AppDependencies {
  repo?: AttendanceRepo;
  authHook?: () => UseAuthState;
  clock?: () => Date;
  checkHealth?: (options?: { timeoutMs?: number }) => Promise<DetailedHealthCheckResult>;
  otpClient?: OtpClientService;
  checkOtpHealth?: () => Promise<OtpBackendHealthStatus>;
  checkAdminOverview?: (params?: {
    adminToken?: string;
    idToken?: string;
  }) => Promise<AdminFirebaseOverviewResult | null>;
  adminTracking?: {
    users: TrackedUserAccount[];
    events: LoginActivityEvent[];
  };
  initialTab?: AppTab;
  initialTheme?: ThemeMode;
}

export interface OptimisticToggleHandler {
  (
    slot: Pick<TimetableSlot, 'id' | 'subjectId' | 'startTime' | 'endTime' | 'room' | 'faculty'>,
    subjectName: string,
    dateKey: string,
    action: AttendanceStatus | null | 'toggle',
    currentStatus: AttendanceStatus | null
  ): Promise<void>;
}

export const SUBJECT_COLORS = [
  '#D7193F',
  '#981032',
  '#B87324',
  '#0F766E',
  '#1F2937',
  '#E11D48',
  '#15803D',
  '#57534E',
] as const;

export const AVATAR_COLORS = [
  '#D7193F',
  '#981032',
  '#B87324',
  '#0F766E',
  '#3451D1',
  '#7C3AED',
  '#171717',
  '#57534E',
] as const;

export type { AvatarStyleId };

export interface CharacterAvatarSpec {
  id: AvatarStyleId;
  gender: 'boy' | 'girl';
  accessibleLabel: string;
  skin: string;
  skinShadow: string;
  hair: string;
  hairHighlight: string;
  eyeIris: string;
  shirt: string;
  shirtTrim: string;
  lipColor?: string;
  hairVariant:
  | 'crop-fade'
  | 'tousled'
  | 'cap'
  | 'curly-taper'
  | 'sleek-bob'
  | 'long-wavy'
  | 'top-bun'
  | 'high-ponytail';
  hasBeard?: boolean;
  hasGlasses?: boolean;
  glassesTone?: string;
  hasBlush?: boolean;
  hasEarrings?: boolean;
  hasHoodieStrings?: boolean;
}

export const AVATAR_CHARACTERS: ReadonlyArray<CharacterAvatarSpec> = [
  // 4 Boys
  {
    id: 'boy-1',
    gender: 'boy',
    accessibleLabel: 'Boy avatar 1',
    skin: '#AC6543',
    skinShadow: '#8C4C2F',
    hair: '#3A2115',
    hairHighlight: '#593725',
    eyeIris: '#2F4D2A',
    shirt: '#EF5B3A',
    shirtTrim: '#C94123',
    lipColor: '#EF8B7E',
    hairVariant: 'crop-fade',
    hasBeard: true,
  },
  {
    id: 'boy-2',
    gender: 'boy',
    accessibleLabel: 'Boy avatar 2',
    skin: '#F3C5A3',
    skinShadow: '#DBA27D',
    hair: '#1E2436',
    hairHighlight: '#36415E',
    eyeIris: '#2563EB',
    shirt: '#D7193F',
    shirtTrim: '#9F1230',
    hairVariant: 'tousled',
    hasGlasses: true,
    glassesTone: '#1F2430',
    hasHoodieStrings: true,
  },
  {
    id: 'boy-3',
    gender: 'boy',
    accessibleLabel: 'Boy avatar 3',
    skin: '#CE8B63',
    skinShadow: '#AE6D47',
    hair: '#251B18',
    hairHighlight: '#473630',
    eyeIris: '#4E3424',
    shirt: '#0F766E',
    shirtTrim: '#0B5550',
    hairVariant: 'cap',
  },
  {
    id: 'boy-4',
    gender: 'boy',
    accessibleLabel: 'Boy avatar 4',
    skin: '#894D35',
    skinShadow: '#6D3A26',
    hair: '#1F1715',
    hairHighlight: '#3D2F2B',
    eyeIris: '#3E271E',
    shirt: '#3451D1',
    shirtTrim: '#23389B',
    hairVariant: 'curly-taper',
    hasBlush: true,
  },
  // 4 Girls
  {
    id: 'girl-1',
    gender: 'girl',
    accessibleLabel: 'Girl avatar 1',
    skin: '#F5C9AD',
    skinShadow: '#DEA37F',
    hair: '#352017',
    hairHighlight: '#5A3A2B',
    eyeIris: '#4B3124',
    shirt: '#7C3AED',
    shirtTrim: '#5B21B6',
    lipColor: '#C45B65',
    hairVariant: 'sleek-bob',
    hasBlush: true,
  },
  {
    id: 'girl-2',
    gender: 'girl',
    accessibleLabel: 'Girl avatar 2',
    skin: '#D6946B',
    skinShadow: '#B87650',
    hair: '#2B1B15',
    hairHighlight: '#50342A',
    eyeIris: '#3E2A20',
    shirt: '#E11D48',
    shirtTrim: '#9F1239',
    lipColor: '#B8505B',
    hairVariant: 'long-wavy',
    hasBlush: true,
    hasEarrings: true,
  },
  {
    id: 'girl-3',
    gender: 'girl',
    accessibleLabel: 'Girl avatar 3',
    skin: '#F7D2BA',
    skinShadow: '#E0AE8E',
    hair: '#3C251B',
    hairHighlight: '#634132',
    eyeIris: '#2E4C47',
    shirt: '#B87324',
    shirtTrim: '#8E5617',
    lipColor: '#C7656E',
    hairVariant: 'top-bun',
    hasGlasses: true,
    glassesTone: '#7C4A21',
    hasBlush: true,
  },
  {
    id: 'girl-4',
    gender: 'girl',
    accessibleLabel: 'Girl avatar 4',
    skin: '#AA6543',
    skinShadow: '#8B4D30',
    hair: '#1D181A',
    hairHighlight: '#3E3338',
    eyeIris: '#3D271E',
    shirt: '#0F766E',
    shirtTrim: '#0B5550',
    lipColor: '#BA5660',
    hairVariant: 'high-ponytail',
    hasBlush: true,
    hasEarrings: true,
  },
];

export const DAY_OPTIONS: ReadonlyArray<{ value: DayOfWeek; label: string; short: string }> = [
  { value: 1, label: 'Monday', short: 'Mon' },
  { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' },
  { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' },
  { value: 6, label: 'Saturday', short: 'Sat' },
  { value: 0, label: 'Sunday', short: 'Sun' },
];

export const ATTENDANCE_TARGET_PRESETS = [65, 70, 75, 80, 85] as const;

/**
 * Semantic progress bar fill aligned across Dashboard & Analytics charts:
 * empty -> neutral track, meets target -> emerald safe, slightly below -> amber,
 * more than 10% below target -> crimson alert.
 */
export function getAttendanceBarFill(
  hasConducted: boolean,
  pct: number | null,
  targetPct: number,
  gradientAngle: '90deg' | '180deg' = '90deg'
): string {
  if (!hasConducted || pct === null) return 'var(--border-strong)';
  if (pct >= targetPct) {
    return gradientAngle === '180deg'
      ? 'linear-gradient(180deg, #10b981 0%, var(--status-safe) 100%)'
      : 'linear-gradient(90deg, var(--status-safe) 0%, #10b981 100%)';
  }
  if (pct < targetPct - 10) {
    return gradientAngle === '180deg'
      ? 'linear-gradient(180deg, var(--accent-rose) 0%, var(--primary) 100%)'
      : 'linear-gradient(90deg, var(--accent-deep) 0%, var(--primary) 100%)';
  }
  return 'var(--status-warn)';
}
