import { Test, TestingModule } from '@nestjs/testing';
import { QaOpsController } from './qa-ops.controller';
import { QaOpsAguiStreamProxyService } from './qa-ops-agui-stream-proxy.service';
import { RagClientService } from '../rag-client/rag-client.service';
import type { Response } from 'express';
import { REQUIRE_PERMISSION_KEY } from '../../common/decorators/require-permission.decorator';

describe('QaOpsController — SSE Streaming', () => {
  let controller: QaOpsController;
  let ragClient: jest.Mocked<RagClientService>;
  let mockRes: jest.Mocked<Response>;
  let mockReq: Record<string, any>;

  beforeEach(async () => {
    ragClient = {
      streamAgui: jest.fn(),
      getQaNegativeFeedback: jest.fn(),
      getQaCitationFailures: jest.fn(),
      getQaCostSummary: jest.fn(),
      getRolePresets: jest.fn(),
      getConversations: jest.fn(),
      uploadQaConversationAttachment: jest.fn(),
      listQaConversationAttachments: jest.fn(),
      deleteQaConversationAttachment: jest.fn(),
      deleteQaConversationAttachments: jest.fn(),
      searchConversationMessages: jest.fn(),
      renameConversation: jest.fn(),
      deleteConversation: jest.fn(),
      listPlatformPlugins: jest.fn(),
    } as any;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [QaOpsController],
      providers: [
        { provide: RagClientService, useValue: ragClient },
        QaOpsAguiStreamProxyService,
      ],
    }).compile();

    controller = module.get<QaOpsController>(QaOpsController);

    mockRes = {
      setHeader: jest.fn().mockReturnThis(),
      flushHeaders: jest.fn(),
      on: jest.fn().mockReturnThis(),
      off: jest.fn().mockReturnThis(),
      write: jest.fn().mockReturnThis(),
      end: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      status: jest.fn().mockReturnThis(),
    } as any;
    Object.defineProperty(mockRes, 'writableEnded', { get: () => false });

    mockReq = {
      on: () => undefined,
      user: { userId: 'test-user', sub: 'test-user' },
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('requires write permission for conversation deletion', async () => {
    expect(
      Reflect.getMetadata(REQUIRE_PERMISSION_KEY, controller.deleteConversation),
    ).toEqual(['admin:qa-ops:write']);

    ragClient.deleteConversation.mockResolvedValue({
      available: true,
      status: 200,
      data: { success: true },
    } as any);
    await expect(
      controller.deleteConversation('thread-1', mockReq as any),
    ).resolves.toEqual({ success: true });
    expect(ragClient.deleteConversation).toHaveBeenCalledWith(
      'thread-1',
      'test-user',
    );
  });

  it('does not report success when the RAG delete request fails', async () => {
    ragClient.deleteConversation.mockResolvedValue({
      available: false,
      status: 503,
      error: 'upstream failed',
    } as any);
    await expect(
      controller.deleteConversation('thread-1', mockReq as any),
    ).rejects.toThrow('upstream failed');
  });

  it('passes optional tenant context for attachment reads', async () => {
    const tenantRequest = {
      ...mockReq,
      user: { userId: 'test-user', tenantId: 'tenant-a' },
    };
    ragClient.listQaConversationAttachments.mockResolvedValue({
      available: true,
      status: 200,
      data: [],
    } as any);

    await expect(
      controller.listConversationAttachments('thread-1', tenantRequest as any),
    ).resolves.toEqual({ data: [], available: true });
    expect(ragClient.listQaConversationAttachments).toHaveBeenCalledWith(
      'test-user',
      'thread-1',
      'tenant-a',
    );

    await expect(
      controller.listConversationAttachments('thread-1', mockReq as any),
    ).resolves.toEqual({ data: [], available: true });
    expect(ragClient.listQaConversationAttachments).toHaveBeenNthCalledWith(
      2,
      'test-user',
      'thread-1',
      undefined,
    );
  });

  it('requires read permission and caps conversation message search results', async () => {
    expect(
      Reflect.getMetadata(
        REQUIRE_PERMISSION_KEY,
        controller.searchConversationMessages,
      ),
    ).toEqual(['admin:qa-ops:read']);
    ragClient.searchConversationMessages.mockResolvedValue({
      available: true,
      status: 200,
      data: [
        {
          threadId: 'thread-1',
          title: 'Conversation title',
          messageIndex: 2,
          role: 'human',
          createdAt: '2026-01-02T03:04:05.000Z',
          updatedAt: '2026-01-03T03:04:05.000Z',
          snippet: 'match',
        },
      ],
    } as any);

    await expect(
      controller.searchConversationMessages('  keyword  ', '1000', mockReq as any),
    ).resolves.toEqual({
      data: [
        {
          threadId: 'thread-1',
          title: 'Conversation title',
          messageIndex: 2,
          role: 'human',
          createdAt: '2026-01-02T03:04:05.000Z',
          updatedAt: '2026-01-03T03:04:05.000Z',
          snippet: 'match',
        },
      ],
    });
    expect(ragClient.searchConversationMessages).toHaveBeenCalledWith(
      'test-user',
      'keyword',
      50,
    );
  });

  it('rejects empty conversation search before calling RAG', async () => {
    await expect(
      controller.searchConversationMessages('   ', undefined, mockReq as any),
    ).rejects.toThrow('Search query must be between 1 and 200 characters.');
    expect(ragClient.searchConversationMessages).not.toHaveBeenCalled();
  });

  it('requires write permission and validates conversation titles before rename', async () => {
    expect(
      Reflect.getMetadata(REQUIRE_PERMISSION_KEY, controller.renameConversation),
    ).toEqual(['admin:qa-ops:write']);
    await expect(
      controller.renameConversation('thread-1', { title: '  ' }, mockReq as any),
    ).rejects.toThrow('Conversation title must be between 1 and 100 characters.');
    expect(ragClient.renameConversation).not.toHaveBeenCalled();

    ragClient.renameConversation.mockResolvedValue({
      available: true,
      status: 200,
      data: { threadId: 'thread-1', title: 'Renamed' },
    } as any);
    await expect(
      controller.renameConversation(
        'thread-1',
        { title: '  Renamed  ' },
        mockReq as any,
      ),
    ).resolves.toEqual({ data: { threadId: 'thread-1', title: 'Renamed' } });
    expect(ragClient.renameConversation).toHaveBeenCalledWith(
      'thread-1',
      'test-user',
      'Renamed',
    );
  });

  describe('query validation', () => {
    it('should return 400 when query is empty', async () => {
      await controller.streamAgui('', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith({ message: 'query is required' });
      expect(mockRes.setHeader).not.toHaveBeenCalled();
    });

    it('should return 400 when query is whitespace', async () => {
      await controller.streamAgui('   ', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      expect(mockRes.status).toHaveBeenCalledWith(400);
    });

    it('should set SSE headers for valid query', async () => {
      const mockReadable = createMockReadable(['data: {"type":"RUN_FINISHED","runId":"1"}\n\n']);
      ragClient.streamAgui.mockResolvedValue({ ok: true, body: mockReadable } as any);

      await controller.streamAgui('你好', undefined, 'qwen', undefined, mockReq as any, mockRes);

      expect(mockRes.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream; charset=utf-8');
      expect(mockRes.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache, no-transform');
      expect(mockRes.setHeader).toHaveBeenCalledWith('Connection', 'keep-alive');
      expect(ragClient.streamAgui).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'auto' }),
        expect.any(AbortSignal),
        undefined,
        undefined,
      );
    });
  });

  describe('role presets', () => {
    it('should proxy the RAG role catalog', async () => {
      ragClient.getRolePresets.mockResolvedValue({
        available: true,
        status: 200,
        data: {
          defaultRolePresetId: 'business-owner',
          roles: [{ id: 'business-owner', name: '业务负责人' }],
        },
      } as any);

      const result = await controller.getRolePresets();

      expect(ragClient.getRolePresets).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        data: {
          defaultRolePresetId: 'business-owner',
          roles: [{ id: 'business-owner', name: '业务负责人' }],
        },
      });
    });

    it('should pass rolePresetId to the AG-UI upstream', async () => {
      const mockReadable = createMockReadable([
        'data: {"type":"RUN_FINISHED","runId":"abc"}\n\n',
      ]);
      ragClient.streamAgui.mockResolvedValue({
        ok: true,
        body: mockReadable,
      } as any);

      await controller.streamAgui(
        '梳理需求',
        'auto',
        'qwen',
        undefined,
        mockReq as any,
        mockRes,
        'product-manager',
      );

      expect(ragClient.streamAgui).toHaveBeenCalledWith(
        expect.objectContaining({ rolePresetId: 'product-manager' }),
        expect.any(AbortSignal),
        undefined,
        undefined,
      );
    });

    it('maps trace context and request ID before proxying the AG-UI stream', async () => {
      const mockReadable = createMockReadable([
        'data: {"type":"RUN_FINISHED","runId":"abc"}\n\n',
      ]);
      ragClient.streamAgui.mockResolvedValue({
        ok: true,
        body: mockReadable,
      } as any);
      mockReq.traceContext = {
        traceId: '0123456789abcdef0123456789abcdef',
        spanId: '0123456789abcdef',
      };
      mockReq.requestId = 'request-1';

      await controller.streamAgui(
        '问题',
        undefined,
        undefined,
        undefined,
        mockReq as any,
        mockRes,
      );

      expect(ragClient.streamAgui).toHaveBeenCalledWith(
        expect.objectContaining({
          query: '问题',
          mode: 'auto',
          model: 'qwen',
          userId: 'test-user',
        }),
        expect.any(AbortSignal),
        '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01',
        'request-1',
      );
    });
  });

  describe('read-only RAG availability', () => {
    it('keeps the conversations contract available when RAG is temporarily unreachable', async () => {
      ragClient.getConversations.mockResolvedValue({
        available: false,
        status: null,
        data: null,
        error: 'fetch failed: ECONNREFUSED',
      } as any);

      await expect(controller.listConversations(mockReq as any)).resolves.toEqual({
        data: [],
        available: false,
        status: null,
        error: 'fetch failed: ECONNREFUSED',
      });
    });

    it('keeps the plugin catalog contract available when RAG is temporarily unreachable', async () => {
      ragClient.listPlatformPlugins.mockResolvedValue({
        available: false,
        status: null,
        data: null,
        error: 'fetch failed: ECONNREFUSED',
      } as any);

      await expect(controller.qaPlugins()).resolves.toEqual({
        data: [],
        available: false,
        status: null,
        error: 'fetch failed: ECONNREFUSED',
      });
    });
  });

  describe('upstream 401', () => {
    it('should write friendly fallback on upstream 401', async () => {
      ragClient.streamAgui.mockResolvedValue({
        ok: false,
        status: 401,
        body: null,
      } as any);

      await controller.streamAgui('test', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      expect(mockRes.write).toHaveBeenCalled();
      expect(mockRes.end).toHaveBeenCalled();

      const writeCalls = mockRes.write.mock.calls.map((c) => String(c[0])).join('');
      expect(writeCalls).toContain('RAG_SERVICE_TOKEN');
      expect(writeCalls).toContain('内部服务 token');
      expect(writeCalls).toContain('RUN_FINISHED');
      expect(writeCalls).not.toContain('RUN_ERROR');
    });
  });

  describe('upstream unreachable', () => {
    it('should write friendly fallback on fetch failure', async () => {
      ragClient.streamAgui.mockRejectedValue(new Error('fetch failed: ECONNREFUSED'));

      await controller.streamAgui('test', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      const writeCalls = mockRes.write.mock.calls.map((c) => String(c[0])).join('');
      expect(writeCalls).toContain('rag-backend');
      expect(writeCalls).toContain('RUN_FINISHED');
      expect(writeCalls).not.toContain('RUN_ERROR');
      expect(mockRes.end).toHaveBeenCalled();
    });

    it('should handle upstream 502', async () => {
      ragClient.streamAgui.mockResolvedValue({
        ok: false,
        status: 502,
        body: null,
      } as any);

      await controller.streamAgui('test', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      const writeCalls = mockRes.write.mock.calls.map((c) => String(c[0])).join('');
      expect(writeCalls).toContain('rag service returned 502');
      expect(writeCalls).toContain('RUN_FINISHED');
    });
  });

  describe('normal streaming', () => {
    it('should pipe upstream SSE events to response', async () => {
      const chunks = [
        'data: {"type":"RUN_STARTED","runId":"abc","data":{"input":{"mode":"simple"}}}\n\n',
        'data: {"type":"TEXT_MESSAGE_CONTENT","runId":"abc","data":{"delta":"你好"}}\n\n',
        'data: {"type":"RUN_FINISHED","runId":"abc","data":{}}\n\n',
      ];
      const mockReadable = createMockReadable(chunks);
      ragClient.streamAgui.mockResolvedValue({ ok: true, body: mockReadable } as any);

      await controller.streamAgui('你好', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      const writeCalls = mockRes.write.mock.calls.map((c) => String(c[0])).join('');
      expect(writeCalls).toContain('RUN_STARTED');
      expect(writeCalls).toContain('TEXT_MESSAGE_CONTENT');
      expect(writeCalls).toContain('RUN_FINISHED');
      expect(writeCalls).toContain('你好');
      expect(mockRes.end).toHaveBeenCalled();
    });

    it('should handle two consecutive identical questions', async () => {
      const mockReadable = createMockReadable([
        'data: {"type":"RUN_FINISHED","runId":"abc"}\n\n',
      ]);

      ragClient.streamAgui.mockResolvedValue({ ok: true, body: mockReadable } as any);

      // First call
      await controller.streamAgui('测试', 'simple', 'qwen', undefined, mockReq as any, mockRes);
      expect(mockRes.end).toHaveBeenCalledTimes(1);

      // Reset mocks to simulate clean second request
      mockRes.end.mockClear();
      mockRes.write.mockClear();
      (mockRes as any)._ended = false;

      // Second call
      await controller.streamAgui('测试', 'simple', 'qwen', undefined, mockReq as any, mockRes);
      expect(mockRes.end).toHaveBeenCalledTimes(1);
    });
  });

  describe('mid-stream disconnection', () => {
    it('should abort upstream when client disconnects', async () => {
      let abortSignal: AbortSignal | undefined;
      let onCloseHandler: (() => void) | undefined;

      mockRes.on.mockImplementation((event: string, handler: any) => {
        if (event === 'close') onCloseHandler = handler;
        return mockRes;
      });

      ragClient.streamAgui.mockImplementation(
        async (_input: any, signal: AbortSignal) => {
          abortSignal = signal;
          onCloseHandler?.();
          await new Promise((resolve) => setTimeout(resolve, 10));
          return { ok: false, status: 499, body: null } as any;
        },
      );

      await controller.streamAgui('test', 'simple', 'qwen', undefined, mockReq as any, mockRes);

      expect(abortSignal?.aborted).toBe(true);
      expect(mockRes.end).toHaveBeenCalled();
    });
  });
});

/** Helper: create a ReadableStream from string chunks */
function createMockReadable(chunks: string[]) {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index]));
        index++;
      } else {
        controller.close();
      }
    },
  });
}
