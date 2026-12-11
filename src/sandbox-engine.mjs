import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

const ROOT = path.resolve(process.env.HOME, 'hermit-sandbox');
const CHROMIUM_BIN = fs.existsSync('/data/data/com.termux/files/usr/bin/chromium-browser')
  ? '/data/data/com.termux/files/usr/bin/chromium-browser'
  : '/data/data/com.termux/files/usr/bin/chromium';
const PRESETS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/ua-presets.json'), 'utf8'));
const USERSCRIPT = fs.readFileSync(path.join(ROOT, 'scripts/custom-userscript.js'), 'utf8');

function notifyAndroid(title, content) {
  execFile('termux-notification', ['--title', title, '--content', content], () => {});
}

export async function runSandboxSession({
  profileName = 'default',
  uaKey = 'android_chrome',
  customUa = null,
  targetUrl = 'https://example.com',
  watchSelector = 'body',
  blockPatterns = ['doubleclick.net', 'googlesyndication.com', 'analytics']
}) {
  const userAgent = customUa || PRESETS[uaKey] || PRESETS.android_chrome;
  const statePath = path.join(ROOT, 'profiles', `${profileName}.json`);
  const hasState = fs.existsSync(statePath);

  const browser = await chromium.launch({
    executablePath: CHROMIUM_BIN,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  const context = await browser.newContext({
    userAgent,
    storageState: hasState ? statePath : undefined,
    viewport: { width: 412, height: 915 }
  });

  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (blockPatterns.some((pattern) => url.includes(pattern))) {
      return route.abort();
    }
    return route.continue();
  });

  await context.addInitScript(USERSCRIPT);

  const page = await context.newPage();
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

  const contentText = await page.locator(watchSelector).innerText();
  const currentHash = crypto.createHash('sha256').update(contentText).digest('hex').slice(0, 12);
  const hashFile = path.join(ROOT, 'profiles', `${profileName}.hash`);
  const previousHash = fs.existsSync(hashFile) ? fs.readFileSync(hashFile, 'utf8').trim() : null;

  if (previousHash && previousHash !== currentHash) {
    notifyAndroid(`Web Monitor [${profileName}]`, `Değişiklik algılandı: ${targetUrl}`);
  }
  fs.writeFileSync(hashFile, currentHash);

  await context.storageState({ path: statePath });

  const appliedUa = await page.evaluate(() => navigator.userAgent);
  await browser.close();

  return { profileName, appliedUa, currentHash, changed: Boolean(previousHash && previousHash !== currentHash) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await runSandboxSession({
    profileName: process.argv[2] || 'work',
    uaKey: process.argv[3] || 'desktop_linux',
    targetUrl: process.argv[4] || 'https://httpbin.org/user-agent',
    watchSelector: 'pre'
  });
  console.log(JSON.stringify(result, null, 2));
}
