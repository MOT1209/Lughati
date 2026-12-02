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
  providers: [{ id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', modelsUrl: null, hasKey: true, keyHint: '1234', enabled: true, timeoutMs: null, notes: null, models: 1 }],
  features: ['tutor', 'speaking', 'writing', 'quiz', 'pronunciation', 'planner'].map((feature) => ({ feature, enabled: true, temperature: 0.3 })),
  settings: { dailyRequestLimit: null, minuteLimit: null, maxOutputTokens: null, requestTimeoutMs: null },
  sentKeys: [],
  modelUpserts: [],
  routing: ['tutor', 'speaking', 'writing', 'quiz', 'pronunciation', 'planner'].map((task, i) => ({ task, primaryModel: i === 0 ? 'beta' : 'alpha', fallbackModel: i === 0 ? 'alpha' : null, allowPaid: false, maxOutputTokens: 600 })),
};
function adminReply(body) {
  switch (body.admin) {
    case 'whoami': return { admin: true, id: 'admin-1' };
    case 'overview': return { totalUsers: 3, activeUsers7d: 2, requests24h: 4, requests7d: 9, byStatus24h: { ok: 3, unavailable: 1 }, byModel7d: { alpha: { requests: 7, inputTokens: 900, outputTokens: 400 } }, byFeature7d: { tutor: 6, quiz: 3 }, truncated: false, daily30d: Array.from({ length: 30 }, (_, i) => ({ date: iso((29 - i) * 864e5).slice(0, 10), requests: i % 5, errors: i % 7 === 0 ? 1 : 0 })), errorRate7d: 0.11, inputTokens7d: 900, outputTokens7d: 400, generatedAt: iso(0) };
    case 'models.list': return { models: fixtures.models, routing: fixtures.routing, stats: { alpha: { requests: 10, failures: 1, avgDurationMs: 640 } } };
    case 'models.upsert': fixtures.modelUpserts.push(body); return { ok: true };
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
    case 'providers.list': return { providers: fixtures.providers, legacy: { id: 'opencode-zen', configured: true, models: 2, overridden: false } };
    case 'providers.upsert': {
      const existing = fixtures.providers.find((p) => p.id === body.provider.id);
      if (existing) Object.assign(existing, body.provider);
      else fixtures.providers.push({ hasKey: false, keyHint: null, enabled: true, timeoutMs: null, notes: null, models: 0, modelsUrl: null, ...body.provider });
      return { ok: true };
    }
    case 'providers.setKey': {
      fixtures.sentKeys.push(body.key);
      Object.assign(fixtures.providers.find((p) => p.id === body.id), { hasKey: true, keyHint: body.key.slice(-4) });
      return { ok: true, keyHint: body.key.slice(-4) };
    }
    case 'providers.test': return { ok: true, models: ['llama-3.3-70b-versatile', 'mixtral-8x7b'] };
    case 'features.list': return { features: fixtures.features };
    case 'features.set': Object.assign(fixtures.features.find((f) => f.feature === body.feature.feature), body.feature); return { ok: true };
    case 'settings.get': return { settings: fixtures.settings, defaults: { dailyRequestLimit: 40, minuteLimit: 6, maxOutputTokens: 700, requestTimeoutMs: 20000 } };
    case 'settings.set': Object.assign(fixtures.settings, body.settings); return { ok: true };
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
      fixtures.providers = fixtures.providers.filter((p) => p.id === 'groq');
      for (const f of fixtures.features) Object.assign(f, { enabled: true, temperature: 0.3 });
      Object.assign(fixtures.settings, { dailyRequestLimit: null, minuteLimit: null, maxOutputTokens: null, requestTimeoutMs: null });
      fixtures.sentKeys = [];
      fixtures.modelUpserts = [];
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
      await page.fill('input[type=search]', '');
      await page.getByPlaceholder('llama-3.3-70b').fill('new-model');
      await page.getByRole('button', { name: 'إضافة النموذج' }).click();
      await page.waitForSelector('text=أُضيف النموذج', { timeout: 5000 });
      const added = fixtures.modelUpserts.at(-1);
      check(added && added.create === true && added.model.id === 'new-model', `${name}: the add form only creates (never overwrites a registered model)`);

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

      // assistant: switch a feature off, set a temperature and the global limits
      await page.click('#tab-assistant');
      await page.waitForSelector('text=الحدود العامة', { timeout: 5000 });
      check((await page.locator('button.toggle', { hasText: 'متاح للمتعلمين' }).count()) === 6, `${name}: one on/off switch per assistant feature`);
      page.once('dialog', (d) => d.accept());
      await page.locator('button.toggle', { hasText: 'متاح للمتعلمين' }).first().click();
      await page.waitForTimeout(300);
      check(fixtures.features[0].enabled === false && (await page.locator('button.toggle', { hasText: 'متاح للمتعلمين' }).first().getAttribute('aria-pressed')) === 'false', `${name}: switches the tutor off after confirming`);
      await page.locator('input[type=number]').first().fill('0.7');
      await page.getByRole('button', { name: 'حفظ', exact: true }).first().click();
      await page.waitForTimeout(300);
      check(fixtures.features[0].temperature === 0.7, `${name}: saves a feature's temperature`);
      await page.getByLabel('الطلبات اليومية لكل مستخدم').fill('25');
      await page.getByRole('button', { name: 'حفظ الحدود' }).click();
      await page.waitForTimeout(300);
      check(fixtures.settings.dailyRequestLimit === 25 && fixtures.settings.minuteLimit === null, `${name}: saves global limits (empty = server default)`);
      if (process.env.ADMIN_SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.ADMIN_SMOKE_SHOTS, `${name}-assistant.png`), fullPage: true });

      // providers: test one, add one with its key, the key is never shown back
      await page.click('#tab-providers');
      await page.waitForSelector('text=إضافة مزوّد', { timeout: 5000 });
      check((await page.locator('text=opencode-zen').count()) >= 1, `${name}: explains the legacy provider still on server secrets`);
      await page.getByRole('button', { name: 'اختبار الاتصال' }).first().click();
      await page.waitForSelector('text=نجح الاتصال', { timeout: 5000 });
      check(true, `${name}: tests a provider connection`);
      await page.getByLabel('قالب', { exact: true }).selectOption('mistral');
      check((await page.getByLabel('عنوان الواجهة (https)').inputValue()) === 'https://api.mistral.ai/v1', `${name}: a preset fills the form`);
      await page.getByLabel('مفتاح الواجهة (API key)').fill('mk-super-secret-5678');
      check((await page.getByLabel('مفتاح الواجهة (API key)').getAttribute('type')) === 'password', `${name}: the key field is masked`);
      await page.getByRole('button', { name: 'إضافة المزوّد' }).click();
      await page.waitForSelector('text=(mistral)', { timeout: 5000 });
      check(fixtures.sentKeys.includes('mk-super-secret-5678'), `${name}: adds a provider and sends its key once`);
      check((await page.content()).indexOf('mk-super-secret') < 0 && (await page.locator('text=•••• 5678').count()) === 1, `${name}: only the last 4 characters are shown`);
      check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${name}: no horizontal scrolling on providers`);
      // A keyed provider's new URL: the panel warns that the key will be deleted, and cancelling sends nothing.
      await page.getByRole('button', { name: 'تعديل' }).first().click();
      await page.getByLabel('عنوان الواجهة (https)').first().fill('https://elsewhere.example.com/v1');
      let warning = '';
      page.once('dialog', (d) => { warning = d.message(); d.dismiss(); });
      await page.getByRole('button', { name: 'حفظ التعديل' }).click();
      check(warning.includes('يحذف المفتاح') && fixtures.providers.find((p) => p.id === 'groq').baseUrl !== 'https://elsewhere.example.com/v1', `${name}: a new URL warns that the key will be deleted`);
      await page.getByRole('button', { name: 'إلغاء' }).click();
      if (process.env.ADMIN_SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.ADMIN_SMOKE_SHOTS, `${name}-providers.png`), fullPage: true });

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
