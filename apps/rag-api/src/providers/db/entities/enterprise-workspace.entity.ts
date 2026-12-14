import { EntitySchema } from 'typeorm';

// Managed only by the enterprise workspace migration, including composite foreign keys.
export interface EnterpriseKnowledgeBaseRow {
  tenantId: string;
  id: string;
  name: string;
  status: string;
  createdBy: string;
  updatedAt: Date;
  createdAt: Date;
}
export const EnterpriseKnowledgeBases =
  new EntitySchema<EnterpriseKnowledgeBaseRow>({
    name: 'EnterpriseKnowledgeBaseRow',
    tableName: 'enterprise_knowledge_bases',
    synchronize: false,
    columns: {
      tenantId: { type: 'varchar', length: 64, primary: true },
      id: { type: 'varchar', length: 64, primary: true },
      name: { type: 'varchar', length: 160 },
      status: { type: 'varchar', length: 16 },
      createdBy: { type: 'varchar', length: 64 },
      updatedAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
      createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
    },
  });
export interface ProjectKnowledgeBaseRow {
  tenantId: string;
  projectId: string;
  knowledgeBaseId: string;
  status: string;
  createdBy: string;
  updatedBy: string;
  updatedAt: Date;
  createdAt: Date;
}
export const ProjectKnowledgeBases = new EntitySchema<ProjectKnowledgeBaseRow>({
  name: 'ProjectKnowledgeBaseRow',
  tableName: 'business_project_knowledge_bases',
  synchronize: false,
  columns: {
    tenantId: { type: 'varchar', length: 64, primary: true },
    projectId: { type: 'varchar', length: 64, primary: true },
    knowledgeBaseId: { type: 'varchar', length: 64, primary: true },
    status: { type: 'varchar', length: 16 },
    createdBy: { type: 'varchar', length: 64 },
    updatedBy: { type: 'varchar', length: 64 },
    updatedAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
    createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
  },
});
export interface KnowledgeBaseDocumentRow {
  tenantId: string;
  knowledgeBaseId: string;
  docId: string;
  indexGeneration: string;
  docVersion: string | null;
  linkStatus: string;
  linkSource: string;
  createdBy: string;
  createdAt: Date;
}
export const KnowledgeBaseDocuments =
  new EntitySchema<KnowledgeBaseDocumentRow>({
    name: 'KnowledgeBaseDocumentRow',
    tableName: 'knowledge_base_documents',
    synchronize: false,
    columns: {
      tenantId: { type: 'varchar', length: 64, primary: true },
      knowledgeBaseId: { type: 'varchar', length: 64, primary: true },
      docId: { type: 'varchar', length: 64, primary: true },
      indexGeneration: { type: 'varchar', length: 64, primary: true },
      docVersion: { type: 'varchar', length: 64, nullable: true },
      linkStatus: { type: 'varchar', length: 16 },
      linkSource: { type: 'varchar', length: 32 },
      createdBy: { type: 'varchar', length: 64 },
      createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
    },
  });
export interface EnterpriseAgentDispatchRow {
  tenantId: string;
  messageId: string;
  agentId: string;
  agentVersion: number;
  groupId: string;
  projectId: string | null;
  actorId: string;
  status: string;
  snapshot: string;
  threadId: string | null;
  answer: string | null;
  updatedAt: Date;
  createdAt: Date;
}
export const EnterpriseAgentDispatches =
  new EntitySchema<EnterpriseAgentDispatchRow>({
    name: 'EnterpriseAgentDispatchRow',
    tableName: 'enterprise_agent_dispatches',
    synchronize: false,
    columns: {
      tenantId: { type: 'varchar', length: 64, primary: true },
      messageId: { type: 'varchar', length: 64, primary: true },
      agentId: { type: 'varchar', length: 128, primary: true },
      agentVersion: { type: 'integer' },
      groupId: { type: 'varchar', length: 64 },
      projectId: { type: 'varchar', length: 64, nullable: true },
      actorId: { type: 'varchar', length: 64 },
      status: { type: 'varchar', length: 24 },
      snapshot: { type: 'text' },
      threadId: { type: 'varchar', length: 64, nullable: true },
      answer: { type: 'text', nullable: true },
      updatedAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
      createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
    },
  });
export interface GroupAttachmentUploadRow {
  tenantId: string;
  id: string;
  groupId: string;
  ownerId: string;
  filename: string;
  sha256: string;
  byteSize: string;
  chunkSize: number;
  parts: string;
  status: string;
  expiresAt: Date | null;
  updatedAt: Date;
  createdAt: Date;
}
export const GroupAttachmentUploads =
  new EntitySchema<GroupAttachmentUploadRow>({
    name: 'GroupAttachmentUploadRow',
    tableName: 'group_attachment_uploads',
    synchronize: false,
    columns: {
      tenantId: { type: 'varchar', length: 64, primary: true },
      id: { type: 'varchar', length: 64, primary: true },
      groupId: { type: 'varchar', length: 64 },
      ownerId: { type: 'varchar', length: 64 },
      filename: { type: 'varchar', length: 255 },
      sha256: { type: 'varchar', length: 64 },
      byteSize: { type: 'bigint' },
      chunkSize: { type: 'integer' },
      parts: { type: 'text' },
      status: { type: 'varchar', length: 16 },
      expiresAt: { type: 'timestamp', nullable: true },
      updatedAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
      createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
    },
  });
export interface GroupAttachmentRow {
  tenantId: string;
  id: string;
  groupId: string;
  ownerId: string;
  uploadId: string;
  messageId: string | null;
  objectKey: string;
  status: string;
  expiresAt: Date | null;
  createdAt: Date;
}
export const GroupAttachments = new EntitySchema<GroupAttachmentRow>({
  name: 'GroupAttachmentRow',
  tableName: 'group_attachments',
  synchronize: false,
  columns: {
    tenantId: { type: 'varchar', length: 64, primary: true },
    id: { type: 'varchar', length: 64, primary: true },
    groupId: { type: 'varchar', length: 64 },
    ownerId: { type: 'varchar', length: 64 },
    uploadId: { type: 'varchar', length: 64 },
    messageId: { type: 'varchar', length: 64, nullable: true },
    objectKey: { type: 'varchar', length: 256 },
    status: { type: 'varchar', length: 16 },
    expiresAt: { type: 'timestamp', nullable: true },
    createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
  },
});
export interface EmployeeNotificationRow {
  tenantId: string;
  id: string;
  userId: string;
  groupId: string;
  messageId: string;
  kind: string;
  readAt: Date | null;
  createdAt: Date;
}
export const EmployeeNotifications = new EntitySchema<EmployeeNotificationRow>({
  name: 'EmployeeNotificationRow',
  tableName: 'employee_notifications',
  synchronize: false,
  columns: {
    tenantId: { type: 'varchar', length: 64, primary: true },
    id: { type: 'varchar', length: 64, primary: true },
    userId: { type: 'varchar', length: 64 },
    groupId: { type: 'varchar', length: 64 },
    messageId: { type: 'varchar', length: 64 },
    kind: { type: 'varchar', length: 32 },
    readAt: { type: 'timestamp', nullable: true },
    createdAt: { type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' },
  },
});
export const enterpriseWorkspaceEntities = [
  EnterpriseKnowledgeBases,
  ProjectKnowledgeBases,
  KnowledgeBaseDocuments,
  EnterpriseAgentDispatches,
  GroupAttachmentUploads,
  GroupAttachments,
  EmployeeNotifications,
];
