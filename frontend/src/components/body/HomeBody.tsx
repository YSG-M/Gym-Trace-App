import { Activity, Pencil, Plus, Scale } from 'lucide-react';
import { useState } from 'react';
import {
  activityLabel, clearActivityOverride, coverageLabel, fmtKg, getProfile, getSummary,
  setActivityOverride, uncountedNote, validateKcal, type BodySummary,
} from '../../lib/body';
import { Alert } from '../Alert';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { TextField } from '../TextField';
import { ignoreClose, RequestStatus, useBodyData, useBodySave } from './Requests';
import { WeightDialog } from './WeightDialog';
import s from './Body.module.css';

export function HomeBody({ csrf }: { csrf: string }) {
  const profile = useBodyData(getProfile);
  if (!profile.data) return <RequestStatus {...profile} />;
  return profile.data.showBodyMetrics ? <Cards csrf={csrf} /> : null;
}

function Cards({ csrf }: { csrf: string }) {
  const summary = useBodyData(getSummary);
  const [dialog, setDialog] = useState<'weight' | 'activity' | null>(null);
  const restore = useBodySave();
  if (!summary.data) return <RequestStatus {...summary} />;
  const { activity, weight, date } = summary.data;
  const record = (
    <Button variant="secondary" onClick={() => setDialog('weight')}>
      <Plus size={18} aria-hidden="true" />记录体重
    </Button>
  );
  return (
    <div className={s.cards}>
      <section className={s.card} data-testid="body-activity-card" aria-labelledby="activity-title">
        <div className={s.row}>
          <h2 id="activity-title"><Activity aria-hidden="true" />今日活动热量</h2>
          <Button variant="secondary" disabled={restore.busy} onClick={() => setDialog('activity')}>
            <Pencil size={15} aria-hidden="true" />修改
          </Button>
        </div>
        <p className={activity.kcal === null ? s.note : s.energy}>{activityLabel(activity)}</p>
        {activity.source === 'needs_weight' && record}
        <Breakdown activity={activity} />
        {activity.source === 'manual' && (
          <Button variant="secondary" loading={restore.busy}
            onClick={() => void restore.run(async () => summary.setData(await clearActivityOverride(date, csrf)))}>
            恢复估算
          </Button>
        )}
        {restore.error && <Alert>{restore.error}</Alert>}
      </section>
      <section className={s.card} data-testid="body-weight-card" aria-labelledby="weight-title">
        <div className={s.row}>
          <h2 id="weight-title"><Scale className={s.scale} aria-hidden="true" />体重</h2>
          {record}
        </div>
        <WeightValues weight={weight} />
      </section>
      {dialog === 'weight' && <WeightDialog csrf={csrf} onClose={() => setDialog(null)} onSaved={summary.reload} />}
      {dialog === 'activity' && <ActivityDialog csrf={csrf} data={summary.data} onClose={() => setDialog(null)} onSaved={summary.setData} />}
    </div>
  );
}

function Breakdown({ activity: a }: { activity: BodySummary['activity'] }) {
  return (
    <>
      {(a.strengthKcal !== null || a.cardioKcal !== null) && (
        <div className={s.tags}>
          <span>力量 {a.strengthKcal ?? '—'} kcal</span>
          <span>有氧 {a.cardioKcal ?? '—'} kcal</span>
        </div>
      )}
      {a.source === 'manual' && a.estimateKcal !== null && <p className={s.note}>以上分项为估算值，合计约 {a.estimateKcal} kcal。</p>}
      {a.uncounted > 0 && <p className={s.note}>{uncountedNote(a.uncounted)}</p>}
    </>
  );
}

function WeightValues({ weight: w }: { weight: BodySummary['weight'] }) {
  if (w.latestKg === null) return <p className={s.note}>还没有体重记录。</p>;
  return (
    <div className={s.values}>
      <div>
        <p><strong>{fmtKg(w.latestKg)}</strong> kg</p>
        <p className={s.note}>{w.latestDate}</p>
      </div>
      {w.avg7Kg !== null && (
        <div>
          <p><strong>{fmtKg(w.avg7Kg)}</strong> kg</p>
          <p className={s.note}>7 日均值 · {coverageLabel(w.avg7Days)}</p>
        </div>
      )}
    </div>
  );
}

type ActivityProps = { csrf: string; data: BodySummary; onClose: () => void; onSaved: (data: BodySummary) => void };

function ActivityDialog({ csrf, data, onClose, onSaved }: ActivityProps) {
  const [value, setValue] = useState(String(data.activity.kcal ?? ''));
  const [invalid, setInvalid] = useState('');
  const { busy, error, run } = useBodySave();
  function submit() {
    const result = validateKcal(value);
    if (!result.ok) return setInvalid(result.error);
    setInvalid('');
    void run(async () => {
      onSaved(await setActivityOverride(data.date, result.value, csrf));
      onClose();
    });
  }
  return (
    <Modal title="修改活动热量" onClose={busy ? ignoreClose : onClose}
      actions={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
        <Button form="activity-form" type="submit" loading={busy}>保存</Button>
      </>}>
      <form id="activity-form" className={s.stack} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className={s.note}>{data.date} · 手动修改当日总量，之后可恢复估算。</p>
        <TextField label="活动热量（kcal）" inputMode="numeric" value={value} disabled={busy}
          placeholder="0–10000" error={invalid} onChange={(e) => setValue(e.target.value)} />
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  );
}
