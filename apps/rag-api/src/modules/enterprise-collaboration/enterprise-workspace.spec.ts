import { createHash } from 'node:crypto';
import { Table, type QueryRunner } from 'typeorm';
import { AddEnterpriseWorkspace1794500000000 } from '../../migrations/1794500000000-AddEnterpriseWorkspace';
import { GroupAttachmentsController } from './group-attachments.controller';
import { EmployeeNotificationsController } from './employee-notifications.controller';
import { ProjectKnowledgeService } from './project-knowledge.service';
import { BusinessProjectMembers } from '../../providers/db/entities/enterprise-collaboration.entity';
import {
  KnowledgeBaseDocuments,
  ProjectKnowledgeBases,
} from '../../providers/db/entities/enterprise-workspace.entity';
import { DocumentMetaEntity } from '../../providers/db/entities/document-meta.entity';

const actor = { userId: 'employee', tenantId: 'tenant' };
const access = {
  authenticate: jest.fn().mockResolvedValue(actor),
  requireTenantAdmin: jest.fn().mockResolvedValue(undefined),
};
const user = actor as never;
describe('enterprise workspace persistence', () => {
  it('rejects partial schemas and checks every table before dropping anything', async () => {
    const tables: Table[] = [];
    const dropTable = jest.fn();
    const runner = {
      getTables: () => Promise.resolve(tables),
      hasTable: () => Promise.resolve(true),
      createTable: (table: Table) => Promise.resolve(tables.push(table)),
      dropTable,
      connection: { driver: { escape: (name: string) => name } },
      query: (sql: string) =>
        Promise.resolve(sql.includes('employee_notifications') ? [{}] : []),
    } as unknown as QueryRunner;
    const migration = new AddEnterpriseWorkspace1794500000000();
    await migration.up(runner);
    await migration.up(runner);
    expect(tables).toHaveLength(7);
    await expect(migration.down(runner)).rejects.toThrow('non-empty');
    expect(dropTable).not.toHaveBeenCalled();
    tables.pop();
    await expect(migration.up(runner)).rejects.toThrow('Partial');
    await expect(migration.down(runner)).rejects.toThrow('Partial');
    expect(dropTable).not.toHaveBeenCalled();
  });
  it('rejects stale generations, revoked document ACLs, bindings and members', async () => {
    const manager = {
      findOne: jest.fn((table: unknown) =>
        Promise.resolve(
          table === DocumentMetaEntity ? { indexGeneration: 'current' } : {},
        ),
      ),
      insert: jest.fn(),
      update: jest.fn(),
      existsBy: jest.fn().mockResolvedValue(false),
    };
    const db = {
      manager,
      transaction: (work: (m: typeof manager) => Promise<unknown>) =>
        work(manager),
    };
    const acl = { getAllowedDocIds: jest.fn().mockResolvedValue(new Set()) };
    const svc = new ProjectKnowledgeService(
      db as never,
      access as never,
      acl as never,
    );
    await expect(svc.link(actor, 'p', 'kb', 'd', 'stale')).rejects.toThrow(
      '代次',
    );
    await expect(svc.link(actor, 'p', 'kb', 'd', 'current')).rejects.toThrow(
      '文档不可访问',
    );
    expect(manager.insert).not.toHaveBeenCalled();
    acl.getAllowedDocIds.mockResolvedValue(new Set(['d']));
    await svc.link(actor, 'p', 'kb', 'd', 'current');
    expect(manager.insert).toHaveBeenCalledWith(
      KnowledgeBaseDocuments,
      expect.objectContaining({
        tenantId: actor.tenantId,
        docId: 'd',
        indexGeneration: 'current',
      }),
    );
    for (const denied of [ProjectKnowledgeBases, BusinessProjectMembers]) {
      manager.findOne.mockImplementation((table) =>
        Promise.resolve(table === denied ? (null as never) : {}),
      );
      await expect(svc.visibleChunks(actor, 'p', 'kb', [])).rejects.toThrow();
    }
  });
  it('defaults to non-expiring uploads, rejects bad bytes and skips already persisted chunks', async () => {
    const data = Buffer.from('test');
    const sha256 = createHash('sha256').update(data).digest('hex');
    const id = '8e290d79-1004-427b-82bc-49240d6e7c62';
    const row = {
      id,
      parts: '{}',
      status: 'open',
      byteSize: '4',
      chunkSize: 49152,
      sha256,
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue(row),
      update: jest.fn((_table: unknown, _key: unknown, patch: object) =>
        Object.assign(row, patch),
      ),
      insert: jest.fn(),
    };
    const storage = {
      putObject: jest.fn(),
      getObject: jest.fn().mockResolvedValue(data),
    };
    const db = {
      manager,
      transaction: (work: (m: typeof manager) => Promise<unknown>) =>
        work(manager),
    };
    const groups = {
      authorize: jest.fn().mockResolvedValue({ group: { status: 'active' } }),
    };
    const ctl = new GroupAttachmentsController(
      db as never,
      access as never,
      groups as never,
      storage as never,
      { get: () => undefined } as never,
    );
    manager.findOne.mockResolvedValueOnce(null);
    await expect(
      ctl.start(user, 'g', { filename: 'a.txt', byteSize: 4, sha256 }),
    ).resolves.toMatchObject({ expiresAt: null });
    const body = { data: data.toString('base64'), sha256 };
    await expect(
      ctl.part(user, 'g', id, '0', { ...body, sha256: '0'.repeat(64) }),
    ).rejects.toThrow('校验');
    await expect(ctl.part(user, 'g', id, '1', body)).rejects.toThrow('位置');
    await expect(ctl.finish(user, 'g', id)).rejects.toThrow('未上传');
    await ctl.part(user, 'g', id, '0', body);
    await expect(
      ctl.start(user, 'g', { filename: 'a.txt', byteSize: 4, sha256 }),
    ).resolves.toMatchObject({ id, parts: { '0': sha256 } });
    expect(manager.findOne.mock.calls.at(-1)?.[1].where).toMatchObject({
      tenantId: actor.tenantId,
      ownerId: actor.userId,
      groupId: 'g',
      filename: 'a.txt',
      byteSize: '4',
      sha256,
      status: 'open',
      expiresAt: expect.anything(),
    });
    expect(manager.insert).toHaveBeenCalledTimes(1);
    await ctl.part(user, 'g', id, '0', body);
    expect(storage.putObject).toHaveBeenCalledTimes(1);
    await expect(ctl.finish(user, 'g', id)).resolves.toEqual({
      attachmentId: id,
    });
    await expect(ctl.finish(user, 'g', id)).resolves.toEqual({
      attachmentId: id,
    });
    expect(manager.insert).toHaveBeenCalledTimes(2);
  });
  it('does not mark muted or unavailable notifications as read', async () => {
    const repo = {
      findOneBy: jest
        .fn()
        .mockResolvedValue({ ...actor, groupId: 'g', messageId: 'm' }),
      update: jest.fn(),
    };
    const prefs = {
      get: jest
        .fn()
        .mockResolvedValueOnce({ available: false })
        .mockResolvedValueOnce({ available: true, muted: true }),
    };
    const ctl = new EmployeeNotificationsController(
      { getRepository: () => repo } as never,
      access as never,
      {} as never,
      prefs as never,
    );
    for (let i = 0; i < 2; i++)
      await expect(ctl.read(user, 'n')).rejects.toThrow('不可访问');
    expect(repo.findOneBy).toHaveBeenCalledWith({ ...actor, id: 'n' });
    expect(repo.update).not.toHaveBeenCalled();
  });
});
