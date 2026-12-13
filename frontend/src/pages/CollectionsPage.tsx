import { ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { safeHref, type Creator, type SavedVideo } from '../lib/media';
import { uuid, type Exercise } from '../lib/training';
import styles from './Page.module.css';
import x from './CollectionsPage.module.css';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function OutLink({ url, children }: { url: string | null; children: React.ReactNode }) {
  const href = safeHref(url);
  if (!href) return null;
  return (
    <a className={x.out} href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
      {children}
      <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}

type VideoDraft = { url: string; creatorId: string; title: string; tags: string; note: string; exerciseIds: string[] };
const emptyDraft = (creatorId = ''): VideoDraft => ({ url: '', creatorId, title: '', tags: '', note: '', exerciseIds: [] });
const draftOf = (v: SavedVideo): VideoDraft => ({ url: v.url, creatorId: v.creatorId ?? '', title: v.title ?? '', tags: v.tags.join('，'), note: v.note ?? '', exerciseIds: v.exercises.map((e) => e.exerciseId) });
const bodyOf = (d: VideoDraft) => ({
  url: d.url.trim(),
  creatorId: d.creatorId || null,
  title: d.title.trim() || null,
  tags: d.tags
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 10),
  note: d.note.trim() || null,
  exerciseIds: d.exerciseIds,
});

function VideoFields({ d, set, creators, exercises }: { d: VideoDraft; set: (d: VideoDraft) => void; creators: Creator[]; exercises: Exercise[] }) {
  const [pick, setPick] = useState('');
  const byId = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  return (
    <div className={x.fields}>
      <label className={x.label}>
        视频链接（http/https）
        <input className={x.input} type="url" inputMode="url" required maxLength={2048} placeholder="https://v.douyin.com/…" value={d.url} onChange={(e) => set({ ...d, url: e.target.value })} />
      </label>
      <label className={x.label}>
        博主
        <select className={x.input} value={d.creatorId} onChange={(e) => set({ ...d, creatorId: e.target.value })}>
          <option value="">不指定</option>
          {creators.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className={x.label}>
        标题（可选，自己写）
        <input className={x.input} maxLength={80} value={d.title} onChange={(e) => set({ ...d, title: e.target.value })} />
      </label>
      <label className={x.label}>
        标签（逗号分隔，最多 10 个）
        <input className={x.input} maxLength={200} value={d.tags} onChange={(e) => set({ ...d, tags: e.target.value })} />
      </label>
      <label className={x.label}>
        笔记
        <textarea className={x.textarea} rows={2} maxLength={500} value={d.note} onChange={(e) => set({ ...d, note: e.target.value })} />
      </label>
      <div className={x.label}>
        <span id="vf-ex">关联动作</span>
        {d.exerciseIds.length ? (
          <ul className={x.chips} aria-labelledby="vf-ex">
            {d.exerciseIds.map((id) => (
              <li key={id}>
                {byId.get(id)?.name ?? '未知动作'}
                <button type="button" className={x.chipX} aria-label={`取消关联 ${byId.get(id)?.name ?? ''}`} onClick={() => set({ ...d, exerciseIds: d.exerciseIds.filter((i) => i !== id) })}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className={x.pickRow}>
          <select className={x.input} aria-label="选择要关联的动作" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">选择动作…</option>
            {exercises
              .filter((e) => !d.exerciseIds.includes(e.id))
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.available ? '' : '（器械未确认）'}
                </option>
              ))}
          </select>
          <Button
            type="button"
            variant="secondary"
            disabled={!pick || d.exerciseIds.length >= 15}
            onClick={() => {
              set({ ...d, exerciseIds: [...d.exerciseIds, pick] });
              setPick('');
            }}
          >
            关联
          </Button>
        </div>
      </div>
    </div>
  );
}

export function CollectionsPage() {
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : '';
  const navigate = useNavigate();
  const [creators, setCreators] = useState<Creator[] | null>(null);
  const [videos, setVideos] = useState<SavedVideo[] | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<VideoDraft>(emptyDraft());
  const [busy, setBusy] = useState(false);
  const [editCreator, setEditCreator] = useState<Creator | null>(null);
  const [creatorDraft, setCreatorDraft] = useState({ name: '', profileUrl: '', note: '' });
  const [editVideo, setEditVideo] = useState<SavedVideo | null>(null);
  const [editDraft, setEditDraft] = useState<VideoDraft>(emptyDraft());
  const [planFor, setPlanFor] = useState<SavedVideo | null>(null);
  const [planPick, setPlanPick] = useState<string[]>([]);
  const [planName, setPlanName] = useState('');
  const [deleting, setDeleting] = useState<SavedVideo | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [c, v, e] = await Promise.all([api<Creator[]>('/creators'), api<SavedVideo[]>('/saved-videos'), api<Exercise[]>('/exercises')]);
      setCreators(c);
      setVideos(v);
      setExercises(e);
    } catch (err) {
      setError(errText(err, '加载失败'));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<void>, onError: (m: string) => void = setActionError) => {
    setBusy(true);
    setActionError(null);
    setModalError(null);
    try {
      await fn();
    } catch (err) {
      onError(errText(err, '操作失败'));
    } finally {
      setBusy(false);
    }
  };

  if (!creators || !videos) {
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1 className={styles.title}>博主收藏</h1>
        </header>
        {error ? (
          <Alert
            action={
              <Button variant="secondary" onClick={() => void load()}>
                重试
              </Button>
            }
          >
            {error}
          </Alert>
        ) : (
          <p className={styles.text}>加载中…</p>
        )}
      </div>
    );
  }

  const creatorName = (id: string | null) => creators.find((c) => c.id === id)?.name ?? null;
  const shown = filter ? videos.filter((v) => v.creatorId === filter) : videos;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/exercises" className={x.back}>
          ‹ 动作库
        </Link>
        <h1 className={styles.title}>博主收藏</h1>
        <p className={styles.sub}>手动收藏视频链接，默认在原站（抖音）打开。博主资料未核实，不自动生成博主计划。</p>
      </header>
      {actionError ? <Alert>{actionError}</Alert> : null}

      <section aria-label="博主">
        <ul className={x.creators}>
          {creators.map((c) => (
            <li key={c.id} className={x.creator} aria-label={c.name}>
              <h2 className={x.creatorName}>{c.name}</h2>
              <OutLink url={c.profileUrl}>抖音主页</OutLink>
              {c.note ? <p className={x.small}>{c.note}</p> : null}
              <p className={`${x.small} num`}>{c.videoCount} 条收藏</p>
              <div className={x.row}>
                <button type="button" className={x.textBtn} aria-pressed={filter === c.id} onClick={() => setFilter(filter === c.id ? '' : c.id)}>
                  {filter === c.id ? '显示全部' : '只看此博主'}
                </button>
                <button
                  type="button"
                  className={x.textBtn}
                  aria-label={`编辑 ${c.name}`}
                  onClick={() => {
                    setEditCreator(c);
                    setCreatorDraft({ name: c.name, profileUrl: c.profileUrl ?? '', note: c.note ?? '' });
                  }}
                >
                  编辑
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.panel} aria-label="添加视频链接">
        {adding ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api<SavedVideo>('/saved-videos', { method: 'POST', body: { id: uuid(), ...bodyOf(draft) }, csrf });
                setDraft(emptyDraft());
                setAdding(false);
                await load();
              });
            }}
          >
            <h2 className={styles.section}>添加视频链接</h2>
            <VideoFields d={draft} set={setDraft} creators={creators} exercises={exercises} />
            <div className={x.row}>
              <Button type="submit" loading={busy}>
                保存
              </Button>
              <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
                取消
              </Button>
            </div>
          </form>
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              setDraft(emptyDraft(filter));
              setAdding(true);
            }}
          >
            添加视频链接
          </Button>
        )}
      </section>

      <section aria-labelledby="videos-h">
        <h2 id="videos-h" className={styles.section}>
          收藏的视频{filter ? ` · ${creatorName(filter)}` : ''}
        </h2>
        {shown.length === 0 ? <p className={styles.text}>还没有收藏的视频。点「添加视频链接」粘贴抖音分享链接。</p> : null}
        <ul className={x.videos} aria-label="收藏的视频">
          {shown.map((v) => (
            <li key={v.id} aria-label={v.title ?? v.url}>
              <div className={x.videoHead}>
                <span className={x.videoTitle}>{v.title ?? `${v.site} 视频`}</span>
                <span className={x.small}>{[v.site, creatorName(v.creatorId)].filter(Boolean).join(' · ')}</span>
              </div>
              {v.tags.length ? (
                <ul className={x.tags} aria-label="标签">
                  {v.tags.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              ) : null}
              {v.note ? <p className={x.note}>{v.note}</p> : null}
              {v.exercises.length ? (
                <p className={x.small}>
                  关联动作：
                  {v.exercises.map((e, i) => (
                    <span key={e.exerciseId}>
                      {i ? '、' : ''}
                      <Link to={`/exercises/${e.exerciseId}`}>{e.name}</Link>
                      {e.available ? '' : '（器械未确认）'}
                    </span>
                  ))}
                </p>
              ) : null}
              <div className={x.row}>
                <OutLink url={v.url}>在原站打开</OutLink>
                <button
                  type="button"
                  className={x.textBtn}
                  onClick={() => {
                    setEditVideo(v);
                    setEditDraft(draftOf(v));
                    setModalError(null);
                  }}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className={x.textBtn}
                  disabled={!v.exercises.length}
                  title={v.exercises.length ? undefined : '先关联动作'}
                  onClick={() => {
                    setPlanFor(v);
                    setPlanPick(v.exercises.filter((e) => e.available).map((e) => e.exerciseId));
                    setPlanName((v.title ?? '视频计划').slice(0, 40));
                    setModalError(null);
                  }}
                >
                  复制为计划
                </button>
                <button type="button" className={x.textBtn} onClick={() => setDeleting(v)}>
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {editCreator ? (
        <Modal
          title={`编辑 ${editCreator.name}`}
          onClose={() => setEditCreator(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setEditCreator(null)}>
                取消
              </Button>
              <Button
                loading={busy}
                disabled={!creatorDraft.name.trim()}
                onClick={() =>
                  void run(async () => {
                    await api<Creator>(`/creators/${editCreator.id}`, {
                      method: 'PATCH',
                      body: { name: creatorDraft.name.trim(), profileUrl: creatorDraft.profileUrl.trim() || null, note: creatorDraft.note.trim() || null },
                      csrf,
                    });
                    setEditCreator(null);
                    await load();
                  }, setModalError)
                }
              >
                保存
              </Button>
            </>
          }
        >
          <label className={x.label}>
            名称
            <input className={x.input} maxLength={40} value={creatorDraft.name} onChange={(e) => setCreatorDraft({ ...creatorDraft, name: e.target.value })} />
          </label>
          <label className={x.label}>
            主页链接
            <input className={x.input} type="url" maxLength={2048} value={creatorDraft.profileUrl} onChange={(e) => setCreatorDraft({ ...creatorDraft, profileUrl: e.target.value })} />
          </label>
          <label className={x.label}>
            备注
            <textarea className={x.textarea} rows={2} maxLength={300} value={creatorDraft.note} onChange={(e) => setCreatorDraft({ ...creatorDraft, note: e.target.value })} />
          </label>
          {modalError ? <Alert>{modalError}</Alert> : null}
        </Modal>
      ) : null}

      {editVideo ? (
        <Modal
          title="编辑收藏"
          onClose={() => setEditVideo(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setEditVideo(null)}>
                取消
              </Button>
              <Button
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await api<SavedVideo>(`/saved-videos/${editVideo.id}`, { method: 'PATCH', body: bodyOf(editDraft), csrf });
                    setEditVideo(null);
                    await load();
                  }, setModalError)
                }
              >
                保存
              </Button>
            </>
          }
        >
          <VideoFields d={editDraft} set={setEditDraft} creators={creators} exercises={exercises} />
          {modalError ? <Alert>{modalError}</Alert> : null}
        </Modal>
      ) : null}

      {planFor ? (
        <Modal
          title="复制为可编辑计划"
          onClose={() => setPlanFor(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setPlanFor(null)}>
                取消
              </Button>
              <Button
                loading={busy}
                disabled={!planPick.length || !planName.trim()}
                onClick={() =>
                  void run(async () => {
                    const r = await api<{ planId: string }>(`/saved-videos/${planFor.id}/plan`, { method: 'POST', body: { planId: uuid(), name: planName.trim(), exerciseIds: planPick }, csrf });
                    setPlanFor(null);
                    navigate(`/plan/${r.planId}`);
                  }, setModalError)
                }
              >
                创建计划
              </Button>
            </>
          }
        >
          <p>确认要放进新计划的动作与器械。新计划不会自动启用，组次按动作库建议，可在计划页修改后再设为当前计划。</p>
          <label className={x.label}>
            计划名称
            <input className={x.input} maxLength={40} value={planName} onChange={(e) => setPlanName(e.target.value)} />
          </label>
          <fieldset className={x.fieldset}>
            <legend>动作</legend>
            {planFor.exercises.map((e) => (
              <label key={e.exerciseId} className={x.check}>
                <input
                  type="checkbox"
                  disabled={!e.available}
                  checked={planPick.includes(e.exerciseId)}
                  onChange={(ev) => setPlanPick(ev.target.checked ? [...planPick, e.exerciseId] : planPick.filter((i) => i !== e.exerciseId))}
                />
                {e.name}
                {e.available ? '' : e.archived ? '（已归档，不能加入）' : '（器械未确认，不能加入）'}
              </label>
            ))}
          </fieldset>
          {modalError ? <Alert>{modalError}</Alert> : null}
        </Modal>
      ) : null}

      {deleting ? (
        <Modal
          title="删除这条收藏？"
          onClose={() => setDeleting(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>
                取消
              </Button>
              <Button
                variant="danger"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await api(`/saved-videos/${deleting.id}`, { method: 'DELETE', csrf });
                    setDeleting(null);
                    await load();
                  })
                }
              >
                删除
              </Button>
            </>
          }
        >
          <p>只删除收藏的链接、标签、笔记与关联动作；已复制出的计划不受影响。</p>
        </Modal>
      ) : null}
    </div>
  );
}
