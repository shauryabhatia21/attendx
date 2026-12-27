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
  GoogleRedirectStartedError,
  changeUserPassword,
  consumeGoogleRedirectResult,
  deleteCurrentAuthUser,
  mapAuthErrorMessage,
  reloadFirebaseUser,
  sendFirebaseEmailVerification,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
  updateAuthDisplayName,
} from './authService';

export {
  DEFAULT_USER_SETTINGS,
  addSubject,
  addTimetableSlot,
  clearSetupDraft,
  createAttendanceRepo,
  deleteAllUserData,
  deleteSubject,
  deleteTimetableSlot,
  exportAllUserData,
  fetchAttendanceHistoryPage,
  resetSemesterData,
  saveOnboardingSetup,
  saveSetupDraft,
  saveUserSettings,
  subscribeAttendanceLogsByDate,
  subscribeProfile,
  subscribeSemesterAttendanceLogs,
  subscribeSettings,
  subscribeSetupDraft,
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

export {
  checkOtpBackendHealth,
  clearVerifiedOtpSession,
  defaultOtpClientService,
  getSignInKey,
  readVerifiedOtpSession,
  saveVerifiedOtpSession,
  sendEmailOtpRequest,
  verifyEmailOtpRequest,
  type OtpBackendHealthStatus,
  type OtpChallengeState,
  type OtpClientService,
  type OtpFlowMode,
  type VerifiedOtpSessionRecord,
} from './otpService';

export {
  deleteTrackedUserDirectoryEntry,
  recordAuthActivity,
  subscribeAdminLoginEvents,
  subscribeAdminUserDirectory,
  syncTrackedProfileMetadata,
  type ClientPlatform,
  type LoginActivityEvent,
  type TrackedAuthProvider,
  type TrackedLoginEventType,
  type TrackedLoginStatus,
  type TrackedUserAccount,
} from './trackingRepo';

export {
  clearStoredAdminSession,
  fetchAdminFirebaseOverview,
  readStoredAdminSession,
  saveStoredAdminSession,
  verifyAdminCredentials,
  verifyAdminSession,
  type AdminFirebaseOverviewResult,
  type AdminSessionCheckResult,
  type AdminSessionRecord,
} from './adminAuthService';
