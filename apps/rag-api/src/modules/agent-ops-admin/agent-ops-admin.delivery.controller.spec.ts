import { AgentOpsAdminController } from './agent-ops-admin.controller';

describe('AgentOpsAdminController delivery routes', () => {
  const delivery = {
    get: jest.fn(),
    proposeSpec: jest.fn(),
    approveSpec: jest.fn(),
    startCoding: jest.fn(),
    cancel: jest.fn(),
    review: jest.fn(),
    rework: jest.fn(),
  };
  const controller = new AgentOpsAdminController(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    undefined,
    delivery as never,
  );

  beforeEach(() => jest.resetAllMocks());

  it('passes the mapped workflow owner into every delivery action', async () => {
    const body = { writePaths: ['src'] };
    delivery.get.mockResolvedValue({ status: 'awaiting_spec' });
    delivery.proposeSpec.mockResolvedValue({ status: 'spec_pending' });
    delivery.approveSpec.mockResolvedValue({ status: 'spec_approved' });
    delivery.startCoding.mockResolvedValue({ status: 'coding' });
    delivery.cancel.mockResolvedValue({ status: 'cancelled' });
    delivery.review.mockResolvedValue({ status: 'accepted' });
    delivery.rework.mockResolvedValue({ status: 'coding' });

    await controller.deliveryView('thread-1', 'owner-1');
    await controller.proposeDeliverySpec('thread-1', 'owner-1', body as never);
    await controller.approveDeliverySpec('thread-1', 'owner-1', body as never);
    await controller.startDeliveryCoding('thread-1', 'owner-1', body as never);
    await controller.cancelDelivery('thread-1', 'owner-1', body as never);
    await controller.reviewDelivery('thread-1', 'owner-1', body as never);
    await controller.reworkDelivery('thread-1', 'owner-1', body as never);

    expect(delivery.get).toHaveBeenCalledWith('thread-1', 'owner-1');
    expect(delivery.proposeSpec).toHaveBeenCalledWith(
      'thread-1',
      body,
      'owner-1',
    );
    expect(delivery.approveSpec).toHaveBeenCalledWith(
      'thread-1',
      body,
      'owner-1',
    );
    expect(delivery.startCoding).toHaveBeenCalledWith(
      'thread-1',
      body,
      'owner-1',
    );
    expect(delivery.cancel).toHaveBeenCalledWith('thread-1', body, 'owner-1');
    expect(delivery.review).toHaveBeenCalledWith('thread-1', body, 'owner-1');
    expect(delivery.rework).toHaveBeenCalledWith('thread-1', body, 'owner-1');
  });

  it('fails closed when the delivery service is not wired', () => {
    const unwired = new AgentOpsAdminController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    expect(() => unwired.deliveryView('thread-1', 'owner-1')).toThrow(
      '产研数字工程师交付服务未配置',
    );
  });
});
