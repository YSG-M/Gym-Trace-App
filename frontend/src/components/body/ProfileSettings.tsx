import { useState } from 'react';
import { getProfile, saveProfile, validateHeight, type Profile } from '../../lib/body';
import { Alert } from '../Alert';
import { Button } from '../Button';
import { TextField } from '../TextField';
import { RequestStatus, useBodyData, useBodySave } from './Requests';
import styles from './Body.module.css';

export function ProfileSettings({ csrf }: { csrf: string }) {
  const profile = useBodyData(getProfile);
  return (
    <section className={styles.card} aria-labelledby="body-profile">
      <h2 id="body-profile">个人资料</h2>
      {profile.data ? <ProfileForm csrf={csrf} profile={profile.data} /> : <RequestStatus {...profile} />}
    </section>
  );
}

function ProfileForm({ csrf, profile }: { csrf: string; profile: Profile }) {
  const [height, setHeight] = useState(String(profile.heightCm ?? ''));
  const [show, setShow] = useState(profile.showBodyMetrics);
  const [status, setStatus] = useState<'clean' | 'editing' | 'saved'>('clean');
  const [invalid, setInvalid] = useState('');
  const { busy, error, run } = useBodySave();
  function submit() {
    const parsed = validateHeight(height);
    if (!parsed.ok) return setInvalid(parsed.error);
    setInvalid('');
    void run(async () => {
      const result = await saveProfile({ heightCm: parsed.value, showBodyMetrics: show }, csrf);
      setHeight(String(result.heightCm ?? ''));
      setShow(result.showBodyMetrics);
      setStatus('saved');
    });
  }

  return (
    <form className={styles.stack} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <TextField label="身高（cm）" placeholder="选填，100–250" inputMode="numeric" value={height}
        disabled={busy} error={invalid} onChange={(e) => { setHeight(e.target.value); setStatus('editing'); }} />
      <label className={styles.row}>
        显示身体数据
        <input className={styles.toggle} type="checkbox" role="switch" checked={show} disabled={busy}
          onChange={(e) => { setShow(e.target.checked); setStatus('editing'); }} />
      </label>
      <p className={styles.note}>关闭后，首页卡片和进步页的身体分类会隐藏，已记录的数据会保留。</p>
      {error && <Alert>{error}</Alert>}
      {status === 'editing' && <Button type="submit" loading={busy}>保存</Button>}
      {status === 'saved' && <p className={styles.saved} role="status">个人资料已保存</p>}
    </form>
  );
}
