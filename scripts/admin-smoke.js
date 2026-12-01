// Browser test for the admin panel (site/admin) against a fake backend: every call to the Supabase
// URL from site/admin/config.js is intercepted and answered with fixtures, so no network or account
// is needed. Checks: sign-in, tabs (and the #hash), routing rules, the free-only switch, no console
// errors and no horizontal scrolling at 375px. Run: node scripts/admin-smoke.js (needs Playwright).
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'site');
const PORT = Number(process.env.ADMIN_SMOKE_PORT || 8095);
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.svg': 'image/svg+xml' };
const cfg = fs.readFileSync(path.join(root, 'admin', 'config.js'), 'utf8');
const SUPABASE = /url:\s*'([^']+)'/.exec(cfg)[1];
// The production Content-Security-Policy of /admin, so a violation shows up as a console error.
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const ADMIN_CSP = vercel.headers.find((h) => h.source.startsWith('/admin')).headers.find((h) => h.key === 'Content-Security-Policy').value;

const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const fixtures = {
  models: [
    { id: 'alpha', modelId: 'alpha-remote', pricingTier: 'free', enabled: true, verifiedAt: iso(86400000), healthStatus: 'ok', healthCheckedAt: iso(3600000), consecutiveFailures: 0 },
    { id: 'beta', modelId: 'beta-remote', pricingTier: 'free', enabled: true, verifiedAt: iso(86400000), healthStatus: 'down', healthCheckedAt: iso(600000), consecutiveFailures: 3 },
    { id: 'gamma', modelId: 'gamma-remote', pricingTier: 'unknown', enabled: false, verifiedAt: null, healthStatus: 'unknown', healthCheckedAt: null, consecutiveFailures: 0 },
  ],
  routing: ['tutor', 'speaking', 'writing', 'quiz', 'pronunciation', 'planner'].map((task, i) => ({ task, primaryModel: i === 0 ? 'beta' : 'alpha', fallbackModel: i === 0 ? 'alpha' : null, allowPaid: false, maxOutputTokens: 600 })),
};
function adminReply(body) {
  switch (body.admin) {
    case 'whoami': return { admin: true, id: 'admin-1' };
    case 'overview': return { totalUsers: 3, activeUsers7d: 2, requests24h: 4, requests7d: 9, byStatus24h: { ok: 3, unavailable: 1 }, byModel7d: { alpha: { requests: 7, inputTokens: 900, outputTokens: 400 } }, byFeature7d: { tutor: 6, quiz: 3 }, truncated: false, daily30d: Array.from({ length: 30 }, (_, i) => ({ date: iso((29 - i) * 864e5).slice(0, 10), requests: i % 5, errors: i % 7 === 0 ? 1 : 0 })), errorRate7d: 0.11, inputTokens7d: 900, outputTokens7d: 400, generatedAt: iso(0) };
    case 'models.list': return { models: fixtures.models, routing: fixtures.routing, stats: { alpha: { requests: 10, failures: 1, avgDurationMs: 640 } } };
    case 'routing.set': {
      const r = fixtures.routing.find((x) => x.task === body.route.task);
      Object.assign(r, body.route);
      return { ok: true };
    }
    case 'users.list': return { page: 1, perPage: 50, users: [{ id: '11111111-1111-4111-8111-111111111111', email: 'learner@example.com', createdAt: iso(864e5), lastSignInAt: iso(36e5), banned: false, isAdmin: false, requests24h: 2, dailyLimit: null }] };
    case 'usage.recent': return { rows: [{ id: 1, userId: 'u', userEmail: 'learner@example.com', feature: 'tutor', modelId: 'beta', pricingTier: 'free', status: 'unavailable', errorCode: 'provider_failed', errorDetail: 'beta: auth (HTTP 401)', inputTokens: 0, outputTokens: 0, durationMs: 812, createdAt: iso(60000) }] };
    case 'prompts.list': return { extras: fixtures.prompts, defaults: { tutor: 'You are a patient tutor…', speaking: 'x', writing: 'x', quiz: 'x', pronunciation: 'x', planner: 'x' } };
    case 'prompts.set':
      fixtures.prompts = body.text === null ? fixtures.prompts.filter((p) => p.feature !== body.feature) : [{ feature: body.feature, text: body.text, updatedAt: iso(0) }];
      return { ok: true };
    case 'audit.list': return { rows: [{ id: 1, adminId: 'admin-1', adminEmail: 'admin@example.com', action: 'routing.set', target: 'tutor', before: { fallbackModel: 'beta' }, after: { fallbackModel: null }, createdAt: iso(120000) }] };
    default: return { ok: true };
  }
}

const server = http.createServer((req, res) => {
  let file = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) file = path.join(root, 'admin', 'index.html');
  res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
  if (req.url.startsWith('/admin')) res.setHeader('content-security-policy', ADMIN_CSP);
  fs.createReadStream(file).pipe(res);
});

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failures.push(message);
};

async function main() {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  try {
    for (const [name, viewport] of [['phone', { width: 375, height: 812 }], ['desktop', { width: 1280, height: 900 }]]) {
      for (const r of fixtures.routing) r.allowPaid = false; // each viewport starts from the same data
      fixtures.prompts = [];
      const page = await browser.newPage({ viewport, locale: 'ar' });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await page.route(`${SUPABASE}/**`, async (route) => {
        const url = route.request().url();
        const body = route.request().postData() ? JSON.parse(route.request().postData()) : {};
        if (url.includes('/auth/v1/token')) return route.fulfill({ json: { access_token: 'at', refresh_token: 'rt' } });
        if (url.includes('/functions/v1/ai-gateway')) return route.fulfill({ json: adminReply(body) });
        return route.fulfill({ status: 404, json: {} });
      });
      await page.goto(`http://localhost:${PORT}/admin/#models`);
      await page.fill('#email', 'admin@example.com');
      await page.fill('#password', 'secret-pass');
      await page.click('button[type=submit]');
      await page.waitForSelector('text=التوجيه', { timeout: 5000 });
      check(true, `${name}: signs in and opens the #models tab from the URL`);

      const disabledChip = await page.locator('section.card', { hasText: 'المعلّم' }).or(page.locator('section.card', { hasText: 'tutor' })).first().locator('button.chip:disabled').count();
      if (process.env.ADMIN_SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.ADMIN_SMOKE_SHOTS, `${name}-models.png`), fullPage: true });
      check(disabledChip >= 1, `${name}: the model used in the other slot is disabled`);
      const toggles = page.locator('button.toggle');
      check((await toggles.count()) === 6, `${name}: one free-only switch per feature`);
      check((await toggles.first().getAttribute('aria-pressed')) === 'true', `${name}: free-only switch exposes aria-pressed`);
      await toggles.first().click();
      await page.waitForTimeout(300);
      check((await page.locator('button.toggle').first().getAttribute('aria-pressed')) === 'false', `${name}: the switch flips`);

      check((await page.locator('.note.warn', { hasText: 'تنبيه التوجيه' }).count()) === 1, `${name}: warns that a primary model is down`);
      check((await page.locator('.toast').count()) >= 1, `${name}: a toast confirms the change`);
      check((await page.locator('#toasts[aria-live=polite]').count()) === 1, `${name}: toasts live in an aria-live region`);
      await page.fill('input[type=search]', 'gam');
      check((await page.locator('section.card h3', { hasText: 'gamma' }).count()) === 1 && (await page.locator('section.card h3', { hasText: 'alpha' }).count()) === 0, `${name}: model search filters the list`);

      // keyboard: tablist with arrow keys (RTL: ArrowLeft = next)
      await page.focus('#tab-models');
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(300);
      check((await page.getAttribute('#tab-users', 'aria-selected')) === 'true', `${name}: arrow keys move between tabs`);
      check(page.url().endsWith('#users'), `${name}: the tab is kept in the URL hash`);
      await page.reload();
      await page.waitForSelector('text=learner@example.com', { timeout: 5000 });
      check(true, `${name}: reload restores the users tab`);
      check((await page.locator('nav[aria-label="الصفحات"]').count()) === 0, `${name}: no pagination for a single page`);
      await page.getByRole('button', { name: 'تفاصيل الاستهلاك' }).click();
      await page.waitForSelector('text=رجوع إلى المستخدمين', { timeout: 5000 });
      check(true, `${name}: opens a user's usage details`);

      await page.click('#tab-overview');
      await page.waitForSelector('svg.chart', { timeout: 5000 });
      check((await page.locator('svg.chart rect').count()) > 0, `${name}: overview draws the daily chart`);
      check((await page.locator('.stat').count()) === 6, `${name}: overview shows six figures`);
      check((await page.locator('.note.warn', { hasText: 'نموذج أساسي لا يعمل' }).count()) === 1, `${name}: the alert above the panel reports the down primary model`);
      if (process.env.ADMIN_SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.ADMIN_SMOKE_SHOTS, `${name}-overview.png`), fullPage: true });

      await page.click('#tab-usage');
      await page.waitForSelector('table', { timeout: 5000 });
      await page.locator('tr.click').first().click();
      check((await page.locator('tr.detail', { hasText: 'beta: auth (HTTP 401)' }).count()) === 1, `${name}: clicking a log row shows the failure reason`);
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'تصدير CSV' }).click()]);
      check(/lughati-usage-.*\.csv$/.test(download.suggestedFilename()), `${name}: exports CSV`);

      await page.click('#tab-prompts');
      await page.waitForSelector('textarea', { timeout: 5000 });
      check((await page.locator('textarea').count()) === 6, `${name}: one instructions editor per feature`);
      await page.locator('textarea').first().fill('كن مختصراً.');
      await page.getByRole('button', { name: 'حفظ' }).first().click();
      await page.waitForSelector('text=استعادة الافتراضي', { timeout: 5000 });
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: 'استعادة الافتراضي' }).click();
      await page.waitForTimeout(400);
      check((await page.getByRole('button', { name: 'استعادة الافتراضي' }).count()) === 0, `${name}: saves instructions and restores the default`);

      await page.click('#tab-audit');
      await page.waitForSelector('table', { timeout: 5000 });
      check((await page.locator('td', { hasText: 'تعديل التوجيه' }).count()) === 1, `${name}: the audit log lists admin changes`);
      if (process.env.ADMIN_SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.ADMIN_SMOKE_SHOTS, `${name}-audit.png`), fullPage: true });
      check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${name}: no horizontal scrolling on the audit log`);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      check(!overflow, `${name}: no horizontal scrolling`);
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
