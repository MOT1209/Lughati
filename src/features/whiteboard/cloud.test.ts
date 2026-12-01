import { createMemoryStorage } from '@/services/storage';

import { createSyncedBoardRepository, type RemoteBoardStore } from './cloud';
import type { Board } from './model';
import { createBoard, createBoardRepository } from './repository';

const at = (iso: string, b: Board): Board => ({ ...b, updatedAt: iso });

function fakeRemote(initial: Board[] = []) {
  const rows = new Map(initial.map((b) => [b.id, b]));
  let down = false;
  const remote: RemoteBoardStore = {
    list: jest.fn(async () => {
      if (down) throw new Error('offline');
      return [...rows.values()];
    }),
    upsert: jest.fn(async (_u: string, b: Board) => {
      if (down) throw new Error('offline');
      rows.set(b.id, b);
    }),
    remove: jest.fn(async (id: string) => {
      if (down) throw new Error('offline');
      rows.delete(id);
    }),
  };
  return { remote, rows, setDown: (v: boolean) => (down = v) };
}

const setup = (initial: Board[] = []) => {
  const storage = createMemoryStorage();
  const local = createBoardRepository(storage, 'u1');
  const r = fakeRemote(initial);
  return { storage, local, ...r, repo: createSyncedBoardRepository(local, r.remote, 'u1', storage) };
};

describe('synced whiteboards', () => {
  it('saves locally first and uploads the stored board', async () => {
    const { repo, rows, local } = setup();
    const stored = await repo.save(createBoard(null, 'A'));
    expect((await local.get(stored.id))?.title).toBe('A');
    expect(rows.get(stored.id)?.updatedAt).toBe(stored.updatedAt);
  });

  it('pulls a board from another device and keeps the newer copy per board', async () => {
    const shared = createBoard(null, 'old');
    const { repo, local } = setup([at('2026-12-02T00:00:00.000Z', { ...shared, title: 'newer in cloud' })]);
    await local.put(at('2026-12-01T00:00:00.000Z', shared));
    await repo.list();
    expect((await local.get(shared.id))?.title).toBe('newer in cloud');
  });

  it('uploads a local board that is newer than the cloud copy', async () => {
    const shared = createBoard(null, 'cloud');
    const { repo, local, rows } = setup([at('2026-12-01T00:00:00.000Z', shared)]);
    await local.put(at('2026-12-03T00:00:00.000Z', { ...shared, title: 'mine' }));
    await repo.list();
    expect(rows.get(shared.id)?.title).toBe('mine');
  });

  it('works offline and catches up on the next list', async () => {
    const { repo, rows, setDown } = setup();
    setDown(true);
    const stored = await repo.save(createBoard(null, 'offline'));
    expect((await repo.list()).map((b) => b.id)).toEqual([stored.id]);
    expect(rows.size).toBe(0);
    setDown(false);
    await repo.list();
    expect(rows.has(stored.id)).toBe(true);
  });

  it('never deletes a local board and does not resurrect one deleted on another device', async () => {
    const { repo, rows, local } = setup();
    const stored = await repo.save(createBoard(null, 'synced'));
    rows.delete(stored.id); // deleted on another device
    await repo.list();
    expect(await local.get(stored.id)).not.toBeNull();
    expect(rows.has(stored.id)).toBe(false);
  });

  it('removes the board locally and in the cloud', async () => {
    const { repo, rows, local } = setup();
    const stored = await repo.save(createBoard(null, 'bye'));
    await repo.remove(stored.id);
    expect(await local.get(stored.id)).toBeNull();
    expect(rows.has(stored.id)).toBe(false);
  });
});
