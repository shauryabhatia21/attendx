export {
  getFirebaseApp,
  getFirebaseAppCheckSiteKey,
  getFirebaseAuth,
  getFirebaseDb,
  getFirebaseOptions,
  getFirebaseVapidKey,
  isEmulatorEnabled,
  isFirebaseConfigured,
  requireFirebaseAuth,
  requireFirebaseDb,
} from './config';

export {
  changeUserPassword,
  deleteCurrentAuthUser,
  mapAuthErrorMessage,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
} from './authService';

export {
  DEFAULT_USER_SETTINGS,
  addSubject,
  addTimetableSlot,
  createAttendanceRepo,
  deleteAllUserData,
  deleteSubject,
  deleteTimetableSlot,
  exportAllUserData,
  fetchAttendanceHistoryPage,
  resetSemesterData,
  saveOnboardingSetup,
  saveUserSettings,
  subscribeAttendanceLogsByDate,
  subscribeProfile,
  subscribeSemesterAttendanceLogs,
  subscribeSettings,
  subscribeSubjects,
  subscribeTimetable,
  toggleOrSetAttendance,
  updateProfile,
  updateSubject,
  updateTimetableSlot,
  type AttendanceHistoryFilter,
  type AttendanceHistoryPage,
  type OnboardingSetupInput,
  type OnboardingSetupResult,
  type OnboardingSubjectDraft,
  type ToggleAttendanceInput,
  type ToggleAttendanceResult,
} from './attendanceRepo';

export {
  registerWebPushMessaging,
  type ForegroundPushPayload,
} from './messagingService';

export {
  checkSystemHealth,
  type DetailedHealthCheckResult,
} from './healthService';
