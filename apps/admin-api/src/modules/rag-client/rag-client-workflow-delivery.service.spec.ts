import type { ConfigService } from "@nestjs/config";
import { RagClientService } from "./rag-client.service";

describe("RagClientService production workflow delivery", () => {
	let service: RagClientService;

	beforeEach(() => {
		service = new RagClientService({
			get: jest.fn((key: string) => {
				if (key === "RAG_SERVICE_BASE_URL")
					return "http://localhost:3000/api/v1";
				if (key === "RAG_SERVICE_TIMEOUT_MS") return "5000";
				if (key === "RAG_SERVICE_TOKEN") return "test-token";
				return null;
			}),
		} as unknown as ConfigService);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it("reads delivery with the mapped owner, encoded thread, and workflow read budget", async () => {
		const getJsonSpy = jest
			.spyOn(service as any, "getJson")
			.mockResolvedValue({ available: true, status: 200, data: {} });
		const owner = (service as any).mapAdminUserId("42");

		await service.getProductionWorkflowDelivery("thread/../1", "42");

		expect(getJsonSpy).toHaveBeenCalledWith(
			`/rag/admin/agent-ops/workflows/thread%2F..%2F1/delivery?ownerUserId=${encodeURIComponent(owner)}`,
			12_000,
		);
	});

	it("proxies every delivery write to its contract path with body and workflow write budget", async () => {
		const postJsonSpy = jest
			.spyOn(service as any, "postJson")
			.mockResolvedValue({ available: true, status: 200, data: {} });
		const owner = (service as any).mapAdminUserId("42");

		await service.proposeProductionWorkflowDeliverySpec("thread-1", "42", {
			baseCommit: "base",
		});
		await service.approveProductionWorkflowDeliverySpec("thread-1", "42", {
			digest: "digest",
			decision: "approved",
		});
		await service.startProductionWorkflowDeliveryCoding("thread-1", "42", {
			specDigest: "digest",
		});
		await service.cancelProductionWorkflowDeliveryCoding("thread-1", "42", {
			reason: "stop",
		});
		await service.reviewProductionWorkflowDelivery("thread-1", "42", {
			candidateDigest: "candidate",
			decision: "rejected",
			comment: "补充检查",
		});
		await service.reworkProductionWorkflowDelivery("thread-1", "42", {
			feedback: "再次验证",
		});

		expect(postJsonSpy.mock.calls).toEqual([
			[
				`/rag/admin/agent-ops/workflows/thread-1/delivery/spec?ownerUserId=${encodeURIComponent(owner)}`,
				{ baseCommit: "base" },
				60_000,
			],
			[
				`/rag/admin/agent-ops/workflows/thread-1/delivery/spec/approve?ownerUserId=${encodeURIComponent(owner)}`,
				{ digest: "digest", decision: "approved" },
				60_000,
			],
			[
				`/rag/admin/agent-ops/workflows/thread-1/delivery/coding/start?ownerUserId=${encodeURIComponent(owner)}`,
				{ specDigest: "digest" },
				60_000,
			],
			[
				`/rag/admin/agent-ops/workflows/thread-1/delivery/coding/cancel?ownerUserId=${encodeURIComponent(owner)}`,
				{ reason: "stop" },
				60_000,
			],
			[
				`/rag/admin/agent-ops/workflows/thread-1/delivery/review?ownerUserId=${encodeURIComponent(owner)}`,
				{
					candidateDigest: "candidate",
					decision: "rejected",
					comment: "补充检查",
				},
				60_000,
			],
			[
				`/rag/admin/agent-ops/workflows/thread-1/delivery/rework?ownerUserId=${encodeURIComponent(owner)}`,
				{ feedback: "再次验证" },
				60_000,
			],
		]);
	});
});
