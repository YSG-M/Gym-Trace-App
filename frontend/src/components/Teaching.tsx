import { ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { GENERAL_LIBRARY_URL, hostOf, PROVIDER_LABEL, safeEmbed, safeFile, safeHref, statusLabel, type ExerciseMedia, type Media } from '../lib/media';
import { uuid } from '../lib/training';
import { Alert } from './Alert';
import { Button } from './Button';
import styles from './Teaching.module.css';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** External link that always opens the original site in a new tab, without referrer or opener. */
export function SourceLink({ url, children }: { url: string | null; children: React.ReactNode }) {
  const href = safeHref(url);
  if (!href) return null;
  return (
    <a className={styles.source} href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
      {children}
      <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** One playable item in the 16:9 stage. Nothing loads until the user asks (no autoplay, no preloading). */
function Stage({ m }: { m: Media }) {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  const file = safeFile(m.fileUrl);
  const embed = safeEmbed(m.embedUrl);
  const label = m.title ?? PROVIDER_LABEL[m.provider];

  if (m.provider === 'local' && (m.fileStatus !== 'ok' || !file || failed)) {
    return (
      <div className={styles.empty} role="status">
        <p className={styles.emptyTitle}>{failed ? '视频加载失败' : '教学素材缺失（待补）'}</p>
        <p>{m.fileStatus === 'unavailable' ? '素材存储尚未配置，暂不能播放。' : '登记的素材文件找不到，请由部署者补回媒体目录。'}可先参考下方文字要点。</p>
        <SourceLink url={m.sourceUrl}>在原站打开</SourceLink>
      </div>
    );
  }
  if (m.provider === 'local' && m.mediaType === 'video') {
    return (
      <div className={styles.frame}>
        <video className={styles.media} src={file!} controls preload="none" playsInline aria-label={label} onError={() => setFailed(true)}>
          你的浏览器不能播放此视频。
        </video>
      </div>
    );
  }
  if (m.provider === 'local' && m.mediaType === 'gif') {
    return (
      <div className={styles.frame}>
        {on ? (
          <>
            <img className={styles.media} src={file!} alt={`${label}（动画）`} onError={() => setFailed(true)} />
            <button type="button" className={styles.overlayBtn} onClick={() => setOn(false)}>
              隐藏动画
            </button>
          </>
        ) : (
          <div className={styles.poster}>
            <p>{prefersReducedMotion() ? '已开启“减少动态效果”：动画不会自动显示。' : '动画默认不播放。'}</p>
            <Button variant="secondary" onClick={() => setOn(true)}>
              显示动画
            </Button>
          </div>
        )}
      </div>
    );
  }
  if (embed) {
    return (
      <div className={styles.frame}>
        {on ? (
          <iframe
            className={styles.media}
            src={embed}
            title={`${label}（${PROVIDER_LABEL[m.provider]} 播放器）`}
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
            allow="encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            loading="lazy"
          />
        ) : (
          <div className={styles.poster}>
            <p>点击后才会加载 {PROVIDER_LABEL[m.provider]} 播放器（第三方内容）。</p>
            <Button variant="secondary" onClick={() => setOn(true)}>
              播放 {PROVIDER_LABEL[m.provider]} 视频
            </Button>
          </div>
        )}
      </div>
    );
  }
  return null;
}

const playable = (m: Media) => (m.provider === 'local' ? true : !!safeEmbed(m.embedUrl));

/**
 * Teaching area of an exercise: a 16:9 stage for the first playable item, then every source with its real state.
 * No media → plain "教学待补" with the text cues (shown by the caller) and, when editable, an add-link form.
 */
export function Teaching({ exerciseId, csrf, editable }: { exerciseId: string; csrf: string; editable: boolean }) {
  const [data, setData] = useState<ExerciseMedia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api<ExerciseMedia>(`/exercises/${exerciseId}/media`));
    } catch (e) {
      setError(errText(e, '教学加载失败'));
    }
  }, [exerciseId]);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async (ev: { preventDefault(): void }) => {
    ev.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    setActionError(null);
    try {
      setData(await api<ExerciseMedia>(`/exercises/${exerciseId}/media`, { method: 'POST', body: { id: uuid(), url: url.trim(), title: title.trim() || null }, csrf }));
      setUrl('');
      setTitle('');
    } catch (e) {
      setActionError(errText(e, '添加失败'));
    } finally {
      setBusy(false);
    }
  };
  const patch = async (m: Media, body: Record<string, unknown>) => {
    setActionError(null);
    try {
      await api<Media>(`/media/${m.id}`, { method: 'PATCH', body, csrf });
      await load();
    } catch (e) {
      setActionError(errText(e, '操作失败'));
    }
  };

  if (error) {
    // Media failures never block anything else on the page.
    return (
      <section className={styles.wrap} aria-label="教学">
        <Alert
          action={
            <Button variant="secondary" onClick={() => void load()}>
              重试
            </Button>
          }
        >
          {error}
        </Alert>
      </section>
    );
  }
  if (!data) return <section className={styles.wrap} aria-label="教学" aria-busy="true"><p className={styles.muted}>教学加载中…</p></section>;

  const items = data.items;
  const stage = items.find(playable);
  return (
    <section className={styles.wrap} aria-labelledby={`teach-${exerciseId}`}>
      <h2 id={`teach-${exerciseId}`} className={styles.heading}>
        教学
        {data.teachingStatus === 'pending' ? <span className={styles.badge}>教学待补</span> : null}
      </h2>
      {stage ? <Stage key={stage.id} m={stage} /> : null}
      {items.length === 0 ? (
        <div className={styles.empty} role="status">
          <p className={styles.emptyTitle}>教学待补</p>
          <p>还没有这个动作的教学视频或动画。可先参考文字要点{editable ? '，或在下方添加你找到的教学链接' : '，或到动作库的动作详情里添加教学链接'}。</p>
          <SourceLink url={GENERAL_LIBRARY_URL}>通用动作库检索（Muscle &amp; Strength，非本动作专属）</SourceLink>
        </div>
      ) : (
        <ul className={styles.list} aria-label="教学来源">
          {items.map((m) => (
            <li key={m.id}>
              <div className={styles.itemMain}>
                <span className={styles.itemTitle}>{m.title ?? (m.provider === 'local' ? '本地教学素材' : hostOf(m.sourceUrl))}</span>
                <span className={styles.itemMeta}>
                  {PROVIDER_LABEL[m.provider]} · {statusLabel(m)}
                  {m.provider === 'local' && m.fileStatus !== 'ok' ? ' · 文件缺失' : ''}
                </span>
                {m.author || m.license ? (
                  <span className={styles.itemMeta}>{[m.author ? `作者：${m.author}` : null, m.license ? `授权：${m.license}` : null].filter(Boolean).join(' · ')}</span>
                ) : null}
                {m.note ? <span className={styles.itemMeta}>{m.note}</span> : null}
              </div>
              <div className={styles.itemActions}>
                <SourceLink url={m.sourceUrl}>{m.provider === 'link' ? '在原站打开' : '原站'}</SourceLink>
                {editable && m.provider !== 'local' ? (
                  <>
                    {m.verificationStatus === 'provided_unverified' ? (
                      <button type="button" className={styles.textBtn} onClick={() => void patch(m, { status: 'page_checked' })}>
                        标记页面已检查
                      </button>
                    ) : (
                      <button type="button" className={styles.textBtn} onClick={() => void patch(m, { status: 'provided_unverified' })}>
                        改回未核实
                      </button>
                    )}
                    <button type="button" className={styles.textBtn} onClick={() => void patch(m, { archived: true })} aria-label={`隐藏 ${m.title ?? hostOf(m.sourceUrl)}`}>
                      隐藏
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {actionError ? <Alert>{actionError}</Alert> : null}
      {editable ? (
        <form className={styles.form} onSubmit={(e) => void add(e)} aria-label="添加教学链接">
          <label className={styles.label}>
            教学链接（http/https）
            <input className={styles.input} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" maxLength={2048} required />
          </label>
          <label className={styles.label}>
            标题（可选）
            <input className={styles.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
          </label>
          <p className={styles.hint}>只保存链接，不下载或缓存视频。抖音等外站在原站打开；YouTube / B站链接可在本页点击后播放。新链接标记为「用户提供 · 未核实」。</p>
          <Button type="submit" variant="secondary" loading={busy}>
            添加教学链接
          </Button>
        </form>
      ) : null}
    </section>
  );
}
