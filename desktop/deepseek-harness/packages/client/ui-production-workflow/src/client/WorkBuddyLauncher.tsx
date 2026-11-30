import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { IconAgentPresetOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { NS } from './locales.ts'
import styles from './WorkBuddyLauncher.module.css'

export interface WorkBuddyLauncherInjected { onOpen: () => void }

export type WorkBuddyLauncherProps = PropsRuntime<'sidebar.workspaces.launcher'> & PropsLocale<typeof NS> & InjectFace<WorkBuddyLauncherInjected>

/** WorkBuddy entry placed by ui-workspace immediately above conversation history. */
export function WorkBuddyLauncher({ wide, usePanelInfo, t, onOpen }: WorkBuddyLauncherProps) {
  const active = usePanelInfo(info => info.activePanelId === 'workbuddy')
  return (
    <Tooltip label={t('workbuddy.panel.label')} delayMs={500} disabled={wide} side="right" portal>
      <button type="button" className={`${styles.entry} ${active ? styles.active : ''}`}
        aria-label={`${t('workbuddy.panel.label')}: ${t('workbuddy.panel.summary')}`}
        aria-current={active ? 'page' : undefined}
        onClick={onOpen}>
        <span className={styles.icon} aria-hidden="true"><IconAgentPresetOutlineRegular size={wide ? 16 : 18} /></span>
        {wide ? <span className={styles.copy}>
          <strong>{t('workbuddy.panel.label')}</strong>
          <small>{t('workbuddy.panel.summary')}</small>
        </span> : null}
      </button>
    </Tooltip>
  )
}
