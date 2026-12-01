import type { SupabaseClient } from '@supabase/supabase-js';

import type { KeyValueStorage } from '@/services/storage';
import { STORAGE_KEYS } from '@/constants/app';

import { LIMITS, type Board } from './model';
import type { BoardRepository } from './repository';
import { parseBoard } from './serialize';

/** The account's boards in the cloud (Supabase table `whiteboards`, owner-only through RLS). */
export interface RemoteBoardStore {
  list(): Promise<Board[]>;
  upsert(userId: string, board: Board): Promise<void>;
  remove(id: string): Promise<void>;
}

export function createSupabaseBoardStore(client: SupabaseClient): RemoteBoardStore {
  return {
    async list() {
      const { data, error } = await client.from('whiteboards').select('doc').order('updated_at', { ascending: false }).limit(LIMITS.boardsPerUser);
      if (error) throw new Error('whiteboards_list_failed');
      return (data ?? []).map((row: { doc: unknown }) => parseBoard(row.doc)).filter((b): b is Board => b !== null);
    },
    async upsert(userId, board) {
      const { error } = await client
        .from('whiteboards')
        .upsert({ user_id: userId, id: board.id, title: board.title, lesson_id: board.lessonId, doc: board }, { onConflict: 'user_id,id' });
      if (error) throw new Error('whiteboards_upsert_failed');
    },
    async remove(id) {
      const { error } = await client.from('whiteboards').delete().eq('id', id);
      if (error) throw new Error('whiteboards_delete_failed');
    },
  };
}

/**
 * Local-first board store that mirrors the account's boards in the cloud. The device copy is
 * always written first and always readable offline; the cloud is best effort (any failure is
 * ignored and retried on the next list). Per board the newer `updatedAt` wins. A sync never
 * deletes a local board: one that was synced before and is gone from the cloud (deleted on
 * another device) is kept here but no longer uploaded.
 */
export function createSyncedBoardRepository(local: BoardRepository, remote: RemoteBoardStore, userId: string, storage: KeyValueStorage): BoardRepository {
  const syncedKey = `${STORAGE_KEYS.whiteboards}:synced:${userId}`;
  const readSynced = async (): Promise<Set<string>> => {
    try {
      const raw = await storage.getItem(syncedKey);
      const list: unknown = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []);
    } catch {
      return new Set();
    }
  };
  const writeSynced = (ids: Set<string>) => storage.setItem(syncedKey, JSON.stringify([...ids])).catch(() => undefined);

  async function push(board: Board, synced: Set<string>) {
    await remote.upsert(userId, board);
    synced.add(board.id);
  }

  return {
    async list() {
      try {
        const [remoteBoards, synced] = await Promise.all([remote.list(), readSynced()]);
        const remoteById = new Map(remoteBoards.map((b) => [b.id, b]));
        for (const r of remoteBoards) {
          const mine = await local.get(r.id);
          if (!mine || r.updatedAt > mine.updatedAt) await local.put(r);
          synced.add(r.id);
        }
        for (const summary of await local.list()) {
          const r = remoteById.get(summary.id);
          if (r && r.updatedAt >= summary.updatedAt) continue;
          if (!r && synced.has(summary.id)) continue; // deleted elsewhere: keep locally, do not resurrect
          const mine = await local.get(summary.id);
          if (mine) await push(mine, synced).catch(() => undefined);
        }
        await writeSynced(synced);
      } catch {
        /* offline or the table is missing: the device copy still works */
      }
      return local.list();
    },
    get: (id) => local.get(id),
    async save(board) {
      const stored = await local.save(board);
      const synced = await readSynced();
      await push(stored, synced)
        .then(() => writeSynced(synced))
        .catch(() => undefined);
      return stored;
    },
    put: (board) => local.put(board),
    async remove(id) {
      await local.remove(id);
      await remote.remove(id).catch(() => undefined);
    },
  };
}
