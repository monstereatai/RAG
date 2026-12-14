import { useState } from 'react'
import type { FormEvent } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { IconChecklistOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { NS } from './locales.ts'
import styles from './TaskCenterLogin.module.css'

interface TaskCenterLoginProps {
  busy: boolean
  error?: string
  t: TranslateNS<typeof NS>
  onLogin: (username: string, password: string) => Promise<void>
}

export function TaskCenterLogin({ busy, error, t, onLogin }: TaskCenterLoginProps) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void onLogin(username.trim(), password)
  }

  return <main className={styles.shell}>
    <form className={styles.card} onSubmit={submit}>
      <div className={styles.brandMark} aria-hidden="true"><IconChecklistOutlineRegular size={24} /></div>
      <span className={styles.eyebrow}>{t('auth.brand')}</span>
      <h1>{t('auth.title')}</h1>
      <p className={styles.description}>{t('auth.description')}</p>

      <label className={styles.field}>
        <span>{t('auth.username')}</span>
        <input
          autoComplete="username"
          autoFocus
          value={username}
          onChange={event => setUsername(event.currentTarget.value)}
          placeholder={t('auth.username.placeholder')}
          required
        />
      </label>
      <label className={styles.field}>
        <span>{t('auth.password')}</span>
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={event => setPassword(event.currentTarget.value)}
          placeholder={t('auth.password.placeholder')}
          required
        />
      </label>

      {error && <div className={styles.error} role="alert">{error}</div>}
      <button className={styles.submit} type="submit" disabled={busy || !username.trim() || !password}>
        {busy ? t('auth.login.busy') : t('auth.login')}
      </button>
      <p className={styles.footnote}>{t('auth.footnote')}</p>
    </form>
  </main>
}

/** Render the sign-in check state while the Host reads its stored session. */
export function TaskCenterLoading({ t }: Pick<TaskCenterLoginProps, 't'>) {
  return <main className={styles.loading} role="status" aria-live="polite">{t('auth.checking')}</main>
}

export function SessionRetry({ t, retry }: Pick<TaskCenterLoginProps, 't'> & { retry: () => void }) {
  return <main className={styles.shell}>
    <div className={styles.card}>
      <p role="alert">{t('error.session.unavailable')}</p>
      <button className={styles.submit} type="button" onClick={retry}>{t('auth.retrySession')}</button>
    </div>
  </main>
}
