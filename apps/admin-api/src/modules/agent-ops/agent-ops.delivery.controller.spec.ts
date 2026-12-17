import { Test, TestingModule } from "@nestjs/testing";
import * as request from "supertest";
import { REQUIRE_PERMISSION_KEY } from "../../common/decorators/require-permission.decorator";
import { RagClientService } from "../rag-client/rag-client.service";
import type { DeliveryView } from "../rag-client/rag-client.types";
import { AgentOpsController } from "./agent-ops.controller";

function deliveryView(overrides: Partial<DeliveryView> = {}): DeliveryView {
  return {
    threadId: "thread-1",
    revisionNumber: 1,
    handoffDigest: "a".repeat(64),
    status: "awaiting_spec",
    codeDeliveryStatus: "awaiting_spec",
    applicable: true,
    stale: false,
    spec: null,
    specApproval: null,
    attempt: { current: 0, max: 3, running: false },
    candidate: null,
    candidates: [],
    checks: [],
    checkDecision: null,
    review: null,
    rework: null,
    error: "",
    events: [],
    stages: [],
    allowedActions: {
      proposeSpec: true,
      approveSpec: false,
      startCoding: false,
      review: false,
      rework: false,
      cancel: true,
      deploy: false,
      rollbackDeployment: false,
      decideAcceptance: false,
      archive: false,
      createPullRequest: false,
      refreshPullRequest: false,
      pause: false,
      resume: false,
    },
    createdAt: "2026-12-17T03:00:00.000Z",
    updatedAt: "2026-12-17T03:00:00.000Z",
    ...overrides,
  };
}

const specBody = {
  baseCommit: "b".repeat(40),
  acceptanceIds: ["AC-01"],
  writePaths: ["src"],
  requiredChecks: ["lint", "test", "build"],
  source: {
    kind: "repository" as const,
    provider: "github" as const,
    repositoryId: "repo-1",
  },
};

describe("AgentOpsController digital engineer delivery proxy", () => {
  let app: Awaited<ReturnType<TestingModule["createNestApplication"]>>;
  const view = deliveryView();
  const ragClient = {
    getProductionWorkflowDelivery: jest.fn(),
    proposeProductionWorkflowDeliverySpec: jest.fn(),
    approveProductionWorkflowDeliverySpec: jest.fn(),
    startProductionWorkflowDeliveryCoding: jest.fn(),
    cancelProductionWorkflowDeliveryCoding: jest.fn(),
    reviewProductionWorkflowDelivery: jest.fn(),
    reworkProductionWorkflowDelivery: jest.fn(),
  };
  const controller = new AgentOpsController(ragClient as never);

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AgentOpsController],
      providers: [{ provide: RagClientService, useValue: ragClient }],
    }).compile();
    app = module.createNestApplication();
    app.use((req, _res, next) => {
      (req as typeof req & { user: { userId: string } }).user = {
        userId: "admin-42",
      };
      next();
    });
    app.setGlobalPrefix("api");
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    const ok = (data: DeliveryView = view) => ({
      available: true,
      status: 200,
      data: { code: 200, message: "success", data },
    });
    ragClient.getProductionWorkflowDelivery.mockResolvedValue(ok());
    ragClient.proposeProductionWorkflowDeliverySpec.mockResolvedValue(ok());
    ragClient.approveProductionWorkflowDeliverySpec.mockResolvedValue(ok());
    ragClient.startProductionWorkflowDeliveryCoding.mockResolvedValue(ok());
    ragClient.cancelProductionWorkflowDeliveryCoding.mockResolvedValue(ok());
    ragClient.reviewProductionWorkflowDelivery.mockResolvedValue(ok());
    ragClient.reworkProductionWorkflowDelivery.mockResolvedValue(ok());
  });

  it("proxies GET delivery with the authenticated owner and unwraps the RAG envelope", async () => {
    const response = await request(app.getHttpServer())
      .get("/api/admin/agent-ops/workflows/thread-1/delivery")
      .expect(200);

    expect(ragClient.getProductionWorkflowDelivery).toHaveBeenCalledWith(
      "thread-1",
      "admin-42"
    );
    expect(response.body).toEqual(view);
  });

  it("exposes read/write permissions for every delivery route", () => {
    expect(
      Reflect.getMetadata(
        REQUIRE_PERMISSION_KEY,
        controller.getWorkflowDelivery
      )
    ).toEqual(["admin:qa-ops:read"]);
    for (const method of [
      controller.proposeWorkflowDeliverySpec,
      controller.approveWorkflowDeliverySpec,
      controller.startWorkflowDeliveryCoding,
      controller.cancelWorkflowDeliveryCoding,
      controller.reviewWorkflowDelivery,
      controller.reworkWorkflowDelivery,
    ]) {
      expect(Reflect.getMetadata(REQUIRE_PERMISSION_KEY, method)).toEqual([
        "admin:qa-ops:write",
      ]);
    }
  });

  it("forwards each write body to the contract path with the authenticated owner", async () => {
    await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/spec")
      .send(specBody)
      .expect(201);
    expect(
      ragClient.proposeProductionWorkflowDeliverySpec
    ).toHaveBeenCalledWith("thread-1", "admin-42", specBody);

    const approveBody = {
      digest: "c".repeat(64),
      decision: "approved",
      comment: "范围确认",
    };
    await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/spec/approve")
      .send(approveBody)
      .expect(201);
    expect(
      ragClient.approveProductionWorkflowDeliverySpec
    ).toHaveBeenCalledWith("thread-1", "admin-42", approveBody);

    const startBody = {
      specDigest: "c".repeat(64),
      requestId: "e1d5cd8e-61bd-4f5e-95ea-939ac49f72b9",
    };
    await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/coding/start")
      .send(startBody)
      .expect(201);
    expect(
      ragClient.startProductionWorkflowDeliveryCoding
    ).toHaveBeenCalledWith("thread-1", "admin-42", startBody);

    await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/coding/cancel")
      .send({ reason: "停止本次尝试" })
      .expect(201);
    expect(
      ragClient.cancelProductionWorkflowDeliveryCoding
    ).toHaveBeenCalledWith("thread-1", "admin-42", { reason: "停止本次尝试" });

    const reviewBody = {
      candidateDigest: "d".repeat(64),
      decision: "approved",
      comment: "检查与改动一致",
      reviewId: "e1d5cd8e-61bd-4f5e-95ea-939ac49f72b9",
    };
    await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/review")
      .send(reviewBody)
      .expect(201);
    expect(ragClient.reviewProductionWorkflowDelivery).toHaveBeenCalledWith(
      "thread-1",
      "admin-42",
      reviewBody
    );

    await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/rework")
      .send({ feedback: "补充边界测试" })
      .expect(201);
    expect(ragClient.reworkProductionWorkflowDelivery).toHaveBeenCalledWith(
      "thread-1",
      "admin-42",
      { feedback: "补充边界测试" }
    );
  });

  it("preserves upstream conflict and validation status codes with readable errors", async () => {
    ragClient.approveProductionWorkflowDeliverySpec.mockResolvedValueOnce({
      available: false,
      status: 409,
      data: null,
      error: "Spec 已过期，请刷新后重试",
    });
    const conflict = await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/spec/approve")
      .send({ digest: "c".repeat(64), decision: "approved" })
      .expect(409);
    expect(conflict.body.message).toBe("Spec 已过期，请刷新后重试");

    ragClient.proposeProductionWorkflowDeliverySpec.mockResolvedValueOnce({
      available: false,
      status: 400,
      data: null,
      error: "writePaths must contain relative paths",
    });
    const invalid = await request(app.getHttpServer())
      .post("/api/admin/agent-ops/workflows/thread-1/delivery/spec")
      .send({})
      .expect(400);
    expect(invalid.body.message).toBe("writePaths must contain relative paths");
  });

  it("returns 502 when the delivery service is unavailable or returns an invalid shape", async () => {
    ragClient.getProductionWorkflowDelivery.mockResolvedValueOnce({
      available: false,
      status: null,
      data: null,
      error: "connect ECONNREFUSED",
    });
    const unavailable = await request(app.getHttpServer())
      .get("/api/admin/agent-ops/workflows/thread-1/delivery")
      .expect(502);
    expect(unavailable.body.message).toBe("connect ECONNREFUSED");

    ragClient.getProductionWorkflowDelivery.mockResolvedValueOnce({
      available: true,
      status: 200,
      data: { code: 200, message: "success", data: { foo: "bar" } },
    });
    const malformed = await request(app.getHttpServer())
      .get("/api/admin/agent-ops/workflows/thread-1/delivery")
      .expect(502);
    expect(malformed.body.message).toContain("无效");
  });
});
