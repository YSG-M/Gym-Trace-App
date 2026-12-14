import { Dumbbell } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { FullPageStatus } from '../components/RequireAuth';
import { TextField } from '../components/TextField';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import styles from './LoginPage.module.css';

export function LoginPage() {
  const { state, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (state.status === 'authenticated') return <Navigate to={from} replace />;
  if (state.status === 'loading') return <FullPageStatus />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入账号和密码');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setPassword('');
      if (err instanceof ApiError) setError(err.message);
      else setError('登录失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <form className={styles.card} onSubmit={onSubmit} noValidate>
        <h1 className={styles.title}><Dumbbell aria-hidden="true" />RepLog</h1>
        <TextField
          label="账号"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <TextField
          label="密码"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" block loading={busy}>
          {busy ? '登录中…' : '登录'}
        </Button>
      </form>
    </div>
  );
}
