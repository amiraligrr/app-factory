const fs = require('fs');
const path = require('path');
const { captureToken, api } = require('./tapsell-api.js');

const ICONS = '/home/amiraligrr/Desktop/AppFactoryAI/docs/examples/tapsell/icons';
const APPS = [
  { pkg: 'ir.appfactory.appuywpu3ri', name: 'سبک ساز', icon: 'ir.appfactory.appuywpu3ri.png' },
  { pkg: 'ir.appfactory.apptgaom3v2', name: 'سندنویس افلاین موبایل با پشتیبانی ODT، جدول و فرمول ریاضی', icon: 'ir.appfactory.apptgaom3v2.png' },
  { pkg: 'ir.appfactory.appangxothh', name: 'نقشه و دفتر سفر', icon: 'ir.appfactory.appangxothh.png' },
  { pkg: 'ir.appfactory.app10491kjt', name: 'خرج سفر: دفتر خرج سفر و رویداد', icon: 'ir.appfactory.app10491kjt.png' },
  { pkg: 'ir.appfactory.app35ngvgc2', name: 'همراه دارو', icon: 'ir.appfactory.app35ngvgc2.png' },
];
const ZONES = [
  { name: 'بنر استاندارد', mediaTypes: ['BANNER'], type: 'BANNER' },
  { name: 'بنر همسان', mediaTypes: ['BANNER'], type: 'NATIVE' },
  { name: 'ویدیو جایزه‌ای', mediaTypes: ['VIDEO'], type: 'REWARDED' },
];

async function uploadLogo(token, filePath, pkg) {
  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'image/png' }), `${pkg}.png`);
  form.append('category', 'APP_LOGO');
  const res = await fetch('https://webapi-v2.tapsell.ir/web/user/file/', {
    method: 'POST',
    headers: {
      authorization: token,
      origin: 'https://app.tapsell.ir',
      referer: 'https://app.tapsell.ir/apps/new',
      accept: 'application/json',
    },
    body: form,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  if (res.status !== 200 || !json?.url) throw new Error(`logo upload failed ${res.status}: ${text.slice(0,300)}`);
  return json.url;
}

(async () => {
  const token = await captureToken();
  console.log('token captured');
  const list = await api(token, '/user/api/v2/app?startDate=2026-12-20T20%3A30%3A00.000Z&endDate=2026-12-27T20%3A29%3A59.999Z&page=0&size=100');
  if (list.status !== 200) throw new Error('list failed ' + list.status + ' ' + list.text.slice(0,200));
  const existing = new Map((list.json?.content || []).map(x => [x.info.packageName, x.info.id]));
  console.log('existing apps:', [...existing.keys()].join(', '));
  const report = [];
  for (const app of APPS) {
    console.log('\n===', app.name, app.pkg);
    let id = existing.get(app.pkg);
    if (!id) {
      const logoUrl = await uploadLogo(token, path.join(ICONS, app.icon), app.pkg);
      console.log('logo uploaded:', logoUrl);
      const create = await api(token, '/user/api/v2/app', {
        method: 'POST',
        json: { logoUrl, name: app.name, packageName: app.pkg, platform: 'Android', zones: [] },
      });
      console.log('create app:', create.status, create.text.slice(0,400));
      if (create.status !== 200 || !create.json?.id) throw new Error('create app failed for ' + app.pkg);
      id = create.json.id;
      existing.set(app.pkg, id);
    } else {
      console.log('already exists, id=', id);
    }
    let det = await api(token, `/user/api/v2/app/${id}`);
    if (det.status !== 200) throw new Error('get details failed ' + det.status);
    if (!det.json?.zones?.length) {
      const zres = await api(token, '/user/api/v2/zone', { method: 'POST', json: { appId: id, zones: ZONES } });
      console.log('create zones:', zres.status, zres.text.slice(0,400));
      if (zres.status !== 200) throw new Error('create zones failed for ' + app.pkg);
      det = await api(token, `/user/api/v2/app/${id}`);
    }
    report.push({
      name: det.json.name,
      packageName: det.json.packageName,
      appId: id,
      platform: det.json.platform,
      status: det.json.status || 'ACTIVE',
      appKey: det.json.secretKey,
      logoUrl: det.json.logoUrl,
      zones: (det.json.zones || []).map(z => ({ id: z.id, name: z.name, type: z.type, status: z.status })),
    });
    console.log('saved:', det.json.name, 'appKeyLen', det.json.secretKey?.length, 'zones', (det.json.zones||[]).map(z => z.type + ':' + z.id).join(','));
  }
  fs.writeFileSync('/tmp/opencode/tapsell/tapsell-report.json', JSON.stringify(report, null, 2));
  fs.chmodSync('/tmp/opencode/tapsell/tapsell-report.json', 0o600);
  console.log('\nREPORT WRITTEN', report.length, 'apps');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
