import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const resourceId = z.string().trim().min(1).max(64);
/** Opaque, generation-bound cursor for reading an authorized document preview. */
export const documentPreviewCursor = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/);
/** DSH Workspace ids are generated once as UUIDs and contain no filesystem path. */
export const workspaceId = z.string().uuid();
const name = z.string().trim().min(1).max(160);
const status = z.enum(['active', 'archived']);
const role = z.enum(['admin', 'member']);

export const createGroup = z
  .object({
    name,
    type: z.enum(['enterprise', 'department', 'project', 'temporary']),
  })
  .strict();

export const createProject = z
  .object({
    name,
    type: z.enum(['production', 'ecommerce', 'analytics', 'operations']),
  })
  .strict();

export const groupSettings = z
  .object({
    orgLabel: z.string().trim().max(120).optional(),
    allowAgentInvite: z.boolean().optional(),
    defaultProjectId: resourceId.nullable().optional(),
  })
  .strict();

export const updateResource = z
  .object({
    name: name.optional(),
    status: status.optional(),
    settings: groupSettings.optional(),
  })
  .strict()
  .refine(
    ({ name, status, settings }) =>
      name !== undefined || status !== undefined || settings !== undefined,
  );

export const updateMember = z.object({ role }).strict();
export const groupMemberType = z.enum(['human', 'agent']);
export const updateGroupMember = z
  .object({
    memberType: groupMemberType.default('human'),
    role,
  })
  .strict();
export const updateGroupDefaultProject = z
  .object({ projectId: resourceId.nullable() })
  .strict();
export const projectResourceType = z.enum([
  'thread',
  'task',
  'run',
  'workflow',
  'artifact',
  'approval',
  'verification',
  'data_source',
]);
export type ProjectResourceType = z.infer<typeof projectResourceType>;

export const messageSequence = z
  .string()
  .refine(
    (input) =>
      /^(0|[1-9][0-9]{0,18})$/.test(input) &&
      BigInt(input) <= 9_223_372_036_854_775_807n,
  );

export const resourcePage = z.object({
  cursor: resourceId.optional(),
  q: z.string().trim().max(160).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const workspaceLinksPage = resourcePage
  .omit({ q: true })
  .extend({ projectId: resourceId.optional(), workspaceId: workspaceId.optional() });

export const projectDocumentsPage = z.object({
  cursor: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const collaborationMessageSearch = z
  .object({
    q: z.string().trim().min(2).max(160),
    limit: z.coerce.number().int().min(1).max(20).default(10),
  })
  .strict();

export const collaborationTaskSearch = z
  .object({
    q: z.string().trim().min(2).max(160),
    cursor: resourceId.optional(),
    limit: z.coerce.number().int().min(1).max(20).default(10),
  })
  .strict();

export const projectContextRequest = z
  .object({
    query: z.string().trim().min(1).max(500),
    maxChars: z.number().int().min(256).max(8_000).default(2_000),
    maxItems: z.number().int().min(1).max(20).default(8),
  })
  .strict();

export type ProjectContextRequest = z.infer<typeof projectContextRequest>;

export const messagePage = z.object({
  after: messageSequence.default('0'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const mentionSpan = {
  start: z.number().int().min(0),
  end: z.number().int().positive(),
};

const mention = z.union([
  z
    .object({
      userId: resourceId,
      ...mentionSpan,
      kind: z.literal('human').optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('agent'),
      agentId: resourceId,
      label: z.string().trim().min(1).max(64),
      ...mentionSpan,
    })
    .strict(),
]);

export const sendGroupMessage = z
  .object({
    content: z
      .string()
      .min(1)
      .max(8_000)
      .refine((input) => input.trim().length > 0),
    idempotencyKey: z.string().trim().min(1).max(128),
    replyToMessageId: resourceId.optional(),
    projectId: resourceId.optional(),
    mentions: z.array(mention).max(20).default([]),
    attachmentRefs: z.array(resourceId).max(20).default([]),
  })
  .strict()
  .refine(({ content, mentions }) =>
    mentions.every(
      ({ start, end }, index) =>
        (index === 0 || mentions[index - 1].end <= start) &&
        start < end &&
        end <= content.length &&
        content[start] === '@' &&
        content.slice(start + 1, end).trim().length > 0 &&
        (!('agentId' in mentions[index]) ||
          content.slice(start + 1, end).trim() === mentions[index].label),
    ),
  );

/** E03.01 — stable client-facing message envelope. */
export type GroupMessageEnvelope = {
  id: string;
  tenantId: string;
  groupId: string;
  sequence: string;
  senderType: 'human' | 'agent';
  senderId: string;
  idempotencyKey: string;
  content: string;
  mentions: Array<
    | z.infer<typeof mention>
    | (Extract<z.infer<typeof mention>, { kind: 'agent' }> & {
        /** Server-pinned immutable Registry version; never accepted from send input. */
        agentVersion: number;
      })
  >;
  replyToMessageId: string | null;
  attachmentRefs: string[];
  projectId: string | null;
  createdAt: Date;
  /** E03.03 — in-app delivery; not a persisted column. */
  delivery?: {
    status: 'queued' | 'delivered' | 'failed';
    reason?: string;
    updatedAt: string;
  };
};

export function parseCollaborationInput<T>(
  schema: z.ZodType<T>,
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BadRequestException(
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}

export type ResourcePage = z.infer<typeof resourcePage>;
export type ResourceUpdate = z.infer<typeof updateResource>;
export type ManagedMemberRole = z.infer<typeof role>;
export type CreateGroup = z.infer<typeof createGroup>;
export type CreateProject = z.infer<typeof createProject>;
export type SendGroupMessage = z.infer<typeof sendGroupMessage>;
export type MessagePage = z.infer<typeof messagePage>;
export type WorkspaceLinksPage = z.infer<typeof workspaceLinksPage>;
