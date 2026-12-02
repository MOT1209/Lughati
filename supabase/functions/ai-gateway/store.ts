import type { ExerciseItem } from './schemas.ts';
import type { AiSettings, ExerciseType, Feature, FeatureSetting, LearnerContext, ProviderRecord, RegistryModel, TaskRoute } from './types.ts';

export interface StoredExercise extends ExerciseItem {
  id: string;
}

export interface AdminModelPatch {
  id: string;
  /** Provider id (an ai_providers row, or LEGACY_PROVIDER). */
  provider?: string;
  modelId?: string;
  displayName?: string;
  pricingTier?: 'free' | 'paid' | 'unknown';
  enabled?: boolean;
  verified?: boolean;
  contextTokens?: number | null;
  capabilities?: Record<string, unknown>;
  inputPricePerMtok?: number | null;
  outputPricePerMtok?: number | null;
  notes?: string | null;
}

export interface AdminProviderPatch {
  id: string;
  name?: string;
  baseUrl?: string;
  modelsUrl?: string | null;
  enabled?: boolean;
  timeoutMs?: number | null;
  notes?: string | null;
}

export interface AdminFeaturePatch {
  feature: Feature;
  enabled?: boolean;
  temperature?: number;
}

export interface AdminRoutePatch {
  task: Feature;
  primaryModel?: string | null;
  fallbackModel?: string | null;
  allowPaid?: boolean;
  maxOutputTokens?: number;
}

export interface UsageOverview {
  totalUsers: number;
  activeUsers7d: number;
  requests24h: number;
  requests7d: number;
  byStatus24h: Record<string, number>;
  byModel7d: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
  byFeature7d: Record<string, number>;
  /** True when the 7-day window held more rows than the aggregation cap, so the figures are a lower bound. */
  truncated: boolean;
  /** One entry per UTC day for the last 30 days, oldest first. */
  daily30d: { date: string; requests: number; errors: number }[];
  /** Share of counted requests in the last 7 days that did not end 'ok' (0..1). */
  errorRate7d: number;
  inputTokens7d: number;
  outputTokens7d: number;
  generatedAt: string;
}

export interface ModelStats {
  requests: number;
  failures: number;
  avgDurationMs: number | null;
}

export interface UsageFilter {
  feature?: string;
  modelId?: string;
  status?: string;
  userId?: string;
  from?: string;
  to?: string;
}

export interface UsageRow {
  id: number;
  userId: string;
  feature: string;
  modelId: string | null;
  pricingTier: string | null;
  status: string;
  errorCode: string | null;
  /** Short, fixed-format reason (model + error kind + HTTP status); never a provider response body. */
  errorDetail: string | null;
  userEmail: string | null;
  inputTokens: number;
  outputTokens: number;
  durationMs: number | null;
  createdAt: string;
}

export interface AdminUser {
  id: string;
  email: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  banned: boolean;
  isAdmin: boolean;
  requests24h: number;
  dailyLimit: number | null;
}

export interface AuditEntry {
  adminId: string | null;
  adminEmail: string | null;
  action: string;
  target: string | null;
  before: unknown;
  after: unknown;
}

export interface AuditRow extends AuditEntry {
  id: number;
  createdAt: string;
}

export interface PromptExtra {
  feature: Feature;
  text: string;
  updatedAt: string;
}

/** Everything the gateway needs from the database; the Supabase implementation lives in supabaseStore.ts. */
export interface Store {
  listModels(): Promise<RegistryModel[]>;
  getRoute(feature: Feature): Promise<TaskRoute | null>;
  reserve(userId: string, feature: Feature, dailyLimit: number, minuteLimit: number): Promise<{ outcome: 'ok' | 'daily' | 'minute'; logId: number | null }>;
  finalizeLog(logId: number, fields: { status: 'ok' | 'error' | 'unavailable' | 'invalid'; modelId?: string; pricingTier?: string; inputTokens: number; outputTokens: number; durationMs: number; errorCode?: string; errorDetail?: string }): Promise<void>;
  logEvent(userId: string, feature: Feature, status: 'cache_hit' | 'invalid' | 'unavailable', errorCode?: string): Promise<void>;
  updateModelHealth(modelId: string, patch: { healthStatus: string; consecutiveFailures: number; healthCheckedAt: string }): Promise<void>;
  getConversation(userId: string, id: string): Promise<{ id: string; feature: string } | null>;
  createConversation(userId: string, feature: 'tutor' | 'speaking', ctx: LearnerContext, mode: string | null, title: string): Promise<string>;
  recentMessages(conversationId: string, limit: number): Promise<{ role: 'user' | 'assistant'; content: string }[]>;
  addMessages(conversationId: string, userId: string, messages: { role: 'user' | 'assistant'; content: string }[]): Promise<void>;
  findExercises(language: string, level: string, topic: string, type: ExerciseType, limit: number): Promise<StoredExercise[]>;
  saveExercises(items: { item: ExerciseItem; hash: string }[], level: string, modelId: string): Promise<StoredExercise[]>;
  saveWriting(userId: string, ctx: LearnerContext, original: string, corrected: string, result: unknown, modelId: string): Promise<void>;
  saveRecommendation(userId: string, kind: 'daily' | 'weekly', language: string, content: unknown, validFor: string): Promise<void>;
  cacheGet(key: string): Promise<string | null>;
  cachePut(key: string, ctx: LearnerContext, content: string, modelId: string): Promise<void>;
  listRouting(): Promise<TaskRoute[]>;
  upsertModel(patch: AdminModelPatch, verifiedAt: string | null): Promise<void>;
  setRoute(patch: AdminRoutePatch): Promise<void>;
  usageOverview(now: Date): Promise<UsageOverview>;
  /** Per registry model over the last 7 days: request count, failures and mean latency. */
  modelStats(now: Date): Promise<Record<string, ModelStats>>;
  recentUsage(limit: number, filter?: UsageFilter): Promise<UsageRow[]>;
  /** `query` filters by e-mail substring (case-insensitive). */
  listUsers(page: number, perPage: number, now: Date, query?: string): Promise<AdminUser[]>;
  /** null removes the per-user override (the global default applies again). */
  setUserLimit(userId: string, dailyRequests: number | null): Promise<void>;
  setUserBanned(userId: string, banned: boolean): Promise<void>;
  /** The target account's app_metadata.role (null when unset or the account does not exist). */
  getUserRole(userId: string): Promise<string | null>;
  getUserLimit(userId: string): Promise<number | null>;
  getUserBanned(userId: string): Promise<boolean>;
  /** Append-only record of every administrative change. */
  audit(entry: AuditEntry): Promise<void>;
  listAudit(limit: number): Promise<AuditRow[]>;
  /** Extra admin instructions appended to a feature's built-in system prompt (null = none). */
  getPromptExtra(feature: Feature): Promise<string | null>;
  listPromptExtras(): Promise<PromptExtra[]>;
  setPromptExtra(feature: Feature, text: string | null, adminId: string): Promise<void>;
  /** Providers without their keys; hasKey/keyHint tell whether one is stored. */
  listProviders(): Promise<ProviderRecord[]>;
  /** The decrypted key (Vault), for provider calls only. Never returned by an admin action. */
  getProviderKey(id: string, baseUrl: string, modelsUrl: string | null): Promise<string | null>;
  upsertProvider(patch: AdminProviderPatch): Promise<void>;
  setProviderKey(id: string, key: string): Promise<void>;
  deleteProvider(id: string): Promise<void>;
  listFeatureSettings(): Promise<FeatureSetting[]>;
  setFeatureSetting(patch: AdminFeaturePatch, adminId: string): Promise<void>;
  getAiSettings(): Promise<AiSettings>;
  setAiSettings(patch: Partial<AiSettings>, adminId: string): Promise<void>;
}
