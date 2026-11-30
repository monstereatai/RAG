/**
 * O02.03 — row / column / entity / action restrictions for sensitive fields.
 */
export type SensitiveFieldLevel = 'public' | 'internal' | 'restricted' | 'secret';

export interface SensitiveFieldRule {
  field: string;
  level: SensitiveFieldLevel;
  /** Actions that may see the raw value. */
  allowedActions: Array<'list' | 'read' | 'download' | 'search' | 'export'>;
}

export interface FieldMaskResult {
  allowed: boolean;
  value: unknown;
  masked: boolean;
}

const DEFAULT_RULES: SensitiveFieldRule[] = [
  {
    field: 'phone',
    level: 'restricted',
    allowedActions: ['read'],
  },
  {
    field: 'email',
    level: 'restricted',
    allowedActions: ['read'],
  },
  {
    field: 'apiKey',
    level: 'secret',
    allowedActions: [],
  },
  {
    field: 'passwordHash',
    level: 'secret',
    allowedActions: [],
  },
];

export function maskSensitiveField(
  field: string,
  value: unknown,
  action: SensitiveFieldRule['allowedActions'][number],
  rules: SensitiveFieldRule[] = DEFAULT_RULES,
): FieldMaskResult {
  const rule = rules.find((item) => item.field === field);
  if (!rule) {
    return { allowed: true, value, masked: false };
  }
  if (!rule.allowedActions.includes(action)) {
    return {
      allowed: false,
      value: rule.level === 'secret' ? '[secret]' : '[redacted]',
      masked: true,
    };
  }
  return { allowed: true, value, masked: false };
}

export function projectEntityFields<T extends Record<string, unknown>>(
  entity: T,
  action: SensitiveFieldRule['allowedActions'][number],
  rules: SensitiveFieldRule[] = DEFAULT_RULES,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entity)) {
    const masked = maskSensitiveField(key, value, action, rules);
    out[key] = masked.value;
  }
  return out;
}
