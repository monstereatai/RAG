import { NotFoundException } from '@nestjs/common';
import { AguiController } from './agui.controller';

describe('AguiController admin attachment access', () => {
  const threadId = '11111111-1111-4111-8111-111111111111';
  const attachmentId = '22222222-2222-4222-8222-222222222222';
  let controller: AguiController;
  let conversations: { assertAccessible: jest.Mock };
  let attachments: {
    upload: jest.Mock;
    list: jest.Mock;
    removeAll: jest.Mock;
    remove: jest.Mock;
  };

  beforeEach(() => {
    conversations = {
      assertAccessible: jest.fn().mockResolvedValue(undefined),
    };
    attachments = {
      upload: jest.fn().mockResolvedValue({ id: attachmentId }),
      list: jest.fn().mockResolvedValue([]),
      removeAll: jest.fn().mockResolvedValue({ deleted: 0 }),
      remove: jest.fn().mockResolvedValue({ deleted: true }),
    };
    controller = new AguiController(
      {} as never,
      attachments as never,
      conversations as never,
    );
  });

  it('checks owner and tenant before every attachment operation', async () => {
    const file = {
      buffer: Buffer.from('attachment text'),
      size: 15,
      originalname: 'notes.txt',
    } as Express.Multer.File;

    await controller.uploadAdminAttachment(
      file,
      'owner-1',
      threadId,
      'tenant-a',
    );
    await controller.listAdminAttachments('owner-1', threadId, 'tenant-a');
    await controller.removeAdminAttachment(
      attachmentId,
      'owner-1',
      threadId,
      'tenant-a',
    );
    await controller.removeAllAdminAttachments('owner-1', threadId, 'tenant-a');

    expect(conversations.assertAccessible).toHaveBeenNthCalledWith(
      1,
      threadId,
      'owner-1',
      'tenant-a',
    );
    expect(conversations.assertAccessible).toHaveBeenCalledTimes(4);
    expect(attachments.upload).toHaveBeenCalledTimes(1);
    expect(attachments.list).toHaveBeenCalledTimes(1);
    expect(attachments.remove).toHaveBeenCalledTimes(1);
    expect(attachments.removeAll).toHaveBeenCalledTimes(1);
  });

  it('blocks attachment reads when the owner or tenant does not own the thread', async () => {
    conversations.assertAccessible.mockRejectedValue(
      new NotFoundException('conversation not found'),
    );

    await expect(
      controller.listAdminAttachments('owner-1', threadId, 'tenant-b'),
    ).rejects.toThrow(NotFoundException);
    expect(attachments.list).not.toHaveBeenCalled();
  });

  it('uses the configured admin tenant when attachment routes omit tenantId', async () => {
    const originalTenantId = process.env.RAG_ADMIN_TENANT_ID;
    process.env.RAG_ADMIN_TENANT_ID = 'tenant-admin';

    try {
      await controller.listAdminAttachments('owner-1', threadId);
      expect(conversations.assertAccessible).toHaveBeenCalledWith(
        threadId,
        'owner-1',
        'tenant-admin',
      );

      conversations.assertAccessible.mockClear();
      delete process.env.RAG_ADMIN_TENANT_ID;
      await expect(
        controller.listAdminAttachments('owner-1', threadId),
      ).rejects.toThrow('tenantId is required');
      expect(conversations.assertAccessible).not.toHaveBeenCalled();
    } finally {
      if (originalTenantId === undefined) {
        delete process.env.RAG_ADMIN_TENANT_ID;
      } else {
        process.env.RAG_ADMIN_TENANT_ID = originalTenantId;
      }
    }
  });
});
