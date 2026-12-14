import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Equipment } from '../lib/training';
import styles from './Page.module.css';
import p from './PlanPage.module.css';
import q from './EquipmentPage.module.css';

const UNCONFIRMED = new Set(['adjustable_bench', 'low_pulley', 'triceps_attachment', 'crunch_attachment']);

function Row({ eq, onSaved }: { eq: Equipment; onSaved: (e: Equipment) => void }) {
  const { state } = useAuth();
  const csrf = state.status === 'authenticated' ? state.session.csrfToken : '';
  const [d, setD] = useState(eq);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const weighted = eq.kind === 'machine' || eq.kind === 'cable';
  const dirty = JSON.stringify(d) !== JSON.stringify(eq);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { available: d.available };
      if (weighted) Object.assign(body, { scale: d.scale, machineNo: d.machineNo, seatSetting: d.seatSetting, handle: d.handle });
      const r = await api<Equipment>(`/equipment/${eq.id}`, { method: 'PATCH', body, csrf });
      setD(r);
      onSaved(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }
  const text = (k: 'machineNo' | 'seatSetting' | 'handle', label: string) => (
    <label className={q.field}>
      <span>{label}</span>
      <input className={p.input} maxLength={40} value={d[k] ?? ''} onChange={(e) => setD({ ...d, [k]: e.target.value || null })} />
    </label>
  );

  return (
    <li className={q.row} aria-label={eq.name}>
      <div className={q.head}>
        <span className={q.name}>
          {eq.name}
          {UNCONFIRMED.has(eq.code) && !eq.available ? <span className={p.tag}>未确认</span> : null}
        </span>
        <label className={p.check}>
          <input type="checkbox" checked={d.available} onChange={(e) => setD({ ...d, available: e.target.checked })} />
          可用
        </label>
      </div>
      {weighted && d.available ? (
        <div className={q.grid}>
          <label className={q.field}>
            <span>重量刻度</span>
            <select className={p.input} value={d.scale} onChange={(e) => setD({ ...d, scale: e.target.value as Equipment['scale'] })}>
              <option value="level">档位（未确认 kg）</option>
              <option value="kg">kg（已确认标的是 kg）</option>
            </select>
          </label>
          {text('machineNo', '器械编号')}
          {text('seatSetting', '座椅档位')}
          {text('handle', '把手/附件')}
        </div>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      {dirty ? (
        <div className={q.save}>
          <Button onClick={() => void save()} loading={busy}>
            保存
          </Button>
          <Button variant="secondary" onClick={() => setD(eq)} disabled={busy}>
            撤销
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function EquipmentPage() {
  const [list, setList] = useState<Equipment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setList(await api<Equipment[]>('/equipment'));
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/plan" className={q.back}>
          <ArrowLeft size={18} aria-hidden="true" /> 计划
        </Link>
        <h1 className={styles.title}>器械设置</h1>
        <p className={styles.sub}>设置一次即可。改变刻度、器械编号或把手会开始一条新的可比历史，旧记录保持不变。</p>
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
      ) : list === null ? (
        <p className={styles.text} role="status">
          加载中…
        </p>
      ) : (
        <ul className={q.list}>
          {list.map((e) => (
            <Row key={e.id} eq={e} onSaved={(r) => setList((l) => l?.map((x) => (x.id === r.id ? r : x)) ?? null)} />
          ))}
        </ul>
      )}
    </div>
  );
}
