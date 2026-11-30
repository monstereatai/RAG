import { FishLogo } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the official mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the official whale mark.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return <FishLogo size={size} />
}

/** Resolved product name supplied by the locale service. */
export interface OfficialBrandNameInjected {
  label: string
}

/**
 * Render the localized workbench name without its independently slotted mark.
 * @param props.label - Active-locale workbench name.
 * @returns the localized workbench name.
 */
export function OfficialBrandName({ label }: InjectFace<OfficialBrandNameInjected>) {
  return <span style={{ color: 'var(--dsw-alias-label-primary)', fontWeight: 500, letterSpacing: '-0.03em' }}>{label}</span>
}
