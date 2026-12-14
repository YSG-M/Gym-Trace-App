import { Download, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { clearAccountData, hasPending, listDrafts, reconcileEpoch } from '../lib/draftStore';
import { formatDateTime } from '../lib/date';
import { clearAppCaches, isStandalone } from '../lib/pwa';
import pageStyles from './Page.module.css';
import styles from './DataPage.module.css';

// S04: export (JSON + CSV), whole-account restore, restore points, clearing this device, install help.

const LABELS: Record<string, string> = {
  equipment_profiles: '器械',
  exercises: '自定义动作',
  plans: '计划',
  plan_days: '计划日',
  plan_day_exercises: '计划动作',
  workout_sessions: '力量训练',
  workout_exercises: '训练动作',
  workout_sets: '训练组',
  cardio_sessions: '有氧记录',
  cardio_offers: '有氧建议',
};
type Preview = { schemaVersion: number; exportedAt: string | null; incoming: Record<string, number>; current: Record<string, number>; blockers: string[]; epoch: number };
type RestorePoint = { id: string; sizeBytes: number; createdAt: string; expiresAt: string };
const MAX_MB = 8;

export function DataPage() {
  const { state } = useAuth();
  const [params] = useSearchParams();
  const [pending, setPending] = useState<number | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [file, setFile] = useState<{ name: string; backup: unknown } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [points, setPoints] = useState<RestorePoint[] | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearMsg, setClearMsg] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const session = state.status === 'authenticated' ? state.session : null;
  const username = session?.username ?? '';

  useEffect(() => {
    if (!username) return;
    listDrafts(username)
      .then((d) => setPending(d.filter(hasPending).length))
      .catch(() => setPending(0));
    api<RestorePoint[]>('/backup/restore-points')
      .then(setPoints)
      .catch(() => setPoints([]));
  }, [username]);

  if (!session) return null;
  const range = new URLSearchParams();
  if (from) range.set('from', from);
  if (to) range.set('to', to);
  const qs = range.toString() ? '?' + range.toString() : '';
  const badRange = !!from && !!to && from > to;

  async function onFile(f: File | undefined) {
    setPreview(null);
    setImportError(null);
    setIssues([]);
    setFile(null);
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) {
      setImportError(`文件过大（上限 ${MAX_MB} MB）`);
      return;
    }
    setChecking(true);
    try {
      let backup: unknown;
      try {
        backup = JSON.parse(await f.text());
      } catch {
        throw new ApiError(400, 'invalid_json', '文件不是有效的 JSON 备份');
      }
      const p = await api<Preview>('/backup/import/preview', { method: 'POST', body: { backup }, csrf: session!.csrfToken });
      setFile({ name: f.name, backup });
      setPreview(p);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : '检查失败');
      const list = e instanceof ApiError ? (e.data as { issues?: string[] } | undefined)?.issues : undefined;
      setIssues(list ?? []);
    } finally {
      setChecking(false);
    }
  }

  async function onRestore() {
    if (!file) return;
    setRestoring(true);
    setImportError(null);
    try {
      const r = await api<{ epoch: number }>('/backup/import', { method: 'POST', body: { confirm: true, backup: file.backup }, csrf: session!.csrfToken });
      // Old local drafts belong to the replaced data: remove them, then reload everything from the server.
      await reconcileEpoch(username, r.epoch).catch(() => clearAccountData(username));
      window.location.replace('/settings/data?restored=1');
    } catch (e) {
      setImportError(e instanceof Error ? e.message : '恢复失败');
      setRestoring(false);
      setConfirming(false);
    }
  }

  async function onClearDevice() {
    await clearAccountData(username).catch(() => undefined);
    await clearAppCaches().catch(() => undefined);
    setClearOpen(false);
    setPending(0);
    setClearMsg('已清除本机草稿和缓存的应用文件。登录状态保留；如在共享设备上，请再退出登录。');
  }

  const blockers = [...(preview?.blockers ?? []), ...(pending ? [`本机有 ${pending} 个训练草稿的修改尚未同步：请先回到训练页联网同步（或在下方清除本机数据）`] : [])];

  return (
    <div className={pageStyles.page}>
      <header className={pageStyles.header}>
        <Link to="/settings" className={styles.back}>
          ← 设置
        </Link>
        <h1 className={pageStyles.title}>数据与备份</h1>
      </header>

      {params.get('restored') ? (
        <p className={styles.ok} role="status">
          恢复完成：数据已替换为备份内容。恢复前的数据保存在下方「恢复点」中，可随时下载。
        </p>
      ) : null}

      <section className={pageStyles.panel} aria-labelledby="export-h">
        <h2 id="export-h" className={pageStyles.section}>
          导出
        </h2>
        {pending ? (
          <Alert>本机有 {pending} 个草稿修改尚未同步。服务器上的备份不包含它们，建议先联网同步后再导出。</Alert>
        ) : null}
        <p className={pageStyles.text}>完整备份（JSON）：包含设置、器械、计划、全部训练、草稿、有氧建议、教学链接与媒体登记信息、博主与收藏视频；不含密码、登录信息。</p>
        <p className={pageStyles.text}><strong>JSON 不含视频/动画文件</strong>：本地授权素材只记录相对路径与 sha256 清单，文件需由部署者另行备份整个媒体目录；恢复后缺失的文件显示为「教学待补」。</p>
        <a className={styles.button} href="/api/v1/backup/export" download>
          <Download size={18} aria-hidden="true" />
          下载完整备份
        </a>
        <h3 className={styles.sub}>表格（CSV，可用 Excel 打开）</h3>
        <div className={styles.dates}>
          <label>
            开始日期
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            结束日期
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        <p className={styles.hint}>留空 = 全部日期。只导出已完成的记录。</p>
        {badRange ? <Alert>开始日期不能晚于结束日期</Alert> : null}
        <div className={styles.links} aria-disabled={badRange}>
          <a className={styles.button} href={badRange ? undefined : `/api/v1/export/strength.csv${qs}`} download>
            <Download size={18} aria-hidden="true" />
            力量逐组 CSV
          </a>
          <a className={styles.button} href={badRange ? undefined : `/api/v1/export/cardio.csv${qs}`} download>
            <Download size={18} aria-hidden="true" />
            有氧 CSV
          </a>
          <a className={styles.button} href={badRange ? undefined : `/api/v1/export/weights.csv${qs}`} download>
            <Download size={18} aria-hidden="true" />
            体重 CSV
          </a>
        </div>
      </section>

      <section className={pageStyles.panel} aria-labelledby="import-h">
        <h2 id="import-h" className={pageStyles.section}>
          从备份恢复
        </h2>
        <p className={pageStyles.text}>恢复会用备份<strong>替换本账号的全部训练数据</strong>（不合并）。账号和密码不变。恢复前服务器会自动保存一份当前数据（恢复点）。</p>
        <input
          ref={input}
          className={styles.file}
          type="file"
          accept="application/json,.json"
          aria-label="选择备份文件"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        <Button variant="secondary" onClick={() => input.current?.click()} loading={checking}>
          <Upload size={18} aria-hidden="true" />
          {checking ? '正在检查…' : '选择备份文件'}
        </Button>
        {importError ? <Alert>{importError}</Alert> : null}
        {issues.length ? (
          <ul className={styles.issues} aria-label="问题列表">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        ) : null}
        {preview && file ? (
          <div className={styles.preview}>
            <p className={pageStyles.text}>
              文件 {file.name} · 格式版本 v{preview.schemaVersion}
              {preview.exportedAt ? ` · 导出于 ${formatDateTime(new Date(preview.exportedAt))}` : ''}
            </p>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">内容</th>
                  <th scope="col">当前（将被删除）</th>
                  <th scope="col">备份（将写入）</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(LABELS).map((k) => (
                  <tr key={k}>
                    <th scope="row">{LABELS[k]}</th>
                    <td className="num">{preview.current[k] ?? 0}</td>
                    <td className="num">{preview.incoming[k] ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {blockers.length ? (
              <Alert>
                <p>需要先处理：</p>
                <ul>
                  {blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </Alert>
            ) : null}
            <div className={styles.links}>
              <a className={styles.button} href="/api/v1/backup/export" download>
                <Download size={18} aria-hidden="true" />
                先下载当前数据
              </a>
              <Button variant="danger" disabled={blockers.length > 0} onClick={() => setConfirming(true)}>
                替换全部数据…
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <section className={pageStyles.panel} aria-labelledby="points-h">
        <h2 id="points-h" className={pageStyles.section}>
          恢复点
        </h2>
        <p className={pageStyles.text}>每次恢复前自动保存，保留 7 天（最多 3 份）。下载后可再用「从备份恢复」导入。</p>
        {points === null ? (
          <p className={pageStyles.text}>加载中…</p>
        ) : points.length === 0 ? (
          <p className={pageStyles.text}>暂无恢复点。</p>
        ) : (
          <ul className={styles.points}>
            {points.map((p) => (
              <li key={p.id}>
                <span className="num">{formatDateTime(new Date(p.createdAt))}</span>
                <a href={`/api/v1/backup/restore-points/${p.id}`} download>
                  下载（{Math.max(1, Math.round(p.sizeBytes / 1024))} KB）
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={pageStyles.panel} aria-labelledby="device-h">
        <h2 id="device-h" className={pageStyles.section}>
          本机
        </h2>
        <p className={pageStyles.text}>
          {isStandalone() ? '已从主屏幕打开。' : '添加到主屏幕后可像 App 一样打开，断网时也能继续本机已有的训练草稿。'}
        </p>
        <ul className={styles.howto}>
          <li>iPhone（Safari）：点底部「分享」→「添加到主屏幕」。</li>
          <li>Android（Chrome）：点右上角菜单 →「安装应用」或「添加到主屏幕」。</li>
        </ul>
        <p className={pageStyles.text}>浏览器可能清除本机数据；本机草稿只是同步前的临时保存，不能代替服务器记录或备份。</p>
        {clearMsg ? (
          <p className={styles.ok} role="status">
            {clearMsg}
          </p>
        ) : null}
        <Button variant="secondary" onClick={() => setClearOpen(true)}>
          清除本机数据
        </Button>
      </section>

      {confirming ? (
        <Modal
          title="替换全部数据？"
          onClose={() => !restoring && setConfirming(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setConfirming(false)} disabled={restoring}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void onRestore()} disabled={!understood} loading={restoring}>
                {restoring ? '正在恢复…' : '确认替换'}
              </Button>
            </>
          }
        >
          <p>
            当前 {preview?.current.workout_sessions ?? 0} 次力量训练、{preview?.current.cardio_sessions ?? 0} 条有氧记录等全部数据将被删除，替换为备份中的{' '}
            {preview?.incoming.workout_sessions ?? 0} 次力量训练、{preview?.incoming.cardio_sessions ?? 0} 条有氧记录。
          </p>
          <p>其他设备上打开的页面需要刷新，它们未同步的旧草稿不会再提交。</p>
          <label className={styles.check}>
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            我已了解，当前数据会被替换
          </label>
        </Modal>
      ) : null}

      {clearOpen ? (
        <Modal
          title="清除本机数据？"
          onClose={() => setClearOpen(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setClearOpen(false)}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void onClearDevice()}>
                清除
              </Button>
            </>
          }
        >
          <p>将删除本设备上保存的训练草稿和缓存的应用文件，服务器上的记录不受影响。</p>
          {pending ? <p>其中 {pending} 个草稿有尚未同步的修改，清除后无法恢复。</p> : null}
        </Modal>
      ) : null}
    </div>
  );
}
