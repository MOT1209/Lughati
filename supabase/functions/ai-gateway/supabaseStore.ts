import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { ExerciseItem } from './schemas.ts';
import type { AdminFeaturePatch, AdminModelPatch, AdminProviderPatch, AdminRoutePatch, AdminUser, AuditRow, ModelStats, PromptExtra, Store, StoredExercise, UsageFilter, UsageOverview, UsageRow } from './store.ts';
import type { AiSettings, ExerciseType, Feature, FeatureSetting, LearnerContext, ProviderRecord, RegistryModel, TaskRoute } from './types.ts';
import { aggregateModelStats, aggregateUsage, countsAgainstQuota, QUOTA_STATUSES, type UsageStatRow } from './usageStats.ts';

type Row = Record<string, unknown>;
const must = <T>(r: { data: T; error: unknown }): T => {
  if (r.error) throw new Error('db_error');
  return r.data;
};

const toModel = (r: Row): RegistryModel => ({
  id: r.id as string,
  provider: r.provider as string,
  modelId: r.model_id as string,
  pricingTier: r.pricing_tier as RegistryModel['pricingTier'],
  enabled: r.enabled as boolean,
  verifiedAt: (r.verified_at as string | null) ?? null,
  healthStatus: r.health_status as RegistryModel['healthStatus'],
  healthCheckedAt: (r.health_checked_at as string | null) ?? null,
  consecutiveFailures: (r.consecutive_failures as number) ?? 0,
  capabilities: (r.capabilities as Record<string, unknown>) ?? {},
});
const toRoute = (r: Row): TaskRoute => ({
  task: r.task as Feature,
  primaryModel: (r.primary_model as string | null) ?? null,
  fallbackModel: (r.fallback_model as string | null) ?? null,
  allowPaid: r.allow_paid as boolean,
  maxOutputTokens: r.max_output_tokens as number,
});
const toProvider = (r: Row): ProviderRecord => ({
  id: r.id as string,
  name: r.name as string,
  baseUrl: r.base_url as string,
  modelsUrl: (r.models_url as string | null) ?? null,
  hasKey: r.key_secret_id !== null && r.key_secret_id !== undefined,
  keyHint: (r.key_hint as string | null) ?? null,
  enabled: r.enabled as boolean,
  timeoutMs: (r.timeout_ms as number | null) ?? null,
  notes: (r.notes as string | null) ?? null,
  updatedAt: r.updated_at as string,
});
const toExercise = (r: Row): StoredExercise => ({ id: r.id as string, ...(r.content as ExerciseItem) });

/** Service-role implementation. RLS is bypassed here on purpose: every query is scoped by the caller id the gateway verified. */
export function createSupabaseStore(db: SupabaseClient): Store {
  return {
    async listModels() {
      return must(await db.from('ai_model_registry').select('*')).map(toModel);
    },
    async getRoute(feature) {
      const row = must(await db.from('ai_task_routing').select('*').eq('task', feature).maybeSingle());
      return row ? toRoute(row as Row) : null;
    },
    async listRouting() {
      return must(await db.from('ai_task_routing').select('*')).map(toRoute);
    },
    async reserve(userId, feature, dailyLimit, minuteLimit) {
      const rows = must(await db.rpc('ai_reserve', { p_user: userId, p_feature: feature, p_daily: dailyLimit, p_minute: minuteLimit })) as Row[];
      const r = rows[0];
      return { outcome: (r?.outcome as 'ok' | 'daily' | 'minute') ?? 'daily', logId: (r?.log_id as number | null) ?? null };
    },
    async finalizeLog(logId, f) {
      must(
        await db
          .from('ai_usage_logs')
          .update({ status: f.status, model_id: f.modelId ?? null, pricing_tier: f.pricingTier ?? null, input_tokens: f.inputTokens, output_tokens: f.outputTokens, duration_ms: f.durationMs, error_code: f.errorCode ?? null, error_detail: f.errorDetail ? f.errorDetail.slice(0, 300) : null })
          .eq('id', logId),
      );
    },
    async logEvent(userId, feature, status, errorCode) {
      must(await db.from('ai_usage_logs').insert({ user_id: userId, feature, status, error_code: errorCode ?? null }));
    },
    async updateModelHealth(modelId, p) {
      must(await db.from('ai_model_registry').update({ health_status: p.healthStatus, consecutive_failures: p.consecutiveFailures, health_checked_at: p.healthCheckedAt }).eq('id', modelId));
    },
    async getConversation(userId, id) {
      const row = must(await db.from('ai_conversations').select('id, feature').eq('id', id).eq('user_id', userId).maybeSingle());
      return row ? { id: (row as Row).id as string, feature: (row as Row).feature as string } : null;
    },
    async createConversation(userId, feature, ctx: LearnerContext, mode, title) {
      const row = must(
        await db
          .from('ai_conversations')
          .insert({ user_id: userId, feature, language_code: ctx.learningLanguage, explanation_language: ctx.explanationLanguage, level_id: ctx.level, mode, title })
          .select('id')
          .single(),
      );
      return (row as Row).id as string;
    },
    async recentMessages(conversationId, limit) {
      const rows = must(await db.from('ai_messages').select('role, content').eq('conversation_id', conversationId).order('id', { ascending: false }).limit(limit)) as Row[];
      return rows.reverse().map((r) => ({ role: r.role as 'user' | 'assistant', content: r.content as string }));
    },
    async addMessages(conversationId, userId, messages) {
      must(await db.from('ai_messages').insert(messages.map((m) => ({ conversation_id: conversationId, user_id: userId, role: m.role, content: m.content }))));
      await db.from('ai_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId);
    },
    async findExercises(language, level, topic, type: ExerciseType, limit) {
      const rows = must(await db.from('ai_generated_exercises').select('id, content').eq('language_code', language).eq('level_id', level).eq('topic', topic).eq('exercise_type', type).order('created_at', { ascending: false }).limit(limit)) as Row[];
      return rows.map(toExercise);
    },
    async saveExercises(items, level, modelId) {
      const out: StoredExercise[] = [];
      for (const { item, hash } of items) {
        const existing = await db.from('ai_generated_exercises').select('id, content').eq('content_hash', hash).maybeSingle();
        if (existing.data) {
          out.push(toExercise(existing.data as Row));
          continue;
        }
        const row = must(
          await db
            .from('ai_generated_exercises')
            .insert({ language_code: item.language, level_id: level, topic: item.topic, exercise_type: item.type, difficulty: item.difficulty, content: item, content_hash: hash, model_id: modelId })
            .select('id, content')
            .single(),
        );
        out.push(toExercise(row as Row));
      }
      return out;
    },
    async saveWriting(userId, ctx, original, corrected, result, modelId) {
      must(await db.from('ai_writing_feedback').insert({ user_id: userId, language_code: ctx.learningLanguage, level_id: ctx.level, original_text: original, corrected_text: corrected, result, model_id: modelId }));
    },
    async saveRecommendation(userId, kind, language, content, validFor) {
      must(await db.from('ai_learning_recommendations').upsert({ user_id: userId, kind, language_code: language, content, valid_for: validFor }, { onConflict: 'user_id,kind,language_code,valid_for' }));
    },
    async cacheGet(key) {
      const row = must(await db.from('ai_explanation_cache').select('content, hits').eq('cache_key', key).maybeSingle());
      if (!row) return null;
      await db.from('ai_explanation_cache').update({ hits: ((row as Row).hits as number) + 1 }).eq('cache_key', key);
      return (row as Row).content as string;
    },
    async cachePut(key, ctx, content, modelId) {
      await db.from('ai_explanation_cache').upsert({ cache_key: key, language_code: ctx.learningLanguage, explanation_language: ctx.explanationLanguage, level_id: ctx.level, content, model_id: modelId }, { onConflict: 'cache_key' });
    },
    async upsertModel(p: AdminModelPatch, verifiedAt) {
      const row: Row = { id: p.id };
      if (p.provider !== undefined) row.provider = p.provider;
      if (p.modelId !== undefined) row.model_id = p.modelId;
      else if (!(await db.from('ai_model_registry').select('id').eq('id', p.id).maybeSingle()).data) row.model_id = p.id;
      if (p.displayName !== undefined) row.display_name = p.displayName;
      if (p.pricingTier !== undefined) row.pricing_tier = p.pricingTier;
      if (p.enabled !== undefined) row.enabled = p.enabled;
      if (verifiedAt) row.verified_at = verifiedAt;
      if (p.verified === false) row.verified_at = null;
      if (p.contextTokens !== undefined) row.context_tokens = p.contextTokens;
      if (p.capabilities !== undefined) row.capabilities = p.capabilities;
      if (p.inputPricePerMtok !== undefined) row.input_price_per_mtok = p.inputPricePerMtok;
      if (p.outputPricePerMtok !== undefined) row.output_price_per_mtok = p.outputPricePerMtok;
      if (p.notes !== undefined) row.notes = p.notes;
      must(await db.from('ai_model_registry').upsert(row, { onConflict: 'id' }));
    },
    async setRoute(p: AdminRoutePatch) {
      const row: Row = { task: p.task };
      if (p.primaryModel !== undefined) row.primary_model = p.primaryModel;
      if (p.fallbackModel !== undefined) row.fallback_model = p.fallbackModel;
      if (p.allowPaid !== undefined) row.allow_paid = p.allowPaid;
      if (p.maxOutputTokens !== undefined) row.max_output_tokens = p.maxOutputTokens;
      must(await db.from('ai_task_routing').upsert(row, { onConflict: 'task' }));
    },
    async usageOverview(now: Date): Promise<UsageOverview> {
      const CAP = 20_000;
      const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
      const rows = must(await db.from('ai_usage_logs').select('user_id, feature, model_id, status, input_tokens, output_tokens, created_at').gte('created_at', since30).order('id', { ascending: false }).limit(CAP + 1)) as unknown as UsageStatRow[];
      const users = await db.auth.admin.listUsers({ page: 1, perPage: 1 });
      const totalUsers = (users.data as { total?: number } | null)?.total ?? users.data?.users?.length ?? 0;
      return { totalUsers, ...aggregateUsage(rows.slice(0, CAP), now, rows.length > CAP) };
    },
    async modelStats(now: Date): Promise<Record<string, ModelStats>> {
      const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
      const rows = must(await db.from('ai_usage_logs').select('model_id, status, duration_ms').gte('created_at', since).not('model_id', 'is', null).limit(20_000)) as unknown as UsageStatRow[];
      return aggregateModelStats(rows);
    },
    async recentUsage(limit: number, f: UsageFilter = {}): Promise<UsageRow[]> {
      let q = db.from('ai_usage_logs').select('*');
      if (f.feature) q = q.eq('feature', f.feature);
      if (f.modelId) q = q.eq('model_id', f.modelId);
      if (f.status) q = q.eq('status', f.status);
      if (f.userId) q = q.eq('user_id', f.userId);
      if (f.from) q = q.gte('created_at', f.from);
      if (f.to) q = q.lte('created_at', f.to);
      const rows = must(await q.order('id', { ascending: false }).limit(limit)) as Row[];
      const emails = new Map<string, string>();
      const listed = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
      for (const u of listed.data?.users ?? []) if (u.email) emails.set(u.id, u.email);
      return rows.map((r) => ({
        id: r.id as number,
        userId: r.user_id as string,
        feature: r.feature as string,
        modelId: (r.model_id as string | null) ?? null,
        pricingTier: (r.pricing_tier as string | null) ?? null,
        status: r.status as string,
        errorCode: (r.error_code as string | null) ?? null,
        errorDetail: (r.error_detail as string | null) ?? null,
        userEmail: emails.get(r.user_id as string) ?? null,
        inputTokens: (r.input_tokens as number) ?? 0,
        outputTokens: (r.output_tokens as number) ?? 0,
        durationMs: (r.duration_ms as number | null) ?? null,
        createdAt: r.created_at as string,
      }));
    },
    async listUsers(page: number, perPage: number, now: Date, query?: string): Promise<AdminUser[]> {
      // The Auth admin API has no e-mail search: a search scans up to 1000 accounts and filters here.
      const listed = query ? await db.auth.admin.listUsers({ page: 1, perPage: 1000 }) : await db.auth.admin.listUsers({ page, perPage });
      if (listed.error) throw new Error('db_error');
      const needle = (query ?? '').toLowerCase();
      const users = needle ? listed.data.users.filter((u) => (u.email ?? '').toLowerCase().includes(needle)).slice(0, perPage) : listed.data.users;
      const ids = users.map((u) => u.id);
      const limits = new Map<string, number>();
      const used = new Map<string, number>();
      if (ids.length) {
        for (const r of must(await db.from('ai_user_limits').select('user_id, daily_requests').in('user_id', ids)) as Row[]) limits.set(r.user_id as string, r.daily_requests as number);
        const since = new Date(now.getTime() - 86_400_000).toISOString();
        for (const r of must(await db.from('ai_usage_logs').select('user_id, status, model_id').in('user_id', ids).in('status', [...QUOTA_STATUSES]).gte('created_at', since)) as Row[]) {
          if (countsAgainstQuota(r.status as string, r.model_id as string | null)) used.set(r.user_id as string, (used.get(r.user_id as string) ?? 0) + 1);
        }
      }
      return users.map((u) => {
        const bannedUntil = (u as { banned_until?: string | null }).banned_until;
        return {
          id: u.id,
          email: u.email ?? null,
          createdAt: u.created_at,
          lastSignInAt: u.last_sign_in_at ?? null,
          banned: Boolean(bannedUntil && new Date(bannedUntil).getTime() > now.getTime()),
          isAdmin: (u.app_metadata as { role?: string } | undefined)?.role === 'admin',
          requests24h: used.get(u.id) ?? 0,
          dailyLimit: limits.get(u.id) ?? null,
        };
      });
    },
    async setUserLimit(userId: string, dailyRequests: number | null) {
      if (dailyRequests === null) must(await db.from('ai_user_limits').delete().eq('user_id', userId));
      else must(await db.from('ai_user_limits').upsert({ user_id: userId, daily_requests: dailyRequests }, { onConflict: 'user_id' }));
    },
    async setUserBanned(userId: string, banned: boolean) {
      const r = await db.auth.admin.updateUserById(userId, { ban_duration: banned ? '876000h' : 'none' });
      if (r.error) throw new Error('db_error');
    },
    async getUserRole(userId: string) {
      const r = await db.auth.admin.getUserById(userId);
      // Fail closed: a failed lookup must not let the ban through as "not an admin".
      if (r.error) throw new Error('db_error');
      if (!r.data.user) return null;
      return (r.data.user.app_metadata as { role?: string } | undefined)?.role ?? null;
    },
    async getUserLimit(userId) {
      const row = must(await db.from('ai_user_limits').select('daily_requests').eq('user_id', userId).maybeSingle()) as Row | null;
      return row ? (row.daily_requests as number) : null;
    },
    async getUserBanned(userId) {
      const r = await db.auth.admin.getUserById(userId);
      if (r.error) throw new Error('db_error');
      const until = (r.data.user as { banned_until?: string | null } | null)?.banned_until;
      return Boolean(until && new Date(until).getTime() > Date.now());
    },
    async audit(e) {
      must(await db.from('admin_audit_log').insert({ admin_id: e.adminId, admin_email: e.adminEmail, action: e.action, target: e.target, before: e.before ?? null, after: e.after ?? null }));
    },
    async listAudit(limit): Promise<AuditRow[]> {
      const rows = must(await db.from('admin_audit_log').select('*').order('id', { ascending: false }).limit(limit)) as Row[];
      return rows.map((r) => ({
        id: r.id as number,
        adminId: (r.admin_id as string | null) ?? null,
        adminEmail: (r.admin_email as string | null) ?? null,
        action: r.action as string,
        target: (r.target as string | null) ?? null,
        before: r.before ?? null,
        after: r.after ?? null,
        createdAt: r.created_at as string,
      }));
    },
    async getPromptExtra(feature) {
      const row = must(await db.from('ai_prompt_overrides').select('extra_instructions').eq('feature', feature).maybeSingle()) as Row | null;
      return row ? (row.extra_instructions as string) : null;
    },
    async listPromptExtras(): Promise<PromptExtra[]> {
      const rows = must(await db.from('ai_prompt_overrides').select('feature, extra_instructions, updated_at')) as Row[];
      return rows.map((r) => ({ feature: r.feature as Feature, text: r.extra_instructions as string, updatedAt: r.updated_at as string }));
    },
    async setPromptExtra(feature, text, adminId) {
      if (text === null) must(await db.from('ai_prompt_overrides').delete().eq('feature', feature));
      else must(await db.from('ai_prompt_overrides').upsert({ feature, extra_instructions: text, updated_by: adminId }, { onConflict: 'feature' }));
    },
    async listProviders() {
      // The Vault secret id only tells whether a key exists; the key itself is never selected here.
      const rows = must(await db.from('ai_providers').select('id, name, base_url, models_url, key_secret_id, key_hint, enabled, timeout_ms, notes, updated_at').order('id')) as Row[];
      return rows.map(toProvider);
    },
    async getProviderKey(id, baseUrl, modelsUrl) {
      const key = must(await db.rpc('ai_provider_key', { p_provider: id, p_base_url: baseUrl, p_models_url: modelsUrl })) as unknown;
      return typeof key === 'string' && key.length > 0 ? key : null;
    },
    async upsertProvider(p: AdminProviderPatch) {
      const row: Row = { id: p.id };
      if (p.name !== undefined) row.name = p.name;
      if (p.baseUrl !== undefined) row.base_url = p.baseUrl;
      if (p.modelsUrl !== undefined) row.models_url = p.modelsUrl;
      if (p.enabled !== undefined) row.enabled = p.enabled;
      if (p.timeoutMs !== undefined) row.timeout_ms = p.timeoutMs;
      if (p.notes !== undefined) row.notes = p.notes;
      const exists = (await db.from('ai_providers').select('id').eq('id', p.id).maybeSingle()).data;
      if (exists) must(await db.from('ai_providers').update(row).eq('id', p.id));
      else must(await db.from('ai_providers').insert(row));
    },
    async setProviderKey(id, key) {
      must(await db.rpc('ai_provider_set_key', { p_provider: id, p_key: key }));
    },
    async deleteProvider(id) {
      must(await db.rpc('ai_provider_delete', { p_provider: id }));
    },
    async listFeatureSettings(): Promise<FeatureSetting[]> {
      const rows = must(await db.from('ai_feature_settings').select('feature, enabled, temperature')) as Row[];
      return rows.map((r) => ({ feature: r.feature as Feature, enabled: r.enabled as boolean, temperature: Number(r.temperature) }));
    },
    async setFeatureSetting(p: AdminFeaturePatch, adminId) {
      const row: Row = { feature: p.feature, updated_by: adminId };
      if (p.enabled !== undefined) row.enabled = p.enabled;
      if (p.temperature !== undefined) row.temperature = p.temperature;
      must(await db.from('ai_feature_settings').upsert(row, { onConflict: 'feature' }));
    },
    async getAiSettings(): Promise<AiSettings> {
      const r = must(await db.from('ai_settings').select('*').eq('id', 1).maybeSingle()) as Row | null;
      const n = (v: unknown) => (typeof v === 'number' ? v : null);
      return { dailyRequestLimit: n(r?.daily_request_limit), minuteLimit: n(r?.minute_limit), maxOutputTokens: n(r?.max_output_tokens), requestTimeoutMs: n(r?.request_timeout_ms) };
    },
    async setAiSettings(p: Partial<AiSettings>, adminId) {
      const row: Row = { id: 1, updated_by: adminId };
      if (p.dailyRequestLimit !== undefined) row.daily_request_limit = p.dailyRequestLimit;
      if (p.minuteLimit !== undefined) row.minute_limit = p.minuteLimit;
      if (p.maxOutputTokens !== undefined) row.max_output_tokens = p.maxOutputTokens;
      if (p.requestTimeoutMs !== undefined) row.request_timeout_ms = p.requestTimeoutMs;
      must(await db.from('ai_settings').upsert(row, { onConflict: 'id' }));
    },
  };
}
