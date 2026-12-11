import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(process.env.HOME, 'hermit-sandbox');
let backupInProgress = false;

export async function getBackupStatus() {
  try {
    const { stdout: logOut } = await execFileAsync('git', ['log', '-1', '--format=%h|%cd|%s', '--date=short'], { cwd: ROOT });
    const [hash, date, message] = logOut.trim().split('|');
    const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], { cwd: ROOT });
    return { ok: true, lastCommit: { hash, date, message }, pendingChanges: statusOut.trim().length > 0 };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function triggerGitBackup(reason = 'auto-backup from web UI') {
  if (backupInProgress) return { ok: false, skipped: true, message: 'Yedekleme zaten devam ediyor.' };
  backupInProgress = true;
  try {
    await execFileAsync('git', ['add', '.'], { cwd: ROOT });
    const { stdout: diffOut } = await execFileAsync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT });
    const changedFiles = diffOut.trim().split('\n').filter(Boolean);
    if (changedFiles.length === 0) return { ok: true, pushed: false, message: 'Değişiklik yok, GitHub zaten güncel.' };
    await execFileAsync('git', ['commit', '-m', `chore(backup): ${reason}`], { cwd: ROOT });
    await execFileAsync('git', ['push', 'origin', 'main'], { cwd: ROOT, timeout: 25000 });
    return { ok: true, pushed: true, changedFiles, message: `GitHub yedeklendi (${changedFiles.length} dosya).`, status: await getBackupStatus() };
  } catch (err) {
    return { ok: false, pushed: false, error: err.stderr || err.message };
  } finally {
    backupInProgress = false;
  }
}
