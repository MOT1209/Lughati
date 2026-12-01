import { useMemo } from 'react';

import { getSupabase } from '@/services/backend/client';
import { deviceStorage } from '@/services/storage';
import { useAuthStore } from '@/store/authStore';

import { createSupabaseBoardStore, createSyncedBoardRepository } from './cloud';
import { createBoardRepository, type BoardRepository } from './repository';

/** The signed-in user's boards: synced with the account when a backend is configured, device-only otherwise. */
export function useBoardRepository(): { repo: BoardRepository; userId: string } {
  const userId = useAuthStore((s) => s.session?.user.id ?? '');
  const repo = useMemo(() => {
    const local = createBoardRepository(deviceStorage, userId);
    const client = getSupabase();
    return client && userId ? createSyncedBoardRepository(local, createSupabaseBoardStore(client), userId, deviceStorage) : local;
  }, [userId]);
  return { repo, userId };
}
