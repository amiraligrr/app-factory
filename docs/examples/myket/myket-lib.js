const fs = require('fs');
const path = require('path');
const cookies = JSON.parse(fs.readFileSync('/tmp/opencode/myket/cookies.json', 'utf8'));
const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
const xsrf = decodeURIComponent(cookies.find(c => c.name === 'XSRF-TOKEN')?.value || '');
const BASE = 'https://developer.myket.ir';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36';
const commonHeaders = {
  cookie: cookieHeader,
  'x-xsrf-token': xsrf,
  origin: BASE,
  referer: BASE + '/fa/applications',
  'user-agent': UA,
};

async function api(p, opts = {}) {
  const headers = { ...commonHeaders, accept: 'application/json, text/plain, */*', ...(opts.headers || {}) };
  if (opts.json !== undefined) headers['content-type'] = 'application/json;charset=UTF-8';
  const res = await fetch(BASE + p, {
    method: opts.method || 'GET',
    headers,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

async function uploadImage(filePath, fieldName = 'files[]') {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const type = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  const form = new FormData();
  form.append(fieldName, new Blob([buf], { type }), path.basename(filePath));
  const res = await fetch(BASE + '/raven/api/images', {
    method: 'POST',
    headers: { ...commonHeaders, accept: 'application/json, text/plain, */*', referer: BASE + '/fa/applications' },
    body: form,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json, url: json?.files?.[0]?.url || '' };
}

function b64(s) { return Buffer.from(s, 'utf8').toString('base64'); }

async function tusUpload(apkPath, log = () => {}) {
  const buf = fs.readFileSync(apkPath);
  const fileName = path.basename(apkPath);
  const endpoint = BASE + '/raven/developers/apk';
  log(`TUS create upload size=${buf.length}`);
  const createRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...commonHeaders,
      accept: '*/*',
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(buf.length),
      'Upload-Metadata': `filename ${b64(fileName)},filetype ${b64('application/vnd.android.package-archive')}`,
      'content-length': '0',
      referer: BASE + '/fa/applications/new',
    },
    body: null,
  });
  const createText = await createRes.text();
  log(`TUS create status=${createRes.status} location=${createRes.headers.get('location') || ''}`);
  if (createRes.status !== 201 && createRes.status !== 200) {
    throw new Error(`TUS create failed ${createRes.status}: ${createText.slice(0, 300)}`);
  }
  const uploadUrl = new URL(createRes.headers.get('location') || '', endpoint).toString();
  log(`TUS uploadUrl=${uploadUrl}`);
  const chunkSize = 256000;
  let offset = 0;
  let lastLocation = createRes.headers.get('location') || '';
  while (offset < buf.length) {
    const end = Math.min(buf.length, offset + chunkSize);
    const chunk = buf.subarray(offset, end);
    const patchRes = await fetch(uploadUrl, {
      method: 'PATCH',
      headers: {
        ...commonHeaders,
        accept: '*/*',
        'Tus-Resumable': '1.0.0',
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
        referer: BASE + '/fa/applications/new',
      },
      body: chunk,
    });
    const bodyText = await patchRes.text();
    const loc = patchRes.headers.get('location');
    if (loc) lastLocation = loc;
    if (patchRes.status !== 204 && patchRes.status !== 200) {
      throw new Error(`TUS patch failed status=${patchRes.status} offset=${offset}: ${bodyText.slice(0, 300)}`);
    }
    const next = Number(patchRes.headers.get('upload-offset') || end);
    log(`TUS patch ${offset}->${next}/${buf.length} location=${loc || '-'}`);
    offset = next;
  }
  log(`TUS done lastLocation=${lastLocation}`);
  return { uploadUrl, location: lastLocation };
}

module.exports = { api, uploadImage, tusUpload, BASE, cookieHeader };

if (require.main === module) {
  (async () => {
    const cmd = process.argv[2];
    if (cmd === 'image') {
      const r = await uploadImage(process.argv[3]);
      console.log('image upload:', r.status, 'url:', r.url, 'raw:', r.text.slice(0, 300));
    }
  })();
}
