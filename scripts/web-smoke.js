// Web smoke test: serves the exported `site/app/` under /app (npm run export:web) and checks, in Chromium at
// phone and desktop width and in Arabic, that the app boots without console errors, sets
// <html dir/lang>, keeps signed-out visitors out of the (app) routes and localizes the 404 page.
// Needs Playwright + Chromium (the same as scripts/render-icons.js). Run: npm run smoke:web
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'site', 'app');
const BASE = '/app';
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.json': 'application/json' };
const PORT = Number(process.env.SMOKE_PORT || 8099);

// The production Content-Security-Policy from vercel.json is applied, so a violation shows up as a console error here.
const csp = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'site', 'vercel.json'), 'utf8')).headers.find((h) => h.source.startsWith('/app(')).headers.find((h) => h.key === 'Content-Security-Policy').value;

const server = http.createServer((req, res) => {
  res.setHeader('content-security-policy', csp);
  const url = decodeURIComponent(req.url.split('?')[0]);
  const rel = url === BASE ? '/' : url.startsWith(`${BASE}/`) ? url.slice(BASE.length) : null;
  if (rel === null) {
    res.statusCode = 404;
    return res.end('only /app is served by this smoke test');
  }
  let file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html'); // SPA fallback
  res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

async function main() {
  if (!fs.existsSync(path.join(root, 'index.html'))) throw new Error('site/app/ not found: run `npm run export:web` first');
  await new Promise((resolve) => server.listen(PORT, resolve));
  const browser = await chromium.launch();
  try {
    for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
      const page = await browser.newPage({ viewport, locale: 'ar-SA' });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      const open = async (p) => {
        await page.goto(`http://localhost:${PORT}${BASE}${p}`);
        await page.waitForTimeout(1500);
        return new URL(page.url()).pathname.slice(BASE.length) || '/';
      };
      check((await open('/')) === '/onboarding', `${name}: signed-out start lands on /onboarding`);
      const html = await page.evaluate(() => `${document.documentElement.dir}/${document.documentElement.lang}`);
      check(html === 'rtl/ar', `${name}: <html dir/lang> is ${html}`);
      check((await open('/settings')) === '/onboarding', `${name}: /settings is guarded`);
      check((await open('/login')) === '/login', `${name}: /login renders`);
      await open('/no-such-page');
      check((await page.innerText('body')).includes('الصفحة غير موجودة'), `${name}: 404 page is localized`);
      check(errors.length === 0, `${name}: no console errors${errors.length ? ` (${errors[0].slice(0, 120)})` : ''}`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  server.close();
  process.exit(1);
});
