import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import { runSandboxSession } from './sandbox-engine.mjs';

const ROOT = path.resolve(process.env.HOME, 'hermit-sandbox');
const PRESETS_PATH = path.join(ROOT, 'config/ua-presets.json');
const PROFILES_DIR = path.join(ROOT, 'profiles');

function loadPresets() {
  return JSON.parse(fs.readFileSync(PRESETS_PATH, 'utf8'));
}

function savePreset(key, value) {
  const presets = loadPresets();
  presets[key] = value;
  fs.writeFileSync(PRESETS_PATH, JSON.stringify(presets, null, 2));
}

function listProfiles() {
  return fs.readdirSync(PROFILES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace('.json', ''));
}

async function interactiveMenu() {
  const rl = readline.createInterface({ input, output });
  try {
    while (true) {
      const presets = loadPresets();
      const profiles = listProfiles();
      console.log('\n=== HERMIT TERMUX SANDBOX KONTROL MERKEZİ ===');
      console.log(`Aktif Profiller: ${profiles.length ? profiles.join(', ') : 'Yok'}`);
      console.log('1) Sandbox Oturumu Başlat (URL + Profil + UA)');
      console.log('2) Yeni Özel User-Agent Önayarı Kaydet');
      console.log('3) Kayıtlı User-Agent Önayarlarını Listele');
      console.log('4) Web Monitör Başlat (Sürekli DOM İzleme)');
      console.log('5) Profil Sıfırla / Sil');
      console.log('0) Çıkış');

      const choice = (await rl.question('\nSeçiminiz: ')).trim();

      if (choice === '0') break;

      if (choice === '1') {
        const profileName = (await rl.question('Profil adı (örn. work, personal): ')).trim() || 'default';
        console.log('Mevcut UA anahtarları:', Object.keys(presets).join(', '));
        const uaKey = (await rl.question('UA anahtarı (varsayılan android_chrome): ')).trim() || 'android_chrome';
        const targetUrl = (await rl.question('Hedef URL: ')).trim() || 'https://httpbin.org/user-agent';
        const watchSelector = (await rl.question('İzlenecek CSS seçici (varsayılan body): ')).trim() || 'body';

        console.log('\n[*] İzole Sandbox oturumu çalıştırılıyor...');
        const res = await runSandboxSession({ profileName, uaKey, targetUrl, watchSelector });
        console.log(JSON.stringify(res, null, 2));
      } else if (choice === '2') {
        const key = (await rl.question('Yeni önayar kısa adı (örn. smart_tv): ')).trim();
        const val = (await rl.question('User-Agent metni: ')).trim();
        if (key && val) {
          savePreset(key, val);
          console.log(`[+] "${key}" önayarı kaydedildi.`);
        }
      } else if (choice === '3') {
        console.log('\n--- Kayıtlı User-Agent Önayarları ---');
        for (const [k, v] of Object.entries(presets)) {
          console.log(`• ${k}: ${v}`);
        }
      } else if (choice === '4') {
        const profileName = (await rl.question('Monitör profil adı: ')).trim() || 'monitor';
        const targetUrl = (await rl.question('İzlenecek URL: ')).trim();
        const watchSelector = (await rl.question('CSS seçici (varsayılan body): ')).trim() || 'body';
        const sec = parseInt((await rl.question('Kontrol aralığı (saniye, varsayılan 60): ')).trim(), 10) || 60;

        console.log(`\n[*] Web Monitör aktif (${sec}s aralık). Durdurmak için CTRL+C.`);
        while (true) {
          const res = await runSandboxSession({ profileName, targetUrl, watchSelector });
          console.log(`[${new Date().toLocaleTimeString()}] Hash: ${res.currentHash} | Değişiklik: ${res.changed}`);
          await new Promise((r) => setTimeout(r, sec * 1000));
        }
      } else if (choice === '5') {
        const target = (await rl.question('Silinecek profil adı: ')).trim();
        for (const ext of ['.json', '.hash']) {
          const p = path.join(PROFILES_DIR, `${target}${ext}`);
          if (fs.existsSync(p)) fs.unlinkSync(p);
        }
        console.log(`[+] "${target}" profili temizlendi.`);
      }
    }
  } finally {
    rl.close();
  }
}

interactiveMenu();
