# AttendX

**Track. Plan. Stay Safe.**  
**Designed & Created by Shaurya Bhatia**

AttendX is a responsive web application and Capacitor-packaged Android app backed by Firebase Authentication, Cloud Firestore, Firebase Cloud Messaging, App Check, and Cloud Functions.

---

## Key Features

- **Onboarding & Semester Setup:** Captures full name, college name, course, branch, semester, academic session, attendance requirement slider, working days, subjects, and weekly Monday–Sunday timetable slots.
- **Dashboard & One-Tap Attendance:** Animated progress ring with `On Track` / `At Risk` status, real weekly trend delta, live next-class countdown, Present/Absent/Cancelled marking with duplicate prevention, explicit **Undo**, optimistic UI with rollback, and clickable **Subject Details** modal.
- **Bunk Calculator & Leave Simulator:** Instant simulations for missing 1/2/5 classes, a complete day, a complete week, attending next 5/10 classes, and custom date-range leave recovery predictions.
- **Analytics & History:** Weekly and monthly bar charts, cumulative attendance trends, attended vs absent vs cancelled donut chart, subject-wise breakdown, semester projections, and filterable/cursor-paginated attendance history.
- **Automated Reminders & Alerts:** 10-minute pre-class reminders, below-target and recovery alerts, daily attendance summary, and weekly reports via Web Notifications, Capacitor Local Notifications (7-day rolling Android schedule), and Firebase Cloud Messaging / Cloud Functions.
- **Theme Engine:** FOUC-free Light (`#F7F3EB`), Dark (`#101113`), and System themes with `#D7193F` / `#E51D45` crimson accents and bundled `Manrope` + `Inter` fonts.

---

## Local Setup

1. Install root and Cloud Functions dependencies:
   ```bash
   npm install
   npm --prefix functions install
   ```
2. Configure `.env.local` from `.env.example` with your Firebase Web App credentials (`VITE_FIREBASE_*`, optional `VITE_FIREBASE_VAPID_KEY`, optional `VITE_FIREBASE_APPCHECK_SITE_KEY`).
3. Run the web development server:
   ```bash
   npm run dev
   ```

---

## Firebase Deployment

1. Select or attach your Firebase project in `.firebaserc`.
2. Deploy Firestore security rules, composite indexes, Cloud Functions, and Hosting:
   ```bash
   npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes
   npx -y firebase-tools@latest deploy --only functions
   npm run build
   npx -y firebase-tools@latest deploy --only hosting
   ```

---

## Android Packaging (Capacitor)

1. Build and sync web assets to Android:
   ```bash
   npm run mobile:sync
   ```
2. Place your Firebase `google-services.json` inside `android/app/` for remote FCM push notifications (local offline 10-minute alarms work out of the box).
3. Open `android/` in Android Studio:
   ```bash
   npx cap open android
   ```

---

## Verification

- `npm run typecheck`
- `npm run lint`
- `npm run test:unit`
- `npm run test:emulator` *(requires Java 21+ and `firebase-tools`)*
- `npm --prefix functions run build`
- `npm run build`
