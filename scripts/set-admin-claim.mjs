import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const require = createRequire(import.meta.url);

function loadFirebaseAdmin() {
  const functionsModules = path.resolve(
    process.cwd(),
    'functions/node_modules/firebase-admin'
  );
  if (existsSync(functionsModules)) {
    return require(functionsModules);
  }
  return require('firebase-admin');
}

function parseArg(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

async function main() {
  const email = (parseArg('--email') || '').trim().toLowerCase();
  const serviceAccountPath =
    parseArg('--service-account') || process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
  const revoke = process.argv.includes('--revoke');

  if (!email) {
    console.error(
      'Usage: node scripts/set-admin-claim.mjs --email <admin-email> [--service-account <path/to/serviceAccountKey.json>] [--revoke]'
    );
    process.exit(1);
  }

  const admin = loadFirebaseAdmin();

  if (serviceAccountPath) {
    const resolved = path.resolve(process.cwd(), serviceAccountPath);
    const serviceAccount = JSON.parse(readFileSync(resolved, 'utf8'));
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
  } else {
    admin.initializeApp();
  }

  const user = await admin.auth().getUserByEmail(email);
  const nextClaims = revoke ? { role: 'student' } : { role: 'admin' };
  await admin.auth().setCustomUserClaims(user.uid, nextClaims);

  await admin.firestore().doc(`accountDirectory/${user.uid}`).set(
    {
      uid: user.uid,
      email: user.email || email,
      displayName: user.displayName || email.split('@')[0],
      role: revoke ? 'student' : 'admin',
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  console.log(
    `Updated custom claims for ${email} (uid=${user.uid}): role=${nextClaims.role}. Sign out and sign back in to refresh your ID token.`
  );
}

main().catch((err) => {
  console.error('Failed to update admin claim:', err);
  process.exit(1);
});
