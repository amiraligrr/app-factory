const fs = require('fs');
const path = require('path');
const { api, uploadImage } = require('./myket-lib.js');

const BASE_APPS = '/home/amiraligrr/Desktop/AppFactoryApps';

// Per-app publishing config: categoryId from Myket /api/categories, English title.
const CONFIG = {
  'سبک ساز': { categoryId: 4, titleEn: 'Sabk Saz', creatorSite: 'https://amiraligrr.ir' },
  'سندنویس افلاین موبایل با پشتیبانی ODT، جدول و فرمول ریاضی': { categoryId: 14, titleEn: 'Sandnevis', creatorSite: 'https://amiraligrr.ir' },
  'نقشه و دفتر سفر': { categoryId: 6, titleEn: 'Travel Map and Journal', creatorSite: 'https://amiraligrr.ir' },
  'خرج سفر دفتر خرج سفر و رویداد': { categoryId: 6, titleEn: 'Trip Expense', creatorSite: 'https://amiraligrr.ir' },
  'قرعه گروه': { categoryId: 11, titleEn: "Ghor'e Group", creatorSite: 'https://amiraligrr.ir' },
};

function cleanDescription(raw) {
  let t = String(raw || '').replace(/\r/g, '');
  // Remove a leading markdown H1 title if present
  t = t.replace(/^#\s+[^\n]+\n+/, '');
  // Strip markdown emphasis markers and heading hashes, keep human-readable text
  t = t.replace(/\*\*/g, '').replace(/^#{1,6}\s*/gm, '');
  // normalize bidi marks if any
  t = t.replace(/[\u200e\u200f]/g, '');
  t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.slice(0, 9500);
}

function loadApp(folderName) {
  const dir = path.join(BASE_APPS, folderName);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8'));
  const cfg = CONFIG[folderName] || {};
  const storeDescPath = path.join(dir, 'STORE_DESCRIPTION.md');
  const descPath = path.join(dir, 'DESCRIPTION.md');
  const rawDesc = fs.existsSync(storeDescPath) ? fs.readFileSync(storeDescPath, 'utf8') : fs.readFileSync(descPath, 'utf8');
  const description = cleanDescription(rawDesc);
  const iconPath = path.join(dir, 'app-icon.png');
  const screenshots = (meta.screenshots || []).filter(f => fs.existsSync(f));
  return { folderName, dir, meta, cfg, description, iconPath, screenshots, packageName: meta.packageName, appName: meta.appName, version: meta.version };
}

async function setBasicInfo(app) {
  const pkg = app.packageName;
  // upload icon
  const iconRes = await uploadImage(app.iconPath);
  if (!iconRes.url) throw new Error('icon upload failed: ' + iconRes.status + ' ' + iconRes.text.slice(0, 300));
  console.log('icon uploaded:', iconRes.url);
  const payload = {
    categoryId: app.cfg.categoryId,
    iconLink: iconRes.url,
    translationInfos: [
      { language: 'Fa', title: app.appName, description: app.description },
      { language: 'En', title: app.cfg.titleEn || '', description: '' },
    ],
    creatorEmail: 'creator@example.com',
    creatorSite: app.cfg.creatorSite || 'https://amiraligrr.ir',
    creatorPhone: '',
    appStores: [{ storeId: 1, price: 0 }],
  };
  const res = await api(`/api/applications/${pkg}/?lang=fa`, { method: 'PUT', json: payload });
  console.log('PUT basic info:', res.status, res.text.slice(0, 600));
  if (res.status < 200 || res.status >= 300) throw new Error('basic info save failed');
  return { iconUrl: iconRes.url, payload };
}

async function uploadScreenshots(app) {
  const pkg = app.packageName;
  const existing = await api(`/api/applications/${pkg}/resources?lang=fa`);
  const existingShots = (existing.json || []).filter(r => r.resourceType === 'ScreenShot' && r.editState !== 'Rejected');
  console.log('existing screenshots:', existingShots.length);
  if (existingShots.length >= 3) return existingShots;
  const shots = app.screenshots.slice(0, 10);
  if (shots.length < 3) throw new Error('need at least 3 screenshots, have ' + shots.length);
  const uploaded = [];
  for (const f of shots) {
    const r = await uploadImage(f);
    if (!r.url) throw new Error('screenshot upload failed: ' + path.basename(f) + ' ' + r.status + ' ' + r.text.slice(0, 200));
    uploaded.push({ file: path.basename(f), url: r.url });
    console.log('screenshot uploaded:', path.basename(f), '->', r.url);
  }
  const body = {
    reorder: false,
    items: uploaded.map(u => ({ id: null, resourceLink: u.url, action: 'Add' })),
  };
  const res = await api(`/api/applications/${pkg}/resources/screenshot?lang=fa`, { method: 'POST', json: body });
  console.log('POST screenshots:', res.status, res.text.slice(0, 800));
  if (res.status < 200 || res.status >= 300) throw new Error('screenshot save failed');
  return uploaded;
}

module.exports = { CONFIG, cleanDescription, loadApp, setBasicInfo, uploadScreenshots, BASE_APPS };
