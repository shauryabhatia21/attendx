import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

function main() {
  const env = { ...process.env };
  if (!env.XDG_CONFIG_HOME) {
    env.XDG_CONFIG_HOME = path.join(os.tmpdir(), 'attendx-xdg');
  }

  const javaCheck = spawnSync('java', ['-version'], {
    env,
    encoding: 'utf8',
    stdio: 'pipe',
  });

  if (javaCheck.error || javaCheck.status !== 0) {
    console.error(
      [
        '[attendx] Java 21+ is required to run the Firebase Firestore & Auth emulators.',
        'Install OpenJDK 21 locally (e.g. `winget install Microsoft.OpenJDK.21` on Windows or `brew install openjdk@21` on macOS) and ensure `java` is on PATH.',
        'Offline unit and UI tests remain available via: npm run test:unit',
      ].join('\n')
    );
    process.exit(1);
  }

  const javaOutput = `${javaCheck.stdout ?? ''}\n${javaCheck.stderr ?? ''}`;
  const versionMatch = javaOutput.match(/version\s+"(\d+)(?:\.\d+)?/);
  if (versionMatch) {
    const major = Number.parseInt(versionMatch[1], 10);
    if (Number.isFinite(major) && major < 21) {
      console.error(
        `[attendx] Detected Java ${major}, but Firebase CLI emulators require Java 21+. Please upgrade OpenJDK to 21 or newer.`
      );
      process.exit(1);
    }
  }

  const isWindows = process.platform === 'win32';
  const firebaseBin = isWindows ? 'firebase.cmd' : 'firebase';
  const result = spawnSync(
    firebaseBin,
    ['emulators:exec', '--only', 'auth,firestore', 'npm run test:integration'],
    {
      env,
      stdio: 'inherit',
      shell: isWindows,
    }
  );

  if (result.error) {
    console.error(`[attendx] Failed to launch Firebase emulators: ${result.error.message}`);
    process.exit(1);
  }

  process.exit(result.status ?? 1);
}

main();
