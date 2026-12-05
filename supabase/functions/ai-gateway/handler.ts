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
import { anyProviderConfigured, effectiveLimits, providerConfigFor } from './providers.ts';
import { MAX_ATTEMPTS, nextHealth, planAttempts } from './registry.ts';
import { parseEnvelope } from './request.ts';
import { exerciseHash, parseJsonLoose, validatePlanner, validateSpeaking, validateTips, validateWriting, validateExercises, validateBoard } from './schemas.ts';
import type { Store } from './store.ts';
import { DEFAULT_TEMPERATURE, FEATURES, LIMITS, type LearnerContext, type RegistryModel } from './types.ts';
import { fail, isObj, reply, type Reply } from './http.ts';
import { handleAdmin } from './admin.ts';
import { checkModelHealth, handleHealthCheck } from './health.ts';

export type { Reply };
export { checkModelHealth, handleHealthCheck };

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

export type { LearnerContext };
