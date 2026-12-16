import { Plus, Scale } from 'lucide-react';
import { useState } from 'react';
import { coverageLabel, fmtKg, getProfile, getSummary, type BodySummary } from '../../lib/body';
import { Button } from '../Button';
import { RequestStatus, useBodyData } from './Requests';
import { WeightDialog } from './WeightDialog';
import s from './Body.module.css';

export function HomeBody({ csrf }: { csrf: string }) {
  const profile = useBodyData(getProfile);
  if (!profile.data) return <RequestStatus {...profile} />;
  return profile.data.showBodyMetrics ? <WeightCard csrf={csrf} /> : null;
}

function WeightCard({ csrf }: { csrf: string }) {
  const summary = useBodyData(getSummary);
  const [open, setOpen] = useState(false);
  if (!summary.data) return <RequestStatus {...summary} />;
  return (
    <>
      <section className={s.card} data-testid="body-weight-card" aria-labelledby="weight-title">
        <div className={s.row}>
          <h2 id="weight-title"><Scale aria-hidden="true" />体重</h2>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            <Plus size={18} aria-hidden="true" />记录体重
          </Button>
        </div>
        <WeightValues weight={summary.data.weight} />
      </section>
      {open && <WeightDialog csrf={csrf} onClose={() => setOpen(false)} onSaved={summary.reload} />}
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
