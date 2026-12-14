import { useState } from 'react';
import { saveWeight, validateWeightForm, type FieldErrors, type Weight, type WeightForm } from '../../lib/body';
import { todayLocal } from '../../lib/date';
import { uuid } from '../../lib/training';
import { Alert } from '../Alert';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { TextField } from '../TextField';
import { ignoreClose, useBodySave } from './Requests';
import styles from './Body.module.css';

type Props = { entry?: Weight; csrf: string; onClose: () => void; onSaved: () => void };

export function WeightDialog({ entry, csrf, onClose, onSaved }: Props) {
  const [createId] = useState(uuid);
  const [form, setForm] = useState<WeightForm>(() => ({
    localDate: entry?.localDate ?? todayLocal(),
    weightKg: entry ? String(entry.weightKg) : '',
    note: entry?.note ?? '',
  }));
  const [errors, setErrors] = useState<FieldErrors<keyof WeightForm>>({});
  const { busy, error, run } = useBodySave();
  function submit() {
    const result = validateWeightForm(form, todayLocal());
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    void run(async () => {
      await saveWeight(result.value, csrf, entry?.id, createId);
      onClose();
      onSaved();
    });
  }

  return (
    <Modal title={entry ? '编辑体重' : '记录体重'} onClose={busy ? ignoreClose : onClose}
      actions={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" form="weight-form" loading={busy}>保存</Button>
      </>}>
      <form id="weight-form" className={styles.stack} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <TextField label="日期" type="date" max={todayLocal()} value={form.localDate} error={errors.localDate}
          disabled={busy} onChange={(e) => setForm({ ...form, localDate: e.target.value })} />
        <TextField label="体重（kg）" inputMode="decimal" placeholder="20–300，最多一位小数" value={form.weightKg}
          disabled={busy} error={errors.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} />
        <TextField label="备注" placeholder="选填，最多 200 字" value={form.note} error={errors.note}
          disabled={busy} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        {error && <Alert>{error}</Alert>}
      </form>
    </Modal>
  );
}
