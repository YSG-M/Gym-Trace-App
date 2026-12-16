import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useAccount } from './auth';
import { deleteDraft, draftKey, hasPending, loadDraft, saveDraft, type LocalDraft, type RestTimer } from './draftStore';
import { toSaveBody, uuid, type Workout } from './training';

// Draft reliability (S01):
// 1. Every edit is first written to IndexedDB (per account + draft id), then synced (debounced; set ticks immediately).
// 2. Pending local edits are cleared only after the server confirmed that exact edit sequence.
// 3. A 409 revision conflict freezes automatic writes until the user picks the server or the local version.
// 4. Network failures keep the data locally and retry (every 5 s and on the `online` event).

export type SyncStatus = 'loading' | 'local' | 'syncing' | 'synced' | 'offline' | 'error' | 'conflict' | 'finished';

const DEBOUNCE_MS = 1200;
const RETRY_MS = 5000;

export function useWorkoutDraft(workoutId: string) {
  const { username, csrf } = useAccount();

  const [workout, setWorkout] = useState<Workout | null>(null);
  const [status, setStatus] = useState<SyncStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [storageOk, setStorageOk] = useState(true);
  const [conflict, setConflict] = useState<Workout | null>(null);
  const [timer, setTimerState] = useState<RestTimer | null>(null);

  const ref = useRef<LocalDraft | null>(null);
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
      const server = await api<Workout>(`/workouts/${d.workoutId}`, { method: 'PUT', body: toSaveBody(d.workout, d.baseRevision), csrf });
      d.baseRevision = server.revision;
      d.syncedSeq = sentSeq;
      if (d.editSeq === sentSeq) d.workout = server;
      else d.workout = { ...d.workout, revision: server.revision, previous: server.previous, suggestions: server.suggestions };
      if (alive.current) setWorkout(d.workout);
      await persist();
      setError(null);
      setStatus(hasPending(d) ? 'local' : 'synced');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'revision_conflict') {
        frozen.current = true;
        setConflict(((e.data as { server?: Workout } | undefined)?.server ?? null) as Workout | null);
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

  /** Syncs until nothing is pending (or a failure). Concurrent callers share one run. */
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

  // Initial load: reconcile the local copy with the server copy.
  useEffect(() => {
    alive.current = true;
    if (!username) return;
    let cancelled = false;
    (async () => {
      let local: LocalDraft | undefined;
      try {
        local = await loadDraft(username, workoutId);
      } catch {
        setStorageOk(false);
      }
      let server: Workout | null = null;
      let netError: unknown = null;
      try {
        server = await api<Workout>(`/workouts/${workoutId}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          if (local) await deleteDraft(username, workoutId).catch(() => undefined);
          if (!cancelled) {
            setError('训练不存在或已被放弃/删除');
            setStatus('error');
          }
          return;
        }
        netError = e;
      }
      if (cancelled) return;
      if (server && server.status !== 'draft') {
        await deleteDraft(username, workoutId).catch(() => undefined);
        setWorkout(server);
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
          if (server) local.workout = { ...local.workout, previous: server.previous, suggestions: server.suggestions };
          setStatus(server ? 'local' : 'offline');
          if (server) schedule(0);
          else retry.current = window.setTimeout(() => void syncNow(), RETRY_MS);
        }
      } else if (server) {
        ref.current = {
          key: draftKey(username, workoutId),
          username,
          workoutId,
          workout: server,
          baseRevision: server.revision,
          editSeq: local?.editSeq ?? 0,
          syncedSeq: local?.editSeq ?? 0,
          timer: local?.timer ?? null,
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
      setWorkout(ref.current.workout);
      setTimerState(ref.current.timer);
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
  }, [username, workoutId]);

  /** Apply a local edit: memory → IndexedDB → (debounced) server. */
  const edit = useCallback(
    (fn: (w: Workout) => void, opts: { immediate?: boolean } = {}) => {
      const d = ref.current;
      if (!d) return;
      const w = structuredClone(d.workout);
      fn(w);
      d.workout = w;
      d.editSeq += 1;
      setWorkout(w);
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
        // Explicit overwrite: local edits go on top of the server revision (creates a new revision).
        d.baseRevision = conflict.revision;
        d.workout = { ...d.workout, previous: conflict.previous, suggestions: conflict.suggestions };
        d.editSeq += 1;
      }
      frozen.current = false;
      setConflict(null);
      setWorkout(d.workout);
      await persist();
      if (keep === 'local') await syncNow();
      else setStatus('synced');
    },
    [conflict, persist, syncNow],
  );

  const setTimer = useCallback(
    (t: RestTimer | null) => {
      if (ref.current) ref.current.timer = t;
      setTimerState(t);
      void persist();
    },
    [persist],
  );

  /** Finishing needs the network and every local edit confirmed by the server. */
  const finish = useCallback(
    async (advance?: boolean) => {
      const d = ref.current;
      if (!d) throw new Error('草稿未加载');
      if (frozen.current) throw new Error('请先处理版本冲突');
      await syncNow();
      if (hasPending(d)) throw new Error('还有未同步的数据：请联网后重试，草稿仍保存在本机');
      const res = await api<{ workout: Workout; alreadyFinished: boolean; partial: boolean }>(`/workouts/${d.workoutId}/finish`, {
        method: 'POST',
        body: { requestId: finishId.current, baseRevision: d.baseRevision, advance },
        csrf,
      });
      await deleteDraft(username, d.workoutId).catch(() => undefined);
      frozen.current = true; // nothing more to sync; the caller navigates to the history page
      return res;
    },
    [csrf, syncNow, username],
  );

  const discard = useCallback(async () => {
    const d = ref.current;
    if (!d) return;
    await api(`/workouts/${d.workoutId}/discard`, { method: 'POST', csrf });
    await deleteDraft(username, d.workoutId).catch(() => undefined);
    frozen.current = true;
  }, [csrf, username]);

  return { workout, status, error, storageOk, conflict, timer, edit, setTimer, syncNow, resolveConflict, finish, discard };
}
