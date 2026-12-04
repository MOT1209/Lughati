import { compareWords } from './diff.ts';
import { conversationPrompt } from './prompts/conversation.prompt.ts';
import { plannerPrompt as plannerPromptFn } from './prompts/learning-planner.prompt.ts';
import { pronunciationPrompt } from './prompts/pronunciation.prompt.ts';
import { quizPrompt } from './prompts/quiz-generator.prompt.ts';
import { tutorPrompt } from './prompts/tutor.prompt.ts';
import { boardPrompt } from './prompts/board.prompt.ts';
import { writingPrompt } from './prompts/writing-coach.prompt.ts';
import type { BuiltPrompt } from './prompts/common.ts';
import { chat, isTransient, ProviderError, type ChatMessage, type ProviderConfig } from './provider.ts';
import { anyProviderConfigured, effectiveLimits, isSafeProviderUrl, PROVIDER_ID, providerConfigFor } from './providers.ts';
import { MAX_ATTEMPTS, nextHealth, planAttempts } from './registry.ts';
import { parseEnvelope } from './request.ts';
import { exerciseHash, parseJsonLoose, validatePlanner, validateSpeaking, validateTips, validateWriting, validateExercises, validateBoard } from './schemas.ts';
import type { AdminFeaturePatch, AdminModelPatch, AdminProviderPatch, AdminRoutePatch, Store } from './store.ts';
import { FEATURES, LEGACY_PROVIDER, LIMITS, type AiSettings, type Feature, type LearnerContext, type RegistryModel } from './types.ts';

export interface GatewayEnv {
  baseUrl: string | null;
  /** Full URL of the provider's model list; optional, defaults to `${baseUrl}/models`. */
  modelsUrl?: string | null;
  apiKey: string | null;
  timeoutMs: number;
  dailyLimit: number;
  minuteLimit: number;
  maxOutputCap: number;
}

export interface Caller {
  id: string;
  role: string | null;
  email?: string | null;
}

export interface Deps {
  store: Store;
  fetch: Parameters<typeof chat>[0];
  env: GatewayEnv;
  now: () => Date;
  sha256: (s: string) => Promise<string>;
}

export interface Reply {
  status: number;
  body: unknown;
}

/**
 * Turns the user returned by auth.getUser() into a Caller. A blocked account is treated as
 * signed out: blocking does not revoke an access token that was issued before it.
 */
export function callerFromUser(user: { id: string; email?: string | null; app_metadata?: unknown; banned_until?: string | null } | null | undefined, now: Date): Caller | null {
  if (!user) return null;
  if (user.banned_until && new Date(user.banned_until).getTime() > now.getTime()) return null;
  const caller: Caller = { id: user.id, role: (user.app_metadata as { role?: string } | undefined)?.role ?? null };
  if (user.email) caller.email = user.email;
  return caller;
}

const reply = (status: number, body: unknown): Reply => ({ status, body });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): Reply => reply(status, { error, ...extra });

type Generated<T> =
  | { ok: true; value: T; model: RegistryModel; inputTokens: number; outputTokens: number }
  | { ok: false; error: 'no_model' | 'provider_failed' | 'invalid_output' | 'rate_limited'; model?: RegistryModel; detail?: string; inputTokens: number; outputTokens: number };

export async function handleRequest(input: { body: unknown; caller: Caller | null }, deps: Deps): Promise<Reply> {
  const { caller } = input;
  if (!caller) return fail(401, 'unauthorized');
  if (isObj(input.body) && typeof input.body.admin === 'string') return handleAdmin(input.body, caller, deps);
  // Which assistant features are on, so the app can show "turned off" instead of failing later.
  if (isObj(input.body) && input.body.status === 'features') {
    const settings = await deps.store.listFeatureSettings();
    // `capabilities` tells the app which request formats this version understands: an app sends a
    // board request only to a gateway that lists 'tutor.board', so an older gateway never receives one
    // it would silently treat as an ordinary tutor question (docs/API_COMPATIBILITY_REPORT.md).
    return reply(200, { features: Object.fromEntries(FEATURES.map((f) => [f, settings.find((x) => x.feature === f)?.enabled ?? true])), capabilities: [...CAPABILITIES] });
  }

  const parsed = parseEnvelope(input.body);
  if (!parsed) {
    return fail(400, 'invalid_request');
  }
  const { feature, envelope } = parsed;
  const { context, payload } = envelope;
  const { store, env, now } = deps;

  // A feature the administrator switched off answers at once: no quota, no model call.
  const featureSetting = (await store.listFeatureSettings()).find((f) => f.feature === feature);
  if (featureSetting && !featureSetting.enabled) {
    await store.logEvent(caller.id, feature, 'unavailable', 'feature_disabled');
    return fail(503, 'feature_disabled');
  }
  const providers = await store.listProviders();
  if (!anyProviderConfigured(providers, env)) {
    // Logged so the admin panel shows why requests fail instead of a silent zero.
    await store.logEvent(caller.id, feature, 'unavailable', 'not_configured');
    return fail(503, 'ai_not_configured');
  }
  const limits = effectiveLimits(env, await store.getAiSettings());

  // --- Reuse before spending: cached explanations and stored exercises cost no model request. ---
  if (payload.feature === 'quiz') {
    const stored = await store.findExercises(context.learningLanguage, context.level, payload.topic, payload.exerciseType, payload.count);
    if (stored.length >= payload.count) {
      await store.logEvent(caller.id, feature, 'cache_hit');
      return reply(200, { exercises: stored.slice(0, payload.count), source: 'cache' });
    }
  }
  let cacheKey: string | null = null;
  if (payload.feature === 'tutor' && !payload.format && !payload.conversationId && payload.message.length <= 200) {
    cacheKey = await deps.sha256(['tutor', context.learningLanguage, context.explanationLanguage, context.level, norm(payload.message)].join('|'));
    const hit = await store.cacheGet(cacheKey);
    if (hit) {
      await store.logEvent(caller.id, feature, 'cache_hit');
      const conversationId = await store.createConversation(caller.id, 'tutor', context, null, payload.message.slice(0, 60));
      await store.addMessages(conversationId, caller.id, [{ role: 'user', content: payload.message }, { role: 'assistant', content: hit }]);
      return reply(200, { text: hit, conversationId, source: 'cache' });
    }
  }
  // Pronunciation: when every word matched there is nothing to advise, so no model request at all.
  if (payload.feature === 'pronunciation') {
    const diff = compareWords(payload.target, payload.transcript);
    if (diff.missing.length === 0 && diff.substituted.length === 0 && diff.extra.length === 0) {
      return reply(200, { diff, tips: [], practiceWords: [], limitation: LIMITATION, source: 'local' });
    }
  }

  // --- Conversation ownership (history is read server-side, never trusted from the client). ---
  let conversationId: string | null = null;
  let history: ChatMessage[] = [];
  if (payload.feature === 'tutor' || payload.feature === 'speaking') {
    if (payload.conversationId) {
      const conv = await store.getConversation(caller.id, payload.conversationId);
      if (!conv || conv.feature !== payload.feature) return fail(404, 'conversation_not_found');
      conversationId = conv.id;
      const recent = await store.recentMessages(conv.id, LIMITS.history);
      history = recent.map((m) => ({ role: m.role, content: m.content.slice(0, LIMITS.historyItem) }));
    }
  }

  // --- Atomic server-side limits. ---
  const reservation = await store.reserve(caller.id, feature, limits.dailyLimit, limits.minuteLimit);
  if (reservation.outcome !== 'ok' || reservation.logId === null) return fail(429, 'rate_limited', { scope: reservation.outcome });
  const logId = reservation.logId;

  const route = await store.getRoute(feature);
  const models = await store.listModels();
  const started = now().getTime();
  const finish = (status: 'ok' | 'error' | 'unavailable' | 'invalid', model: RegistryModel | null, inT: number, outT: number, code?: string, detail?: string) =>
    store.finalizeLog(logId, { status, modelId: model?.id, pricingTier: model?.pricingTier, inputTokens: inT, outputTokens: outT, durationMs: now().getTime() - started, errorCode: code, errorDetail: detail });

  // From here on every path finalizes the reserved row, including a failure while setting up the
  // providers (a Vault lookup), so a failed request never keeps counting against the learner's limit.
  try {
  if (!route) {
    await finish('unavailable', null, 0, 0, 'no_route');
    return fail(503, 'ai_unavailable');
  }
  // Each routed model runs on its own provider; a model whose provider is off or has no key is skipped.
  const configs = new Map<string, ProviderConfig>();
  for (const id of [route.primaryModel, route.fallbackModel]) {
    const m = models.find((x) => x.id === id);
    if (!m || configs.has(m.provider)) continue;
    // A provider whose key cannot be read right now is skipped like one without a key, so a broken
    // fallback never stops the primary from being tried.
    const cfg = await providerConfigFor(m.provider, providers, store, env, limits.timeoutMs).catch(() => null);
    if (cfg) configs.set(m.provider, cfg);
  }
  const reachable = models.filter((m) => configs.has(m.provider));
  const maxTokens = Math.min(route.maxOutputTokens, limits.maxOutputCap);
  const temperature = featureSetting?.temperature ?? DEFAULT_TEMPERATURE;

  const extra = await store.getPromptExtra(feature);
  const run = <T>(prompt: BuiltPrompt, structured: boolean, validate: (text: string) => T | null): Promise<Generated<T>> =>
    generate(deps, configs, route, reachable, structured, maxTokens, temperature, [{ role: 'system', content: withExtra(prompt.system, extra) }, ...history, { role: 'user', content: prompt.user }], validate);

  const unavailable = async (g: Extract<Generated<unknown>, { ok: false }>): Promise<Reply> => {
    await finish(g.error === 'invalid_output' ? 'invalid' : 'unavailable', g.model ?? null, g.inputTokens, g.outputTokens, g.error, g.detail);
    // Provider details are never forwarded; the user only learns that the service is unavailable.
    return fail(g.error === 'invalid_output' ? 502 : 503, g.error === 'invalid_output' ? 'invalid_output' : 'ai_unavailable');
  };

  const runFeature = async (): Promise<Reply> => {
  switch (payload.feature) {
    case 'tutor': {
      if (payload.format === 'board') {
        // A board lesson is drawn and spoken once on the device; it is not stored as a conversation or cached.
        const b = await run(boardPrompt(context, payload.message), true, (t) => validateBoard(parseJsonLoose(t)));
        if (!b.ok) return unavailable(b);
        await finish('ok', b.model, b.inputTokens, b.outputTokens);
        return reply(200, { format: 'board', board: b.value, source: 'ai', model: b.model.id });
      }
      const g = await run(tutorPrompt(context, payload.message), false, (t) => (t.length > 0 ? t : null));
      if (!g.ok) return unavailable(g);
      conversationId ??= await store.createConversation(caller.id, 'tutor', context, null, payload.message.slice(0, 60));
      await store.addMessages(conversationId, caller.id, [{ role: 'user', content: payload.message }, { role: 'assistant', content: g.value.slice(0, 6000) }]);
      if (cacheKey) await store.cachePut(cacheKey, context, g.value.slice(0, 6000), g.model.id);
      await finish('ok', g.model, g.inputTokens, g.outputTokens);
      return reply(200, { text: g.value, conversationId, source: 'ai', model: g.model.id });
    }
    case 'speaking': {
      const g = await run(conversationPrompt(context, payload.scenario, payload.mode, payload.message), true, (t) => validateSpeaking(parseJsonLoose(t)));
      if (!g.ok) return unavailable(g);
      conversationId ??= await store.createConversation(caller.id, 'speaking', context, payload.mode, payload.scenario.slice(0, 60));
      await store.addMessages(conversationId, caller.id, [{ role: 'user', content: payload.message }, { role: 'assistant', content: g.value.reply }]);
      await finish('ok', g.model, g.inputTokens, g.outputTokens);
      return reply(200, { ...g.value, conversationId, source: 'ai', model: g.model.id });
    }
    case 'writing': {
      const g = await run(writingPrompt(context, payload.text), true, (t) => validateWriting(parseJsonLoose(t), { text: payload.text, language: context.learningLanguage, level: context.level }));
      if (!g.ok) return unavailable(g);
      await store.saveWriting(caller.id, context, payload.text, g.value.correctedText, g.value, g.model.id);
      await finish('ok', g.model, g.inputTokens, g.outputTokens);
      return reply(200, { ...g.value, source: 'ai', model: g.model.id });
    }
    case 'quiz': {
      const g = await run(quizPrompt(context, payload.topic, payload.exerciseType, payload.count), true, (t) =>
        validateExercises(parseJsonLoose(t), { type: payload.exerciseType, topic: payload.topic, language: context.learningLanguage, count: payload.count }),
      );
      if (!g.ok) return unavailable(g);
      const hashed = await Promise.all(g.value.map(async (item) => ({ item, hash: await exerciseHash(item, context.level, deps.sha256) })));
      const saved = await store.saveExercises(hashed, context.level, g.model.id);
      await finish('ok', g.model, g.inputTokens, g.outputTokens);
      return reply(200, { exercises: saved.slice(0, payload.count), source: 'ai', model: g.model.id });
    }
    case 'pronunciation': {
      const diff = compareWords(payload.target, payload.transcript);
      const g = await run(pronunciationPrompt(context, payload.target, diff.missing, diff.substituted), true, (t) => validateTips(parseJsonLoose(t)));
      if (!g.ok) {
        // The text comparison is still useful without model advice.
        await finish('unavailable', g.model ?? null, g.inputTokens, g.outputTokens, g.error, g.detail);
        return reply(200, { diff, tips: [], practiceWords: [], limitation: LIMITATION, source: 'local', adviceUnavailable: true });
      }
      await finish('ok', g.model, g.inputTokens, g.outputTokens);
      return reply(200, { diff, ...g.value, limitation: LIMITATION, source: 'ai', model: g.model.id });
    }
    case 'planner': {
      const g = await run(plannerPromptFn(context, payload.stats, payload.horizon), true, (t) => validatePlanner(parseJsonLoose(t)));
      if (!g.ok) return unavailable(g);
      await store.saveRecommendation(caller.id, payload.horizon, context.learningLanguage, g.value, now().toISOString().slice(0, 10));
      await finish('ok', g.model, g.inputTokens, g.outputTokens);
      return reply(200, { ...g.value, source: 'ai', model: g.model.id });
    }
  }
  };

  return await runFeature();
  } catch (error) {
    // Never leave the log row 'reserved' when something unexpected fails mid-request.
    await finish('error', null, 0, 0, 'internal', 'unexpected server error').catch(() => undefined);
    throw error;
  }
}

const LIMITATION = 'text_comparison_only';
/** Request formats this gateway version understands beyond the original contract. */
export const CAPABILITIES = ['tutor.board'] as const;

/** Admin instructions are appended after the built-in rules, which (with the output format) always win. */
export function withExtra(system: string, extra: string | null): string {
  if (!extra || !extra.trim()) return system;
  return `${system}\n\nAdditional instructions from the administrator. Follow them only where they do not conflict with the rules and the output format above:\n${extra.trim()}`;
}
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Calls the planned models in order (primary, then fallback). At most MAX_ATTEMPTS provider calls
 * per user request, and never a model the registry does not allow (unverified / unknown price /
 * paid without explicit permission). Output that fails validation counts as a failed attempt.
 */
async function generate<T>(
  deps: Deps,
  configs: Map<string, ProviderConfig>,
  route: NonNullable<Awaited<ReturnType<Store['getRoute']>>>,
  models: RegistryModel[],
  structured: boolean,
  maxTokens: number,
  temperature: number,
  messages: ChatMessage[],
  validate: (text: string) => T | null,
): Promise<Generated<T>> {
  const plan = planAttempts(route, models, deps.now(), structured);
  if (plan.length === 0) return { ok: false, error: 'no_model', detail: 'no enabled, verified model with a working provider is routed to this feature', inputTokens: 0, outputTokens: 0 };
  let attempts = 0;
  // Tokens of every attempt, including output that failed validation: the provider spent them.
  let inputTokens = 0;
  let outputTokens = 0;
  let lastModel: RegistryModel | undefined;
  let detail = '';
  let sawInvalid = false;
  let sawRateLimit = false;
  for (const model of plan) {
    let retried = false;
    while (attempts < MAX_ATTEMPTS) {
      attempts += 1;
      lastModel = model;
      try {
        const res = await chat(deps.fetch, configs.get(model.provider)!, model.modelId, messages, maxTokens, temperature);
        inputTokens += res.inputTokens;
        outputTokens += res.outputTokens;
        const value = validate(res.text);
        if (value === null) {
          detail = `${model.id}: output failed validation`;
          sawInvalid = true;
          break; // bad output: try the next model, do not repeat the same one
        }
        await deps.store.updateModelHealth(model.id, nextHealth(model, true, deps.now()));
        return { ok: true, value, model, inputTokens, outputTokens };
      } catch (error) {
        const kind = error instanceof ProviderError ? error.kind : 'unavailable';
        // A failed call that still reported usage (an empty completion) keeps its tokens; timeouts have none.
        if (error instanceof ProviderError && error.usage) {
          inputTokens += error.usage.inputTokens;
          outputTokens += error.usage.outputTokens;
        }
        // Only a fixed kind and the HTTP status: provider bodies are never stored.
        detail = `${model.id}: ${kind}${error instanceof ProviderError && error.status ? ` (HTTP ${error.status})` : ''}`;
        if (kind === 'rate_limited') sawRateLimit = true;
        await deps.store.updateModelHealth(model.id, nextHealth(model, false, deps.now()));
        if (isTransient(kind) && !retried && plan.length === 1 && attempts < MAX_ATTEMPTS) {
          retried = true; // a single retry only when there is no fallback to move to
          continue;
        }
        break;
      }
    }
    if (attempts >= MAX_ATTEMPTS) break;
  }
  if (sawInvalid) return { ok: false, error: 'invalid_output', model: lastModel, detail, inputTokens, outputTokens };
  return { ok: false, error: sawRateLimit ? 'rate_limited' : 'provider_failed', model: lastModel, detail, inputTokens, outputTokens };
}

// ---------------- Administration (JWT app_metadata.role === 'admin' only) ----------------

/**
 * Marks every registry model 'ok' when its provider lists it and 'down' when it does not. Availability
 * only: it never makes a model free or verified, and it spends no tokens (one GET of each provider's
 * model list). Models whose provider is off or has no key are left as they are and reported.
 * Used by the admin "check now" button and by the hourly scheduled call (see handleHealthCheck).
 */
export async function checkModelHealth(deps: Deps): Promise<Reply> {
  const { store, env } = deps;
  const providers = await store.listProviders();
  if (!anyProviderConfigured(providers, env)) return fail(503, 'ai_not_configured');
  const limits = effectiveLimits(env, await store.getAiSettings());
  const now = deps.now().toISOString();
  const models = await store.listModels();
  const listedAll = new Set<string>();
  const down: string[] = [];
  const unreachable: string[] = [];
  const notConfigured: string[] = [];
  let checked = 0;
  for (const providerId of [...new Set(models.map((m) => m.provider))]) {
    const cfg = await providerConfigFor(providerId, providers, store, env, limits.timeoutMs);
    if (!cfg) {
      notConfigured.push(providerId);
      continue;
    }
    const listed = await listProviderModels(deps, cfg);
    if (!listed) {
      unreachable.push(providerId);
      continue;
    }
    checked += 1;
    listed.forEach((id) => listedAll.add(id));
    for (const m of models.filter((x) => x.provider === providerId)) {
      const present = listed.has(m.modelId);
      if (!present) down.push(m.id);
      await store.updateModelHealth(m.id, { healthStatus: present ? 'ok' : 'down', consecutiveFailures: present ? 0 : m.consecutiveFailures + 1, healthCheckedAt: now });
    }
  }
  if (checked === 0 && unreachable.length > 0) return fail(502, 'provider_unreachable', { unreachable });
  return reply(200, { listed: [...listedAll].slice(0, 200), down, unreachable, notConfigured });
}

/**
 * Entry point of the hourly pg_cron call: authorised by a shared token (HEALTH_CHECK_TOKEN, also kept
 * in Vault), not by a user. Compared in constant time; an unset token disables the endpoint.
 */
export async function handleHealthCheck(token: string | null, expected: string | null, deps: Deps): Promise<Reply> {
  if (!expected || expected.length < 16 || !token || !sameText(token, expected)) return fail(403, 'forbidden');
  return checkModelHealth(deps);
}
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function handleAdmin(body: Record<string, unknown>, caller: Caller, deps: Deps): Promise<Reply> {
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
const DEFAULT_TEMPERATURE = 0.3;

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

/** One GET of a provider's model list (no tokens spent). Null when the provider cannot be reached. */
async function listProviderModels(deps: Deps, cfg: ProviderConfig): Promise<Set<string> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const url = cfg.modelsUrl || `${cfg.baseUrl.replace(/\/+$/, '')}/models`;
    const res = await deps.fetch(url, { method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${cfg.apiKey}` }, body: '', signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: { id?: unknown }[] };
    return new Set((data.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string'));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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

export type { LearnerContext };
