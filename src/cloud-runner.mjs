import fs from 'node:fs';
import path from 'node:path';
import { runSandboxSession } from './sandbox-engine.mjs';

const ROOT = path.resolve(process.cwd());
const JOBS_PATH = path.join(ROOT, 'config/jobs.json');
const OUTPUT_DIR = path.join(ROOT, 'output');

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
const jobs = JSON.parse(fs.readFileSync(JOBS_PATH, 'utf8'));

for (const job of jobs) {
  console.log(`[>] Çalıştırılıyor: ${job.id} (${job.targetUrl})`);
  try {
    const res = await runSandboxSession({
      profileName: job.profileName || 'cloud_default',
      uaKey: job.uaKey || 'android_chrome',
      targetUrl: job.targetUrl,
      watchSelector: job.watchSelector || 'body',
      extractMode: job.extractMode || 'm3u',
      saveExport: false
    });
    const outName = job.outputFile || `${job.id}.${job.extractMode === 'm3u' ? 'm3u' : 'json'}`;
    const content = typeof res.extractedData === 'string'
      ? res.extractedData
      : JSON.stringify(res, null, 2);
    fs.writeFileSync(path.join(OUTPUT_DIR, outName), content);
    console.log(`[+] Kaydedildi: output/${outName} (Eşleşme: ${res.matchCount})`);
  } catch (err) {
    console.error(`[!] Hata (${job.id}):`, err.message);
  }
}
