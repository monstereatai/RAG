/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-argument */

import { SchedulerRegistry } from '@nestjs/schedule';
import { FindOperator } from 'typeorm';
import type { CreateJobInput } from './job.types';
import { JobsService } from './jobs.service';

const flushPromises = () =>
  new Promise(jest.requireActual('timers').setImmediate);
let redisEnabled = false;

describe('JobsService', () => {
  let service: JobsService;
  let scheduler: SchedulerRegistry;
  let mockJobRepo: any;
  let mockJobsMap: Map<string, Record<string, unknown>>;
  let mockSupervisorService: any;
  let mockScheduledAnalysis: any;
  let mockRedisProvider: any;
  let mockExecutionRepo: any;

  beforeEach(() => {
    jest.useFakeTimers();
    redisEnabled = false;
    scheduler = new SchedulerRegistry();
    mockJobsMap = new Map();
    const findMatchingJobs = (where: Record<string, unknown> = {}) =>
      Array.from(mockJobsMap.values()).filter((job) =>
        Object.entries(where).every(([key, value]) =>
          value instanceof FindOperator && value.type === 'in'
            ? (value.value as unknown[]).includes(job[key])
            : job[key] === value,
        ),
      );
    mockJobRepo = {
      create: jest.fn().mockImplementation((dto: Record<string, unknown>) => {
        return {
          ...dto,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      }),
      save: jest.fn().mockImplementation((entity) => {
        mockJobsMap.set(entity.id, entity);
        return Promise.resolve(entity);
      }),
      findOneBy: jest.fn().mockImplementation((where) => {
        return Promise.resolve(findMatchingJobs(where)[0] ?? null);
      }),
      find: jest.fn().mockImplementation(({ where }) => {
        return Promise.resolve(findMatchingJobs(where));
      }),
      remove: jest.fn().mockImplementation((entity) => {
        mockJobsMap.delete(entity.id);
        return Promise.resolve(entity);
      }),
    };
    mockExecutionRepo = {
      create: jest.fn((dto: unknown) => dto),
      save: jest.fn().mockResolvedValue({}),
      find: jest.fn().mockResolvedValue([]),
    };
    mockSupervisorService = {
      query: jest.fn().mockResolvedValue({
        domain: 'technical',
        confidence: 0.8,
        answer: 'done',
      }),
    };
    mockScheduledAnalysis = {
      parseDefinition: jest.fn().mockReturnValue({
        name: '每日规则报告',
        type: 'cron',
        cron: '0 9 * * *',
      }),
      execute: jest.fn().mockResolvedValue({
        markdown: '# 每日规则报告',
        snapshot: {},
      }),
    };
    mockRedisProvider = {
      isEnabled: jest.fn(() => redisEnabled),
      setIfAbsent: jest.fn().mockResolvedValue(true),
      releaseLock: jest.fn().mockResolvedValue(undefined),
    };
    service = new JobsService(
      scheduler,
      mockJobRepo,
      mockExecutionRepo,
      mockSupervisorService,
      mockScheduledAnalysis,
      { observeScheduledJob: jest.fn() } as any,
      { emit: jest.fn() } as any,
      mockRedisProvider,
    );
  });

  afterEach(async () => {
    const list = await service.list();
    for (const job of list) {
      await service.delete(job.id);
    }
    jest.useRealTimers();
  });

  it('creates and stops an every job', async () => {
    const job = await service.create({
      type: 'every',
      everyMs: 1000,
      instruction: 'run every second',
    });

    expect(job.enabled).toBe(true);
    expect(job.running).toBe(true);
    expect(scheduler.getIntervals()).toContain(job.id);

    const stopped = await service.stop(job.id);

    expect(stopped.enabled).toBe(false);
    expect(stopped.running).toBe(false);
    expect(scheduler.getIntervals()).not.toContain(job.id);
  });

  it('rejects invalid cron before persisting the job', async () => {
    await expect(
      service.create({
        type: 'cron',
        cron: 'not a cron expression',
        instruction: 'invalid',
      }),
    ).rejects.toThrow('invalid cron expression');
    expect(mockJobRepo.save).not.toHaveBeenCalled();
  });

  it('rejects one-time jobs scheduled in the past', async () => {
    await expect(
      service.create({
        type: 'at',
        at: new Date(Date.now() - 60_000).toISOString(),
        instruction: 'past',
      }),
    ).rejects.toThrow('type=at must be later than now');
    expect(mockJobRepo.save).not.toHaveBeenCalled();
  });

  it('keeps project analytics out of generic job management and execution', async () => {
    const genericJob = await service.create({
      type: 'every',
      everyMs: 60_000,
      instruction: 'generic reporting',
      enabled: false,
    });
    const projectJob = {
      ...genericJob,
      id: 'project-analytics',
      taskKind: 'project_analytics',
      enabled: true,
    } as const;
    mockJobsMap.set(projectJob.id, projectJob);

    await expect(
      service.create({
        type: 'every',
        everyMs: projectJob.everyMs,
        instruction: 'invalid project job',
        taskKind: 'project_analytics',
      } as unknown as CreateJobInput),
    ).rejects.toThrow('invalid job taskKind');

    expect(await service.list()).toEqual([genericJob]);
    expect(await service.listVersions(genericJob.id)).toEqual([genericJob]);
    for (const operation of [
      () => service.get(projectJob.id),
      () => service.getExecutions(projectJob.id),
      () => service.listVersions(projectJob.id),
      () => service.copy(projectJob.id),
      () => service.start(projectJob.id),
      () => service.stop(projectJob.id),
      () => service.delete(projectJob.id),
      () => service.runNow(projectJob.id),
    ]) {
      await expect(operation()).rejects.toThrow('not found');
    }
    expect(mockExecutionRepo.find).not.toHaveBeenCalled();

    const scheduledQueue = {
      enabled: true,
      setProcessor: jest.fn(),
      schedule: jest.fn(),
    };
    const queueService = new JobsService(
      scheduler,
      mockJobRepo,
      mockExecutionRepo,
      mockSupervisorService,
      mockScheduledAnalysis,
      { observeScheduledJob: jest.fn() } as any,
      { emit: jest.fn() } as any,
      mockRedisProvider,
      scheduledQueue as any,
    );
    await queueService.onModuleInit();
    expect(scheduledQueue.schedule).not.toHaveBeenCalled();
    const processor = scheduledQueue.setProcessor.mock.calls[0][0] as (
      id: string,
    ) => Promise<void>;
    await expect(processor(projectJob.id)).rejects.toThrow('not found');
    expect(mockSupervisorService.query).not.toHaveBeenCalled();
    expect(mockScheduledAnalysis.execute).not.toHaveBeenCalled();
    expect(mockExecutionRepo.save).not.toHaveBeenCalled();

    await service.start(genericJob.id);
    expect(mockJobRepo.save).not.toHaveBeenCalledWith(projectJob);
    expect(mockJobsMap.get(projectJob.id)).toMatchObject({
      enabled: true,
      isCurrent: true,
    });
  });

  it('uses a Redis lease when running in a multi-instance deployment', async () => {
    redisEnabled = true;
    const job = await service.create({
      type: 'every',
      everyMs: 60_000,
      instruction: 'distributed',
    });

    await service.runNow(job.id);

    expect(mockRedisProvider.setIfAbsent).toHaveBeenCalledWith(
      `rag:scheduled-job:${job.id}:lock`,
      expect.any(String),
      180,
    );
    expect(mockRedisProvider.releaseLock).toHaveBeenCalledWith(
      `rag:scheduled-job:${job.id}:lock`,
      expect.any(String),
    );
  });

  it('fails closed when distributed locking is required but Redis is unavailable', async () => {
    const previous = process.env.REQUIRE_DISTRIBUTED_LOCK;
    process.env.REQUIRE_DISTRIBUTED_LOCK = 'true';
    try {
      const job = await service.create({
        type: 'every',
        everyMs: 60_000,
        instruction: 'must be distributed',
      });

      await expect(service.runNow(job.id)).rejects.toThrow(
        'Redis 分布式锁不可用',
      );
      expect(mockScheduledAnalysis.execute).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.REQUIRE_DISTRIBUTED_LOCK;
      else process.env.REQUIRE_DISTRIBUTED_LOCK = previous;
    }
  });

  it('does not restore active jobs into in-process timers when Redis queue is required', async () => {
    const scheduledQueue = {
      enabled: false,
      required: true,
      setProcessor: jest.fn(),
    };
    const guardedService = new JobsService(
      scheduler,
      mockJobRepo,
      mockExecutionRepo,
      mockSupervisorService,
      mockScheduledAnalysis,
      { observeScheduledJob: jest.fn() } as any,
      { emit: jest.fn() } as any,
      mockRedisProvider,
      scheduledQueue as any,
    );
    const job = {
      id: 'restore-required-queue',
      taskKind: 'agent',
      type: 'every',
      everyMs: 60_000,
      enabled: true,
      running: true,
      instruction: 'must use durable queue',
    };
    mockJobsMap.set(job.id, job);

    await guardedService.onModuleInit();

    expect(scheduler.getIntervals()).not.toContain(job.id);
    expect(job.running).toBe(false);
  });

  it('creates an at job and disables it after running once', async () => {
    const now = new Date('2026-06-19T00:00:00.000Z');
    jest.setSystemTime(now);
    const job = await service.create({
      type: 'at',
      at: new Date(now.getTime() + 1000).toISOString(),
      instruction: 'run once',
    });

    expect(scheduler.getTimeouts()).toContain(job.id);

    jest.advanceTimersByTime(1000);
    await flushPromises();

    const updated = await service.get(job.id);
    expect(updated.enabled).toBe(false);
    expect(updated.running).toBe(false);
    expect(updated.lastRun).toBeDefined();
    expect(mockSupervisorService.query).toHaveBeenCalledWith(
      'run once',
      expect.any(AbortSignal),
    );
  });

  it('rejects invalid every jobs', async () => {
    await expect(
      service.create({
        type: 'every',
        everyMs: 10,
        instruction: 'too frequent',
      }),
    ).rejects.toThrow('type=every requires everyMs >= 1000');
  });

  it('executes an analysis job and persists its markdown report', async () => {
    const job = await service.create({
      name: '每日规则报告',
      taskKind: 'analysis',
      sourceType: 'natural_language',
      type: 'cron',
      cron: '0 9 * * *',
      instruction: '每天统计最新规则',
      analysisConfig: {
        window: 'today',
        dataScopes: ['rules'],
        roles: ['产品'],
        departments: ['产品部'],
      },
      enabled: false,
    });

    const execution = await service.runNow(job.id);

    expect(mockScheduledAnalysis.execute).toHaveBeenCalled();
    expect(execution.status).toBe('completed');
    expect(execution.result).toContain('每日规则报告');
    expect(mockSupervisorService.query).not.toHaveBeenCalled();
  });

  it('copies a task as a disabled next version and switches versions on start', async () => {
    const first = await service.create({
      name: '规则报告',
      taskKind: 'analysis',
      type: 'cron',
      cron: '0 9 * * *',
      instruction: '每天统计规则',
      enabled: false,
    });
    const copied = await service.copy(first.id);
    expect(copied.version).toBe(2);
    expect(copied.versionGroupId).toBe(first.versionGroupId);
    expect(copied.enabled).toBe(false);
    await service.start(copied.id);
    const old = await service.get(first.id);
    const current = await service.get(copied.id);
    expect(old.isCurrent).toBe(false);
    expect(old.enabled).toBe(false);
    expect(current.isCurrent).toBe(true);
    expect(current.running).toBe(true);
  });
});
