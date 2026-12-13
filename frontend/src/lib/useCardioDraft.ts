import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useAccount } from './auth';
import { toCardioBody, type Cardio } from './cardio';
import { deleteDraft, draftKey, hasPending, loadDraft, saveDraft, type LocalDraft } from './draftStore';
import { uuid } from './training';
import type { SyncStatus } from './useWorkoutDraft';

// Cardio drafts follow the S01 strength contract (see useWorkoutDraft.ts):
// every edit (incl. timer start/pause/stop with absolute timestamps) → IndexedDB → debounced PUT with revision;
// pending edits are cleared only after the server confirmed them; 409 freezes and asks; finishing needs the network.

const DEBOUNCE_MS = 1200;
const RETRY_MS = 5000;

export function useCardioDraft(id: string) {
  const { username, csrf } = useAccount();

  const [cardio, setCardio] = useState<Cardio | null>(null);
  const [status, setStatus] = useState<SyncStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [storageOk, setStorageOk] = useState(true);
  const [conflict, setConflict] = useState<Cardio | null>(null);

  const ref = useRef<LocalDraft<Cardio> | null>(null);
  const frozen = useRef(false);
  const running = useRef<Promise<void> | null>(null);
  const debounce = useRef<number | undefined>(undefined);
  const retry = useRef<number | undefined>(undefined);
  const finishId = useRef(uuid());
  const alive = useRef(true);

  const persist = useCallback(async () => {
    const d = ref.current;
    if (!d) return;
    try {
      await saveDraft({ ...d, updatedAt: Date.now() });
      setStorageOk(true);
    } catch {
      setStorageOk(false);
    }
  }, []);

  const syncOnce = useCallback(async () => {
    const d = ref.current;
    if (!d || frozen.current) return;
    if (!hasPending(d)) {
      setStatus('synced');
      return;
    }
    const sentSeq = d.editSeq;
    setStatus('syncing');
    try {
      const server = await api<Cardio>(`/cardio/${d.workoutId}`, { method: 'PUT', body: toCardioBody(d.workout, d.baseRevision), csrf });
      d.baseRevision = server.revision;
      d.syncedSeq = sentSeq;
      d.workout = d.editSeq === sentSeq ? server : { ...d.workout, revision: server.revision };
      if (alive.current) setCardio(d.workout);
      await persist();
      setError(null);
      setStatus(hasPending(d) ? 'local' : 'synced');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'revision_conflict') {
        frozen.current = true;
        setConflict(((e.data as { server?: Cardio } | undefined)?.server ?? null) as Cardio | null);
        setStatus('conflict');
      } else if (e instanceof ApiError && e.status === 0) {
        setStatus('offline');
        window.clearTimeout(retry.current);
        retry.current = window.setTimeout(() => void syncNow(), RETRY_MS);
      } else {
        setStatus('error');
        setError(e instanceof ApiError && e.status === 401 ? '登录已失效：数据仍保存在本机，请重新登录后回到此页同步' : e instanceof Error ? e.message : '同步失败');
      }
      throw e;
    }
  }, [csrf, persist]);

  const syncNow = useCallback(async (): Promise<void> => {
    window.clearTimeout(debounce.current);
    if (running.current) return running.current;
    const run = (async () => {
      try {
        while (ref.current && hasPending(ref.current) && !frozen.current) await syncOnce();
        if (ref.current && !hasPending(ref.current)) setStatus('synced');
      } catch {
        /* status already set */
      }
    })();
    running.current = run;
    // Clear the lock in a .finally() callback, which always runs after the assignment above. A `finally` block
    // inside the async IIFE runs synchronously when nothing is pending (no await hit), i.e. BEFORE
    // `running.current = run`, which left a settled promise as a permanent lock: every later sync was skipped.
    void run.finally(() => {
      if (running.current === run) running.current = null;
    });
    return run;
  }, [syncOnce]);

  const schedule = useCallback(
    (ms: number) => {
      window.clearTimeout(debounce.current);
      debounce.current = window.setTimeout(() => void syncNow(), ms);
    },
    [syncNow],
  );

  useEffect(() => {
    alive.current = true;
    if (!username) return;
    let cancelled = false;
    (async () => {
      let local: LocalDraft<Cardio> | undefined;
      try {
        local = await loadDraft<Cardio>(username, id);
      } catch {
        setStorageOk(false);
      }
      let server: Cardio | null = null;
      let netError: unknown = null;
      try {
        server = await api<Cardio>(`/cardio/${id}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          if (local) await deleteDraft(username, id).catch(() => undefined);
          if (!cancelled) {
            setError('有氧记录不存在或已被放弃/删除');
            setStatus('error');
          }
          return;
        }
        netError = e;
      }
      if (cancelled) return;
      if (server && server.status !== 'draft') {
        await deleteDraft(username, id).catch(() => undefined);
        setCardio(server);
        setStatus('finished');
        return;
      }
      if (local && hasPending(local)) {
        ref.current = local;
        if (server && server.revision !== local.baseRevision) {
          frozen.current = true;
          setConflict(server);
          setStatus('conflict');
        } else {
          setStatus(server ? 'local' : 'offline');
          if (server) schedule(0);
          else retry.current = window.setTimeout(() => void syncNow(), RETRY_MS);
        }
      } else if (server) {
        ref.current = {
          key: draftKey(username, id),
          username,
          workoutId: id,
          kind: 'cardio',
          workout: server,
          baseRevision: server.revision,
          editSeq: local?.editSeq ?? 0,
          syncedSeq: local?.editSeq ?? 0,
          timer: null,
          updatedAt: Date.now(),
        };
        setStatus('synced');
        void persist();
      } else if (local) {
        ref.current = local;
        setStatus('offline');
      } else {
        setError(netError instanceof Error ? netError.message : '加载失败');
        setStatus('error');
        return;
      }
      setCardio(ref.current.workout);
    })();
    const onOnline = () => {
      if (ref.current && hasPending(ref.current)) void syncNow();
    };
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      alive.current = false;
      window.removeEventListener('online', onOnline);
      window.clearTimeout(debounce.current);
      window.clearTimeout(retry.current);
    };
  }, [username, id]);

  /** Apply a local edit: memory → IndexedDB → (debounced) server. Timer actions sync immediately. */
  const edit = useCallback(
    (fn: (c: Cardio) => void, opts: { immediate?: boolean } = {}) => {
      const d = ref.current;
      if (!d) return;
      const c = structuredClone(d.workout);
      fn(c);
      d.workout = c;
      d.editSeq += 1;
      setCardio(c);
      // The browser already knows it is offline: say so at once instead of waiting for a failed request.
      if (!frozen.current) setStatus((s) => (!navigator.onLine || s === 'offline' ? 'offline' : s === 'error' ? s : 'local'));
      void persist().then(() => {
        if (!frozen.current) schedule(opts.immediate ? 0 : DEBOUNCE_MS);
      });
    },
    [persist, schedule],
  );

  const resolveConflict = useCallback(
    async (keep: 'server' | 'local') => {
      const d = ref.current;
      if (!d || !conflict) return;
      if (keep === 'server') {
        d.workout = conflict;
        d.baseRevision = conflict.revision;
        d.syncedSeq = d.editSeq;
      } else {
        d.baseRevision = conflict.revision;
        d.editSeq += 1;
      }
      frozen.current = false;
      setConflict(null);
      setCardio(d.workout);
      await persist();
      if (keep === 'local') await syncNow();
      else setStatus('synced');
    },
    [conflict, persist, syncNow],
  );

  /** Finishing needs the network and every local edit confirmed by the server. */
  const finish = useCallback(async () => {
    const d = ref.current;
    if (!d) throw new Error('草稿未加载');
    if (frozen.current) throw new Error('请先处理版本冲突');
    await syncNow();
    if (hasPending(d)) throw new Error('还有未同步的数据：请联网后重试，记录仍保存在本机');
    const res = await api<{ cardio: Cardio; alreadyFinished: boolean }>(`/cardio/${d.workoutId}/finish`, {
      method: 'POST',
      body: { requestId: finishId.current, baseRevision: d.baseRevision },
      csrf,
    });
    await deleteDraft(username, d.workoutId).catch(() => undefined);
    frozen.current = true;
    return res;
  }, [csrf, syncNow, username]);

  const discard = useCallback(async () => {
    const d = ref.current;
    if (!d) return;
    await api(`/cardio/${d.workoutId}/discard`, { method: 'POST', csrf });
    await deleteDraft(username, d.workoutId).catch(() => undefined);
    frozen.current = true;
  }, [csrf, username]);

  return { cardio, status, error, storageOk, conflict, edit, syncNow, resolveConflict, finish, discard };
}
