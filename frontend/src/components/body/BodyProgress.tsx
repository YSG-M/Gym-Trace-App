import { useCallback, useState, type ReactNode } from 'react';
import { useAuth } from '../../lib/auth';
import { deleteWeight, fmtKg, getProfile, getTrends, listWeights, type TrendDays, type Weight } from '../../lib/body';
import { Alert } from '../Alert';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { ChartBoundary } from '../charts/ChartBoundary';
import { BodyCharts } from './BodyCharts';
import { ignoreClose, RequestStatus, useBodyData, useBodySave } from './Requests';
import { WeightDialog } from './WeightDialog';
import s from './Body.module.css';

type ProgressProps = {
  selected: boolean;
  navigation: (visible: boolean, active: boolean) => ReactNode;
  children: ReactNode;
};

export function BodyProgress({ selected, navigation, children }: ProgressProps) {
  const profile = useBodyData(getProfile);
  const { state } = useAuth();
  const visible = profile.data?.showBodyMetrics === true;
  const active = selected && visible;
  return (
    <>
      {navigation(visible, active)}
      {!profile.data && <RequestStatus {...profile} />}
      {active && state.status === 'authenticated' ? <Trends csrf={state.session.csrfToken} /> : children}
    </>
  );
}

function Trends({ csrf }: { csrf: string }) {
  const [days, setDays] = useState<TrendDays>(7);
  const [average, setAverage] = useState(true);
  const trends = useBodyData(useCallback(() => getTrends(days), [days]));
  const entries = useBodyData(listWeights);
  const [edit, setEdit] = useState<Weight | null>(null);
  const [remove, setRemove] = useState<Weight | null>(null);
  const refresh = () => {
    entries.reload();
    trends.reload();
  };

  return (
    <div data-testid="body-trends" className={s.stack}>
      <div role="group" aria-label="时间范围" className={s.ranges}>
        {([7, 30, 90] as const).map((n) => (
          <button type="button" key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n} 天</button>
        ))}
      </div>
      {trends.data ? (
        <ChartBoundary>
          <BodyCharts data={trends.data} average={average} onAverage={setAverage} />
        </ChartBoundary>
      ) : <RequestStatus {...trends} />}
      <section className={s.card} aria-labelledby="weight-entries">
        <h2 id="weight-entries">体重记录</h2>
        {!entries.data ? <RequestStatus {...entries} /> : entries.data.length === 0 ? (
          <p className={s.note}>还没有体重记录，可在首页记录体重。</p>
        ) : (
          <ul className={s.entries}>
            {entries.data.map((entry) => (
              <li key={entry.id}>
                <div className={s.row}>
                  <div>
                    <strong>{fmtKg(entry.weightKg)} kg</strong>
                    <p className={s.note}>{entry.localDate}</p>
                  </div>
                  <div className={s.tags}>
                    <Button variant="secondary" onClick={() => setEdit(entry)}>编辑</Button>
                    <Button variant="danger" onClick={() => setRemove(entry)}>删除</Button>
                  </div>
                </div>
                {entry.note && <p className={s.note}>{entry.note}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {edit && <WeightDialog csrf={csrf} entry={edit} onClose={() => setEdit(null)} onSaved={refresh} />}
      {remove && <DeleteDialog csrf={csrf} entry={remove} onClose={() => setRemove(null)} onDeleted={refresh} />}
    </div>
  );
}

type DeleteProps = { csrf: string; entry: Weight; onClose: () => void; onDeleted: () => void };

function DeleteDialog({ csrf, entry, onClose, onDeleted }: DeleteProps) {
  const { busy, error, run } = useBodySave();
  function confirm() {
    void run(async () => {
      await deleteWeight(entry.id, csrf);
      onClose();
      onDeleted();
    });
  }
  return (
    <Modal title="删除体重记录？" onClose={busy ? ignoreClose : onClose}
      actions={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
        <Button variant="danger" loading={busy} onClick={confirm}>确认删除</Button>
      </>}>
      <p>{entry.localDate} · {fmtKg(entry.weightKg)} kg</p>
      {entry.note && <p>{entry.note}</p>}
      {error && <Alert>{error}</Alert>}
    </Modal>
  );
}
