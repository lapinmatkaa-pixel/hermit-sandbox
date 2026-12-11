import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

const ROOT = path.resolve(process.env.HOME, 'hermit-sandbox');
const CHROMIUM_BIN = ['/data/data/com.termux/files/usr/bin/chromium-browser', '/data/data/com.termux/files/usr/bin/chromium'].find((p) => fs.existsSync(p));
  ? '/data/data/com.termux/files/usr/bin/chromium-browser'
  : '/data/data/com.termux/files/usr/bin/chromium';

function notifyAndroid(title, content) {
  execFile('termux-notification', ['--title', title, '--content', content], () => {});
}

export async function runSandboxSession({
  profileName = 'default',
  uaKey = 'android_chrome',
  customUa = null,
  targetUrl = 'https://example.com',
  watchSelector = 'body',
  extractMode = 'text',
  saveExport = true,
  blockPatterns = ['doubleclick.net', 'googlesyndication.com', 'analytics']
}) {
  const currentPresets = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/ua-presets.json'), 'utf8'));
  const currentScript = fs.readFileSync(path.join(ROOT, 'scripts/custom-userscript.js'), 'utf8');
  const userAgent = customUa || currentPresets[uaKey] || currentPresets.android_chrome;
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

  const capturedStreams = new Set();

  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (/\.m3u8?(\?|$|#)/i.test(url)) {
      capturedStreams.add(url);
    }
    if (blockPatterns.some((pattern) => url.includes(pattern))) {
      return route.abort();
    }
    return route.continue();
  });

  await context.addInitScript(currentScript);

  const page = await context.newPage();
  page.on('request', (req) => {
    const url = req.url();
    if (/\.m3u8?(\?|$|#)/i.test(url)) {
      capturedStreams.add(url);
    }
  });

  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(extractMode === 'm3u' ? 2500 : 800);

  const pageTitle = await page.title();
  const locator = page.locator(watchSelector);
  let matchCount = await locator.count();

  let extractedData = null;

  if (extractMode === 'm3u') {
    const domStreams = await page.evaluate((sel) => {
      const root = document.querySelector(sel) || document.body;
      const found = new Set();
      const streamRegex = /https?:\/\/[^\s"'<>\\]+\.m3u8?(?:\?[^\s"'<>\\]*)?/gi;

      root.querySelectorAll('a[href], video[src], source[src], iframe[src]').forEach((el) => {
        const raw = el.getAttribute('href') || el.getAttribute('src');
        if (!raw) return;
        try {
          const abs = new URL(raw, location.href).href;
          if (/\.m3u8?(\?|$|#)/i.test(abs)) found.add(abs);
        } catch {}
      });

      const htmlMatches = document.documentElement.innerHTML.match(streamRegex) || [];
      htmlMatches.forEach((m) => found.add(m.replace(/\\\//g, '/')));

      return Array.from(found);
    }, watchSelector);

    domStreams.forEach((u) => capturedStreams.add(u));
    const allStreams = Array.from(capturedStreams);
    matchCount = allStreams.length;

    if (allStreams.length === 0) {
      extractedData = '#EXTM3U\n# Bu sayfada .m3u veya .m3u8 bağlantısı bulunamadı.';
    } else {
      const playlistLines = ['#EXTM3U'];
      allStreams.forEach((streamUrl, idx) => {
        const cleanTitle = `${pageTitle || 'Stream'} #${idx + 1}`.replace(/[\r\n,]/g, ' ');
        playlistLines.push(`#EXTINF:-1,${cleanTitle}`);
        playlistLines.push(`#EXTVLCOPT:http-user-agent=${userAgent}`);
        playlistLines.push(`#EXTVLCOPT:http-referrer=${targetUrl}`);
        playlistLines.push(streamUrl);
      });
      extractedData = playlistLines.join('\n');
    }
  } else if (extractMode === 'links') {
    extractedData = await page.evaluate((sel) => {
      const root = document.querySelector(sel) || document.body;
      return Array.from(root.querySelectorAll('a[href]'))
        .map((a) => ({ text: a.innerText.trim().replace(/\s+/g, ' '), href: a.href }))
        .filter((item) => item.href.startsWith('http'));
    }, watchSelector);
  } else if (extractMode === 'structured') {
    extractedData = await page.evaluate((sel) => {
      const root = document.querySelector(sel) || document.body;
      return Array.from(root.querySelectorAll('h1, h2, h3, p, li, article, tr'))
        .map((el) => ({ tag: el.tagName.toLowerCase(), text: el.innerText.trim().replace(/\s+/g, ' ') }))
        .filter((item) => item.text.length > 2);
    }, watchSelector);
  } else if (extractMode === 'html') {
    extractedData = matchCount > 0 ? await locator.first().innerHTML() : '';
  } else {
    const texts = matchCount > 0 ? await locator.allInnerTexts() : [];
    extractedData = texts.map((t) => t.trim()).filter(Boolean).join('\n\n---\n\n');
  }

  const fingerprintSource = typeof extractedData === 'string' ? extractedData : JSON.stringify(extractedData);
  const currentHash = crypto.createHash('sha256').update(fingerprintSource).digest('hex').slice(0, 12);
  const hashFile = path.join(ROOT, 'profiles', `${profileName}.hash`);
  const previousHash = fs.existsSync(hashFile) ? fs.readFileSync(hashFile, 'utf8').trim() : null;

  if (previousHash && previousHash !== currentHash) {
    notifyAndroid(`Web Monitor [${profileName}]`, `Değişiklik algılandı: ${targetUrl}`);
  }
  fs.writeFileSync(hashFile, currentHash);

  await context.storageState({ path: statePath });
  const appliedUa = await page.evaluate(() => navigator.userAgent);
  await browser.close();

  const resultPayload = {
    profileName,
    pageTitle,
    targetUrl,
    watchSelector,
    extractMode,
    matchCount,
    appliedUa,
    currentHash,
    changed: Boolean(previousHash && previousHash !== currentHash),
    extractedData
  };

  if (saveExport) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const exportFile = path.join(ROOT, 'exports', `${profileName}_${stamp}.json`);
    fs.writeFileSync(exportFile, JSON.stringify(resultPayload, null, 2));
    resultPayload.exportFile = path.basename(exportFile);
  }

  return resultPayload;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await runSandboxSession({
    profileName: process.argv[2] || 'work',
    uaKey: process.argv[3] || 'desktop_linux',
    targetUrl: process.argv[4] || 'https://httpbin.org/user-agent',
    watchSelector: process.argv[5] || 'body',
    extractMode: process.argv[6] || 'text'
  });
  console.log(JSON.stringify(result, null, 2));
}
