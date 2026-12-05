// Administration (JWT app_metadata.role === 'admin' only): every action of the admin panel.
import { conversationPrompt } from './prompts/conversation.prompt.ts';
import { plannerPrompt as plannerPromptFn } from './prompts/learning-planner.prompt.ts';
import { pronunciationPrompt } from './prompts/pronunciation.prompt.ts';
import { quizPrompt } from './prompts/quiz-generator.prompt.ts';
import { tutorPrompt } from './prompts/tutor.prompt.ts';
import { writingPrompt } from './prompts/writing-coach.prompt.ts';
import { effectiveLimits, isSafeProviderUrl, PROVIDER_ID, providerConfigFor } from './providers.ts';
import type { AdminFeaturePatch, AdminModelPatch, AdminProviderPatch, AdminRoutePatch, Store } from './store.ts';
import { DEFAULT_TEMPERATURE, FEATURES, LEGACY_PROVIDER, type AiSettings, type Feature, type LearnerContext } from './types.ts';
import { fail, isObj, reply, type Reply } from './http.ts';
import type { Caller, Deps } from './handler.ts';
import { checkModelHealth, listProviderModels } from './health.ts';

export async function handleAdmin(body: Record<string, unknown>, caller: Caller, deps: Deps): Promise<Reply> {
  if (caller.role !== 'admin') return fail(403, 'forbidden');
  const { store } = deps;
  const audit = (action: string, target: string | null, before: unknown, after: unknown) =>
    store.audit({ adminId: caller.id, adminEmail: caller.email ?? null, action, target, before, after });
  switch (body.admin) {
    case 'models.list':
      return reply(200, { models: await store.listModels(), routing: await store.listRouting(), stats: await store.modelStats(deps.now()) });
    case 'models.upsert': {
      const patch = parseModelPatch(body.model);
      if (!patch) return fail(400, 'invalid_request');
      if (patch.provider !== undefined && patch.provider !== LEGACY_PROVIDER && !(await store.listProviders()).some((p) => p.id === patch.provider)) {
        return fail(400, 'unknown_provider');
      }
      const existing = (await store.listModels()).find((m) => m.id === patch.id);
      // The add form only creates: it never overwrites a model that is already registered.
      if (body.create === true && existing) return fail(409, 'model_exists');
      const verifiedNow = patch.verified === true;
      // A verification covers one model at one provider at one price. Moving the model to another
      // provider or remote model, or changing its price tier, needs a fresh verification: without one
      // the model is switched off and its verification is withdrawn.
      const rebound =
        !!existing &&
        ((patch.provider !== undefined && patch.provider !== existing.provider) ||
          (patch.modelId !== undefined && patch.modelId !== existing.modelId) ||
          (patch.pricingTier !== undefined && patch.pricingTier !== existing.pricingTier));
      if (rebound && !verifiedNow) {
        if (patch.enabled === true) return fail(400, 'cannot_enable_unverified');
        patch.verified = false;
        if (existing.enabled) patch.enabled = false;
      }
      // Enabling requires a known price tier and an explicit verification.
      const enabling = patch.enabled === true;
      const tier = patch.pricingTier ?? existing?.pricingTier ?? 'unknown';
      if (enabling && (tier === 'unknown' || (!verifiedNow && !existing?.verifiedAt))) return fail(400, 'cannot_enable_unverified');
      await store.upsertModel(patch, verifiedNow ? deps.now().toISOString() : null);
      const { id: _id, ...changes } = patch;
      await audit('models.upsert', patch.id, existing ? { enabled: existing.enabled, pricingTier: existing.pricingTier, verifiedAt: existing.verifiedAt, provider: existing.provider, modelId: existing.modelId } : null, changes);
      return reply(200, { ok: true, ...(rebound && !verifiedNow ? { needsVerification: true } : {}) });
    }
    case 'routing.set': {
      const patch = parseRoutePatch(body.route);
      if (!patch) return fail(400, 'invalid_request');
      const current = await store.getRoute(patch.task);
      const primary = patch.primaryModel !== undefined ? patch.primaryModel : current?.primaryModel ?? null;
      const fallback = patch.fallbackModel !== undefined ? patch.fallbackModel : current?.fallbackModel ?? null;
      if (primary !== null && primary === fallback) return fail(400, 'same_primary_fallback');
      await store.setRoute(patch);
      const { task: _task, ...changes } = patch;
      await audit('routing.set', patch.task, current ? { primaryModel: current.primaryModel, fallbackModel: current.fallbackModel, allowPaid: current.allowPaid, maxOutputTokens: current.maxOutputTokens } : null, changes);
      return reply(200, { ok: true });
    }
    case 'models.refresh': {
      const res = await checkModelHealth(deps);
      if (res.status === 200) await audit('models.refresh', null, null, { listed: (res.body as { listed: string[] }).listed.length });
      return res;
    }
    case 'whoami':
      return reply(200, { admin: true, id: caller.id });
    case 'overview':
      return reply(200, await store.usageOverview(deps.now()));
    case 'usage.recent': {
      const limit = typeof body.limit === 'number' && Number.isInteger(body.limit) ? Math.min(Math.max(body.limit, 1), 500) : 50;
      const filter = parseUsageFilter(body.filter);
      if (!filter) return fail(400, 'invalid_request');
      return reply(200, { rows: await store.recentUsage(limit, filter) });
    }
    case 'users.list': {
      const page = typeof body.page === 'number' && Number.isInteger(body.page) && body.page >= 1 && body.page <= 1000 ? body.page : 1;
      const query = typeof body.query === 'string' ? body.query.trim().slice(0, 120) : '';
      return reply(200, { page, perPage: USERS_PER_PAGE, users: await store.listUsers(page, USERS_PER_PAGE, deps.now(), query || undefined) });
    }
    case 'users.setLimit': {
      const id = typeof body.userId === 'string' && UUID.test(body.userId) ? body.userId : null;
      const n = body.dailyRequests;
      const valid = n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 10_000);
      if (!id || !valid) return fail(400, 'invalid_request');
      const before = await store.getUserLimit(id);
      await store.setUserLimit(id, n as number | null);
      await audit('users.setLimit', id, { dailyRequests: before }, { dailyRequests: n });
      return reply(200, { ok: true });
    }
    case 'users.setBanned': {
      const id = typeof body.userId === 'string' && UUID.test(body.userId) ? body.userId : null;
      if (!id || typeof body.banned !== 'boolean') return fail(400, 'invalid_request');
      // An admin cannot lock themselves out from here.
      if (id === caller.id) return fail(400, 'cannot_ban_self');
      // Another admin cannot be blocked from here either (hiding the button in the UI is not a control).
      if (body.banned && (await store.getUserRole(id)) === 'admin') return fail(400, 'cannot_ban_admin');
      const wasBanned = await store.getUserBanned(id);
      await store.setUserBanned(id, body.banned);
      await audit('users.setBanned', id, { banned: wasBanned }, { banned: body.banned });
      return reply(200, { ok: true });
    }
    case 'audit.list': {
      const limit = typeof body.limit === 'number' && Number.isInteger(body.limit) ? Math.min(Math.max(body.limit, 1), 500) : 100;
      return reply(200, { rows: await store.listAudit(limit) });
    }
    case 'prompts.list':
      return reply(200, { extras: await store.listPromptExtras(), defaults: defaultSystemPrompts() });
    case 'prompts.set': {
      if (!FEATURES.includes(body.feature as Feature)) return fail(400, 'invalid_request');
      const feature = body.feature as Feature;
      const text = body.text === null ? null : typeof body.text === 'string' ? body.text.trim() : undefined;
      if (text === undefined || (text !== null && (text.length < 1 || text.length > PROMPT_EXTRA_MAX))) return fail(400, 'invalid_request');
      const before = await store.getPromptExtra(feature);
      await store.setPromptExtra(feature, text, caller.id);
      await audit('prompts.set', feature, { text: before }, { text });
      return reply(200, { ok: true });
    }
    case 'providers.list': {
      const providers = await store.listProviders();
      const models = await store.listModels();
      return reply(200, {
        providers: providers.map((p) => ({ ...p, models: models.filter((m) => m.provider === p.id).length })),
        // Models created before providers existed run on the function secrets until this id is added.
        legacy: { id: LEGACY_PROVIDER, configured: !!(deps.env.apiKey && deps.env.baseUrl), models: models.filter((m) => m.provider === LEGACY_PROVIDER).length, overridden: providers.some((p) => p.id === LEGACY_PROVIDER) },
      });
    }
    case 'providers.upsert': {
      const patch = parseProviderPatch(body.provider);
      if (!patch) return fail(400, 'invalid_request');
      const existing = (await store.listProviders()).find((p) => p.id === patch.id);
      if (!existing && (patch.name === undefined || patch.baseUrl === undefined)) return fail(400, 'invalid_request');
      await store.upsertProvider(patch);
      await audit('providers.upsert', patch.id, existing ? { name: existing.name, baseUrl: existing.baseUrl, modelsUrl: existing.modelsUrl, enabled: existing.enabled, timeoutMs: existing.timeoutMs } : null, patch);
      return reply(200, { ok: true });
    }
    case 'providers.setKey': {
      const id = typeof body.id === 'string' && PROVIDER_ID.test(body.id) ? body.id : null;
      const key = typeof body.key === 'string' ? body.key.trim() : '';
      if (!id || key.length < 8 || key.length > 500 || /\s/.test(key)) return fail(400, 'invalid_request');
      const existing = (await store.listProviders()).find((p) => p.id === id);
      if (!existing) return fail(404, 'unknown_provider');
      await store.setProviderKey(id, key);
      // Only the last 4 characters are ever recorded or shown.
      await audit('providers.setKey', id, { keyHint: existing.keyHint }, { keyHint: key.slice(-4) });
      return reply(200, { ok: true, keyHint: key.slice(-4) });
    }
    case 'providers.delete': {
      const id = typeof body.id === 'string' && PROVIDER_ID.test(body.id) ? body.id : null;
      if (!id) return fail(400, 'invalid_request');
      const existing = (await store.listProviders()).find((p) => p.id === id);
      if (!existing) return fail(404, 'unknown_provider');
      // Models on the legacy id fall back to the function secrets, so its row can always be removed.
      const using = (await store.listModels()).filter((m) => m.provider === id).map((m) => m.id);
      if (using.length > 0 && id !== LEGACY_PROVIDER) return fail(400, 'provider_in_use', { models: using });
      await store.deleteProvider(id);
      await audit('providers.delete', id, { name: existing.name, baseUrl: existing.baseUrl }, null);
      return reply(200, { ok: true });
    }
    case 'providers.test': {
      const id = typeof body.id === 'string' && PROVIDER_ID.test(body.id) ? body.id : null;
      if (!id) return fail(400, 'invalid_request');
      const limits = effectiveLimits(deps.env, await store.getAiSettings());
      const cfg = await providerConfigFor(id, await store.listProviders(), store, deps.env, limits.timeoutMs);
      if (!cfg) return fail(400, 'provider_not_configured');
      // Lists the provider's models (no tokens spent): proves the URL and the key, and helps add models.
      const listed = await listProviderModels(deps, cfg);
      if (!listed) return fail(502, 'provider_unreachable');
      return reply(200, { ok: true, models: [...listed].sort().slice(0, 300) });
    }
    case 'features.list':
      return reply(200, { features: await featureSettingsFor(store) });
    case 'features.set': {
      const patch = parseFeaturePatch(body.feature);
      if (!patch) return fail(400, 'invalid_request');
      const before = (await featureSettingsFor(store)).find((f) => f.feature === patch.feature);
      await store.setFeatureSetting(patch, caller.id);
      const { feature: _f, ...changes } = patch;
      await audit('features.set', patch.feature, before ? { enabled: before.enabled, temperature: before.temperature } : null, changes);
      return reply(200, { ok: true });
    }
    case 'settings.get':
      return reply(200, {
        settings: await store.getAiSettings(),
        defaults: { dailyRequestLimit: deps.env.dailyLimit, minuteLimit: deps.env.minuteLimit, maxOutputTokens: deps.env.maxOutputCap, requestTimeoutMs: deps.env.timeoutMs },
      });
    case 'settings.set': {
      const patch = parseSettingsPatch(body.settings);
      if (!patch) return fail(400, 'invalid_request');
      const before = await store.getAiSettings();
      await store.setAiSettings(patch, caller.id);
      await audit('settings.set', null, before, patch);
      return reply(200, { ok: true });
    }
    default:
      return fail(400, 'invalid_request');
  }
}

/** Every feature, with defaults for any row that is missing. */
async function featureSettingsFor(store: Store) {
  const rows = await store.listFeatureSettings();
  return FEATURES.map((feature) => rows.find((r) => r.feature === feature) ?? { feature, enabled: true, temperature: DEFAULT_TEMPERATURE });
}

function parseProviderPatch(raw: unknown): AdminProviderPatch | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !PROVIDER_ID.test(raw.id)) return null;
  const p: AdminProviderPatch = { id: raw.id };
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.trim().length < 1 || raw.name.trim().length > 80) return null;
    p.name = raw.name.trim();
  }
  if (raw.baseUrl !== undefined) {
    if (!isSafeProviderUrl(raw.baseUrl)) return null;
    p.baseUrl = raw.baseUrl.replace(/\/+$/, '');
  }
  if (raw.modelsUrl !== undefined) {
    if (raw.modelsUrl !== null && raw.modelsUrl !== '' && !isSafeProviderUrl(raw.modelsUrl)) return null;
    p.modelsUrl = raw.modelsUrl ? (raw.modelsUrl as string) : null;
  }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') return null;
    p.enabled = raw.enabled;
  }
  if (raw.timeoutMs !== undefined) {
    const v = raw.timeoutMs;
    if (v !== null && !(typeof v === 'number' && Number.isInteger(v) && v >= 1000 && v <= 60_000)) return null;
    p.timeoutMs = v as number | null;
  }
  if (raw.notes !== undefined) {
    if (raw.notes !== null && typeof raw.notes !== 'string') return null;
    p.notes = raw.notes ? (raw.notes as string).slice(0, 500) : null;
  }
  return p;
}

function parseFeaturePatch(raw: unknown): AdminFeaturePatch | null {
  if (!isObj(raw) || !FEATURES.includes(raw.feature as Feature)) return null;
  const p: AdminFeaturePatch = { feature: raw.feature as Feature };
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') return null;
    p.enabled = raw.enabled;
  }
  if (raw.temperature !== undefined) {
    const v = raw.temperature;
    if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1.5)) return null;
    p.temperature = Math.round(v * 100) / 100;
  }
  return p.enabled === undefined && p.temperature === undefined ? null : p;
}

const SETTING_RANGES: Record<keyof AiSettings, [number, number]> = {
  dailyRequestLimit: [1, 10_000],
  minuteLimit: [1, 120],
  maxOutputTokens: [50, 4000],
  requestTimeoutMs: [1000, 60_000],
};
function parseSettingsPatch(raw: unknown): Partial<AiSettings> | null {
  if (!isObj(raw)) return null;
  const p: Partial<AiSettings> = {};
  for (const [key, [min, max]] of Object.entries(SETTING_RANGES) as [keyof AiSettings, [number, number]][]) {
    if (raw[key] === undefined) continue;
    const v = raw[key];
    // null brings the environment default back.
    if (v !== null && !(typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max)) return null;
    p[key] = v as number | null;
  }
  return Object.keys(p).length > 0 ? p : null;
}

const PROMPT_EXTRA_MAX = 2000;

/** The built-in system prompt of each feature, rendered with a sample learner, for reference in the panel. */
function defaultSystemPrompts(): Record<Feature, string> {
  const ctx: LearnerContext = { learningLanguage: 'de', explanationLanguage: 'ar', level: 'A1' };
  const stats = { completedLessons: 3, totalLessons: 10, accuracyPercent: 80, streakDays: 2, dueReviews: 5, minutesToday: 5, dailyGoalMinutes: 15, weakTopics: [] };
  return {
    tutor: tutorPrompt(ctx, '…').system,
    speaking: conversationPrompt(ctx, '…', 'normal', '…').system,
    writing: writingPrompt(ctx, '…').system,
    quiz: quizPrompt(ctx, '…', 'vocabulary', 3).system,
    pronunciation: pronunciationPrompt(ctx, '…', [], []).system,
    planner: plannerPromptFn(ctx, stats, 'daily').system,
  };
}

const USERS_PER_PAGE = 50;
const LOG_STATUSES = ['reserved', 'ok', 'error', 'rate_limited', 'invalid', 'unavailable', 'cache_hit'];

/** Validates usage-log filters; undefined means "no filter", anything malformed rejects the request. */
function parseUsageFilter(raw: unknown): import('./store.ts').UsageFilter | null {
  if (raw === undefined || raw === null) return {};
  if (!isObj(raw)) return null;
  const f: import('./store.ts').UsageFilter = {};
  if (raw.feature !== undefined) {
    if (!FEATURES.includes(raw.feature as Feature)) return null;
    f.feature = raw.feature as string;
  }
  if (raw.modelId !== undefined) {
    if (typeof raw.modelId !== 'string' || !ID.test(raw.modelId)) return null;
    f.modelId = raw.modelId;
  }
  if (raw.status !== undefined) {
    if (typeof raw.status !== 'string' || !LOG_STATUSES.includes(raw.status)) return null;
    f.status = raw.status;
  }
  if (raw.userId !== undefined) {
    if (typeof raw.userId !== 'string' || !UUID.test(raw.userId)) return null;
    f.userId = raw.userId;
  }
  for (const key of ['from', 'to'] as const) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== 'string' || Number.isNaN(Date.parse(raw[key] as string))) return null;
      f[key] = new Date(raw[key] as string).toISOString();
    }
  }
  return f;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
function parseModelPatch(raw: unknown): AdminModelPatch | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const p: AdminModelPatch = { id: raw.id };
  if (raw.provider !== undefined) {
    if (typeof raw.provider !== 'string' || !PROVIDER_ID.test(raw.provider)) return null;
    p.provider = raw.provider;
  }
  if (raw.modelId !== undefined) {
    if (typeof raw.modelId !== 'string' || raw.modelId.length < 1 || raw.modelId.length > 120) return null;
    p.modelId = raw.modelId;
  }
  if (raw.pricingTier !== undefined) {
    if (raw.pricingTier !== 'free' && raw.pricingTier !== 'paid' && raw.pricingTier !== 'unknown') return null;
    p.pricingTier = raw.pricingTier;
  }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') return null;
    p.enabled = raw.enabled;
  }
  if (raw.verified !== undefined) {
    if (typeof raw.verified !== 'boolean') return null;
    p.verified = raw.verified;
  }
  if (raw.displayName !== undefined) p.displayName = typeof raw.displayName === 'string' ? raw.displayName.slice(0, 80) : undefined;
  if (raw.notes !== undefined) p.notes = typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : null;
  for (const key of ['inputPricePerMtok', 'outputPricePerMtok'] as const) {
    if (raw[key] !== undefined) {
      const v = raw[key];
      if (v !== null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) return null;
      p[key] = v as number | null;
    }
  }
  if (raw.contextTokens !== undefined) {
    const v = raw.contextTokens;
    if (v !== null && !(typeof v === 'number' && Number.isInteger(v) && v > 0)) return null;
    p.contextTokens = v as number | null;
  }
  if (raw.capabilities !== undefined) {
    if (!isObj(raw.capabilities)) return null;
    p.capabilities = raw.capabilities;
  }
  return p;
}

function parseRoutePatch(raw: unknown): AdminRoutePatch | null {
  if (!isObj(raw) || !FEATURES.includes(raw.task as Feature)) return null;
  const p: AdminRoutePatch = { task: raw.task as Feature };
  for (const key of ['primaryModel', 'fallbackModel'] as const) {
    if (raw[key] !== undefined) {
      const v = raw[key];
      if (v !== null && !(typeof v === 'string' && ID.test(v))) return null;
      p[key] = v as string | null;
    }
  }
  if (raw.allowPaid !== undefined) {
    if (typeof raw.allowPaid !== 'boolean') return null;
    p.allowPaid = raw.allowPaid;
  }
  if (raw.maxOutputTokens !== undefined) {
    const v = raw.maxOutputTokens;
    if (!(typeof v === 'number' && Number.isInteger(v) && v >= 50 && v <= 4000)) return null;
    p.maxOutputTokens = v;
  }
  return p;
}
