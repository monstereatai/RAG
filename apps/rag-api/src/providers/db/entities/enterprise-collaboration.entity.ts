import { EntitySchema, type EntitySchemaColumnOptions } from 'typeorm';

export interface CollaborationResource {
  id: string;
  tenantId: string;
  ownerUserId: string;
  name: string;
  type: string;
  status: 'active' | 'archived';
  createdAt: Date;
  updatedAt: Date;
}

export interface CollaborationGroup extends CollaborationResource {
  enterpriseKey: string | null;
  lastMessageSequence: string;
  /** JSON text: orgLabel, allowAgentInvite, etc. */
  settings: string | null;
}

export interface BusinessProject extends CollaborationResource {
  templateVersionId: string | null;
}

interface Membership {
  id: string;
  tenantId: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'removed';
  createdAt: Date;
  updatedAt: Date;
}

export interface CollaborationGroupMember extends Membership {
  groupId: string;
  memberType: 'human' | 'agent';
  memberId: string;
}

export interface BusinessProjectMember extends Membership {
  projectId: string;
  userId: string;
}

export interface CollaborationGroupMessage {
  id: string;
  tenantId: string;
  groupId: string;
  sequence: string;
  senderType: 'human' | 'agent';
  senderId: string;
  idempotencyKey: string;
  content: string;
  mentions: string | null;
  replyToMessageId: string | null;
  /** JSON text array of attachment / artifact ids. */
  attachmentRefs: string | null;
  createdAt: Date;
}

export interface BusinessProjectLink {
  id: string;
  tenantId: string;
  projectId: string;
  resourceType: string;
  resourceId: string;
  sourceMessageId: string | null;
  createdAt: Date;
}

const id: EntitySchemaColumnOptions = { type: 'varchar', length: 64 };
const label: EntitySchemaColumnOptions = { type: 'varchar', length: 32 };
const createdAt: EntitySchemaColumnOptions = {
  type: 'timestamp',
  createDate: true,
};
const updatedAt: EntitySchemaColumnOptions = {
  type: 'timestamp',
  updateDate: true,
};
const sequence: EntitySchemaColumnOptions = {
  type: 'bigint',
  transformer: {
    to: (value: string) => value,
    from: (value: string | number) => String(value),
  },
};
const tenantRecord = { id: { ...id, primary: true }, tenantId: id, createdAt };
const resource = {
  ...tenantRecord,
  ownerUserId: id,
  name: { ...id, length: 160 },
  type: label,
  status: label,
  updatedAt,
};
const membership = { ...tenantRecord, role: label, status: label, updatedAt };

export const CollaborationGroups = new EntitySchema<CollaborationGroup>({
  name: 'CollaborationGroup',
  tableName: 'collaboration_groups',
  synchronize: false,
  columns: {
    ...resource,
    enterpriseKey: { ...label, nullable: true },
    lastMessageSequence: sequence,
    settings: { type: 'text', nullable: true },
  },
});

export const BusinessProjects = new EntitySchema<BusinessProject>({
  name: 'BusinessProject',
  tableName: 'business_projects',
  synchronize: false,
  columns: { ...resource, templateVersionId: { ...id, nullable: true } },
});

export const CollaborationGroupMembers =
  new EntitySchema<CollaborationGroupMember>({
    name: 'CollaborationGroupMember',
    tableName: 'collaboration_group_members',
    synchronize: false,
    columns: { ...membership, groupId: id, memberType: label, memberId: id },
  });

export const BusinessProjectMembers = new EntitySchema<BusinessProjectMember>({
  name: 'BusinessProjectMember',
  tableName: 'business_project_members',
  synchronize: false,
  columns: { ...membership, projectId: id, userId: id },
});

export const CollaborationGroupMessages =
  new EntitySchema<CollaborationGroupMessage>({
    name: 'CollaborationGroupMessage',
    tableName: 'collaboration_group_messages',
    synchronize: false,
    columns: {
      ...tenantRecord,
      groupId: id,
      sequence,
      senderType: label,
      senderId: id,
      idempotencyKey: { ...id, length: 128 },
      content: { type: 'text' },
      mentions: { type: 'text', nullable: true },
      replyToMessageId: { ...id, nullable: true },
      attachmentRefs: { type: 'text', nullable: true },
    },
  });

export const BusinessProjectLinks = new EntitySchema<BusinessProjectLink>({
  name: 'BusinessProjectLink',
  tableName: 'business_project_links',
  synchronize: false,
  columns: {
    ...tenantRecord,
    projectId: id,
    resourceType: label,
    resourceId: id,
    sourceMessageId: { ...id, nullable: true },
  },
});

export const enterpriseCollaborationEntities = [
  CollaborationGroups,
  BusinessProjects,
  CollaborationGroupMembers,
  BusinessProjectMembers,
  CollaborationGroupMessages,
  BusinessProjectLinks,
];
