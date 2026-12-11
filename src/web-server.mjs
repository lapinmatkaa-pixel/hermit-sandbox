import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { runSandboxSession } from './sandbox-engine.mjs';
import { getBackupStatus, triggerGitBackup } from './git-backup.mjs';

const ROOT = path.resolve(process.env.HOME, 'hermit-sandbox');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PRESETS_PATH = path.join(ROOT, 'config/ua-presets.json');
const USERSCRIPT_PATH = path.join(ROOT, 'scripts/custom-userscript.js');
const PROFILES_DIR = path.join(ROOT, 'profiles');
const EXPORTS_DIR = path.join(ROOT, 'exports');
const PORT = 3000;

const readJsonBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (c) => (data += c));
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
});

const sendJson = (res, status, payload) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
};

async function getState() {
  const presets = JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
  const userscript = fs.readFileSync(USERSCRIPT_PATH, 'utf8');
  const profiles = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith('.json')).map((f) => {
    const name = f.replace('.json', '');
    const stat = fs.statSync(path.join(PROFILES_DIR, f));
    const hashPath = path.join(PROFILES_DIR, `${name}.hash`);
    return { name, sizeBytes: stat.size, hash: fs.existsSync(hashPath) ? fs.readFileSync(hashPath, 'utf8').trim() : '-', updatedAt: stat.mtime.toISOString() };
  });
  const exportsList = fs.existsSync(EXPORTS_DIR) ? fs.readdirSync(EXPORTS_DIR).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, 10) : [];
  return { presets, userscript, profiles, exportsList, backup: await getBackupStatus() };
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'));
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return sendJson(res, 200, await getState());
    if (req.method === 'GET' && url.pathname.startsWith('/api/exports/')) {
      const file = path.basename(url.pathname.replace('/api/exports/', ''));
      const fullPath = path.join(EXPORTS_DIR, file);
      if (!fs.existsSync(fullPath)) return sendJson(res, 404, { error: 'Dosya bulunamadı' });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"` });
      return res.end(fs.readFileSync(fullPath, 'utf8'));
    }
    if (req.method === 'POST' && url.pathname === '/api/run') {
      const b = await readJsonBody(req);
      const result = await runSandboxSession({
        profileName: (b.profileName || 'default').replace(/[^a-zA-Z0-9_-]/g, ''),
        uaKey: b.uaKey || 'android_chrome',
        customUa: b.customUa || null,
        targetUrl: b.targetUrl || 'https://httpbin.org/user-agent',
        watchSelector: b.watchSelector || 'body',
        extractMode: b.extractMode || 'text',
        saveExport: b.saveExport !== false
      });
      return sendJson(res, 200, { ok: true, result, state: await getState() });
    }
    if (req.method === 'POST' && url.pathname === '/api/presets') {
      const b = await readJsonBody(req);
      if (!b.key || !b.value) return sendJson(res, 400, { error: 'Anahtar ve değer gerekli' });
      const presets = JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
      presets[b.key.trim()] = b.value.trim();
      fs.writeFileSync(PRESETS_PATH, JSON.stringify(presets, null, 2));
      return sendJson(res, 200, { ok: true, backupResult: await triggerGitBackup(`update UA ${b.key.trim()}`), state: await getState() });
    }
    if (req.method === 'POST' && url.pathname === '/api/userscript') {
      const b = await readJsonBody(req);
      fs.writeFileSync(USERSCRIPT_PATH, b.code || '');
      return sendJson(res, 200, { ok: true, backupResult: await triggerGitBackup('update userscript'), state: await getState() });
    }
    if (req.method === 'POST' && url.pathname === '/api/backup') {
      return sendJson(res, 200, { ok: true, backupResult: await triggerGitBackup('manual backup'), state: await getState() });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/profiles/')) {
      const name = url.pathname.replace('/api/profiles/', '').replace(/[^a-zA-Z0-9_-]/g, '');
      for (const ext of ['.json', '.hash']) {
        const p = path.join(PROFILES_DIR, `${name}${ext}`);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
      return sendJson(res, 200, { ok: true, state: await getState() });
    }
    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`\n[+] Hermit Sandbox (Auto-Backup Aktif) hazır: http://localhost:${PORT}`));
