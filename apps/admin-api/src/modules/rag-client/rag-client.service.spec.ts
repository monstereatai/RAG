import { Test, TestingModule } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { RagClientService } from "./rag-client.service";
import { resolveRagServiceToken } from "./rag-service-token";

describe("RagClientService", () => {
	let service: RagClientService;

	beforeEach(async () => {
		const module: TestingModule = await Test.createTestingModule({
			providers: [
				RagClientService,
				{
					provide: ConfigService,
					useValue: {
						get: jest.fn((key: string) => {
							if (key === "RAG_SERVICE_BASE_URL")
								return "http://localhost:3000/api/v1";
							if (key === "RAG_SERVICE_TIMEOUT_MS") return "5000";
							if (key === "RAG_SERVICE_TOKEN") return "test-token";
							return null;
						}),
					},
				},
			],
		}).compile();

		service = module.get<RagClientService>(RagClientService);
	});

	it("should be defined", () => {
		expect(service).toBeDefined();
	});

	it("should return config", () => {
		const config = service.getConfig();
		expect(config.baseUrl).toBe("http://localhost:3000/api/v1");
		expect(config.timeoutMs).toBe(5000);
		expect(config.integration).toBe("http-api-contract");
	});

	it("proxies enterprise agent version history and rollback to the RAG registry", async () => {
		const getJsonSpy = jest
			.spyOn(service as any, "getJson")
			.mockResolvedValue({ available: true, status: 200, data: { items: [] } });
		const postJsonSpy = jest
			.spyOn(service as any, "postJson")
			.mockResolvedValue({ available: true, status: 200, data: {} });
		const patchJsonSpy = jest
			.spyOn(service as any, "patchJson")
			.mockResolvedValue({ available: true, status: 200, data: {} });
		const body = {
			version: 2,
			actorUserId: "admin-42",
			requestId: "request-rollback-1",
		};
		const createBody = {
			agentId: "custom.research-assistant",
			displayName: "Research assistant",
			actorUserId: "admin-42",
			requestId: "request-create-1",
		};

		await service.createEnterpriseAgent(createBody, "tenant-a");
		await service.listEnterpriseAgentVersions("digital.generic.assistant", {
			tenantId: "tenant-a",
			limit: 100,
		});
		await service.rollbackEnterpriseAgentVersion(
			"digital.generic.assistant",
			body,
			"tenant-a",
		);
		await service.listEnterpriseAgentProjectBindings(
			"digital.generic.assistant",
			"tenant-a",
		);
		await service.listEnterpriseAgentAccess("private.finance", {
			tenantId: "tenant-a",
			q: "finance",
			cursor: "user-0",
			limit: 25,
		});
		await service.setEnterpriseAgentProjectBinding(
			"digital.generic.assistant",
			"project-a",
			{
				enabled: true,
				actorUserId: "admin-42",
				requestId: "req-project-bind-1",
			},
			"tenant-a",
		);
		await service.setEnterpriseAgentUserAccess(
			"private.finance",
			"employee-1",
			{
				granted: true,
				actorUserId: "admin-42",
				requestId: "req-access-1",
			},
			"tenant-a",
		);

		expect(getJsonSpy).toHaveBeenCalledWith(
			"/rag/admin/enterprise-agents/digital.generic.assistant/versions?tenantId=tenant-a&limit=100",
		);
		expect(postJsonSpy).toHaveBeenNthCalledWith(
			1,
			"/rag/admin/enterprise-agents?tenantId=tenant-a",
			createBody,
		);
		expect(postJsonSpy).toHaveBeenNthCalledWith(
			2,
			"/rag/admin/enterprise-agents/digital.generic.assistant/rollback?tenantId=tenant-a",
			body,
		);
		expect(getJsonSpy).toHaveBeenCalledWith(
			"/rag/admin/enterprise-agents/digital.generic.assistant/project-bindings?tenantId=tenant-a",
		);
		expect(getJsonSpy).toHaveBeenCalledWith(
			"/rag/admin/enterprise-agents/private.finance/access?tenantId=tenant-a&q=finance&cursor=user-0&limit=25",
		);
		expect(patchJsonSpy).toHaveBeenCalledWith(
			"/rag/admin/enterprise-agents/digital.generic.assistant/project-bindings/project-a?tenantId=tenant-a",
			{
				enabled: true,
				actorUserId: "admin-42",
				requestId: "req-project-bind-1",
			},
		);
		expect(patchJsonSpy).toHaveBeenCalledWith(
			"/rag/admin/enterprise-agents/private.finance/access/employee-1?tenantId=tenant-a",
			{
				granted: true,
				actorUserId: "admin-42",
				requestId: "req-access-1",
			},
		);
		getJsonSpy.mockRestore();
		postJsonSpy.mockRestore();
		patchJsonSpy.mockRestore();
	});

	it("gives production workflow creation enough time for RAG startup", async () => {
		const requestSpy = jest
			.spyOn(service as any, "request")
			.mockResolvedValue({ available: true, status: 201, data: {} });
		const body = {
			requestId: "request-1",
			brief: "Create a registration form",
		};

		await service.startProductionWorkflow("42", body);

		expect(requestSpy.mock.calls[0][0]).toContain(
			"/rag/admin/agent-ops/workflows",
		);
		expect(requestSpy.mock.calls[0][1]).toMatchObject({
			method: "POST",
			body: JSON.stringify(body),
		});
		expect(requestSpy.mock.calls[0][3]).toBe(60_000);
		requestSpy.mockRestore();
	});

	it("gives workspace coding-task resume a 12-second RAG budget", async () => {
		const requestSpy = jest
			.spyOn(service as any, "request")
			.mockResolvedValue({ available: true, status: 200, data: {} });

		await service.resumeProductionWorkflowWorkspaceCodingTask(
			"thread-1",
			"task-1",
			"42",
			undefined,
		);

		expect(requestSpy.mock.calls[0][0]).toContain(
			"/coding-tasks/task-1/resume",
		);
		expect(requestSpy.mock.calls[0][3]).toBe(12_000);
		requestSpy.mockRestore();
	});

	it("gives production workflow, task, and event reads a 12-second RAG budget", async () => {
		const getJsonSpy = jest
			.spyOn(service as any, "getJson")
			.mockResolvedValue({ available: true, status: 200, data: [] });

		await service.listProductionWorkflows("42");
		await service.getProductionWorkflow("thread-1", "42");
		await service.getProductionWorkflowCodingContext("thread-1", "42");
		await service.getProductionWorkflowArtifacts("thread-1", "42");
		await service.listAgentTasks("thread-1", "42");
		await service.listRuntimeEvents("thread-1");
		await service.getRuntimeEventMetrics("thread-1");

		expect(getJsonSpy.mock.calls).toHaveLength(7);
		for (const [path, timeoutMs] of getJsonSpy.mock.calls) {
			expect(path).toContain("/rag/admin/agent-ops/");
			expect(timeoutMs).toBe(12_000);
		}
		getJsonSpy.mockRestore();
	});

	it("forwards opaque task cursors and page limits with the mapped owner identity", async () => {
		const getJsonSpy = jest
			.spyOn(service as any, "getJson")
			.mockResolvedValue({ available: true, status: 200, data: { items: [] } });

		await service.listAgentTasks(undefined, "42", "cursor+/=", "25");

		const mappedUserId = (service as any).mapAdminUserId("42");
		const [path, timeoutMs] = getJsonSpy.mock.calls[0] as [string, number];
		expect(path).toContain("/rag/admin/agent-ops/tasks?");
		expect(path).toContain(`ownerUserId=${encodeURIComponent(mappedUserId)}`);
		expect(path).toContain("cursor=cursor%2B%2F%3D");
		expect(path).toContain("limit=25");
		expect(timeoutMs).toBe(12_000);
		getJsonSpy.mockRestore();
	});

	it("forwards a task search query with the mapped owner identity", async () => {
		const getJsonSpy = jest
			.spyOn(service as any, "getJson")
			.mockResolvedValue({ available: true, status: 200, data: { items: [] } });

		await service.listAgentTasks(
			undefined,
			"42",
			undefined,
			"25",
			"design review",
		);

		const mappedUserId = (service as any).mapAdminUserId("42");
		const [path] = getJsonSpy.mock.calls[0] as [string];
		expect(path).toContain(`ownerUserId=${encodeURIComponent(mappedUserId)}`);
		expect(path).toContain("q=design+review");
		expect(path).toContain("limit=25");
		getJsonSpy.mockRestore();
	});

	it("forwards bounded conversation search with the mapped Admin owner", async () => {
		const getJsonSpy = jest
			.spyOn(service as any, "getJson")
			.mockResolvedValue({ available: true, status: 200, data: [] });

		await service.searchConversationMessages("42", "risk & safety", 50);

		const mappedUserId = (service as any).mapAdminUserId("42");
		expect(getJsonSpy).toHaveBeenCalledWith(
			`/rag/admin/conversations/messages/search?userId=${encodeURIComponent(mappedUserId)}&q=risk+%26+safety&limit=50`,
			expect.any(Number),
		);
		getJsonSpy.mockRestore();
	});

	it("forwards conversation rename as a PATCH scoped to the mapped owner", async () => {
		const patchJsonSpy = jest
			.spyOn(service as any, "patchJson")
			.mockResolvedValue({ available: true, status: 200, data: {} });

		await service.renameConversation("thread/a", "42", "Renamed");

		const mappedUserId = (service as any).mapAdminUserId("42");
		expect(patchJsonSpy).toHaveBeenCalledWith(
			`/rag/admin/conversations/thread%2Fa/title?userId=${encodeURIComponent(mappedUserId)}`,
			{ title: "Renamed" },
		);
		patchJsonSpy.mockRestore();
	});

	describe("HTTP request", () => {
		let mockFetch: jest.Mock;

		beforeEach(() => {
			mockFetch = jest.fn();
			global.fetch = mockFetch;
		});

		it("should call fetch with Authorization header", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ code: 200, data: { test: true } }),
			});

			const result = await service.getCapabilities();

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/capabilities",
				expect.objectContaining({
					method: "GET",
					headers: expect.objectContaining({
						Authorization: "Bearer test-token",
					}),
				}),
			);

			expect(result.available).toBe(true);
			expect(result.status).toBe(200);
		});

		it("uses the caller-derived identity for image search and authenticated image reads", async () => {
			mockFetch.mockResolvedValue(
				new Response(JSON.stringify({ code: 200, data: { results: [] } }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);

			await service.searchImages("user-1", "tenant-a", "editor", "chart", 12);
			const imageResponse = new Response(Buffer.from("png-data"), {
				status: 200,
				headers: { "content-type": "image/png" },
			});
			mockFetch.mockResolvedValueOnce(imageResponse);
			await service.getImageAsset(
				"user-1",
				"tenant-a",
				"editor",
				"doc-1",
				"documents/owner-1/doc-1/images/page-1.png",
			);

			expect(mockFetch).toHaveBeenNthCalledWith(
				1,
				"http://localhost:3000/api/v1/rag/admin/images/search?userId=user-1&tenantId=tenant-a&role=editor&q=chart&limit=12",
				expect.objectContaining({
					method: "GET",
					headers: expect.objectContaining({
						Authorization: "Bearer test-token",
					}),
				}),
			);
			expect(mockFetch).toHaveBeenNthCalledWith(
				2,
				"http://localhost:3000/api/v1/rag/admin/images/asset?userId=user-1&tenantId=tenant-a&role=editor&docId=doc-1&key=documents%2Fowner-1%2Fdoc-1%2Fimages%2Fpage-1.png",
				expect.objectContaining({
					method: "GET",
					headers: expect.objectContaining({
						Authorization: "Bearer test-token",
					}),
				}),
			);
		});

		it("uses the workflow workspace contract with mapped owner and tenant scope", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ data: { ticket: "t".repeat(40) } }),
				headers: new Headers({ "content-type": "application/zip" }),
			});

			await service.getProductionWorkflowWorkspace(
				"thread-1",
				"42",
				"tenant-a",
			);
			await service.startProductionWorkflowWorkspace(
				"thread-1",
				"42",
				"tenant-a",
				{
					artifactId: "artifact-1",
				},
			);
			await service.runProductionWorkflowWorkspaceAgent(
				"thread-1",
				"42",
				"tenant-a",
				{
					artifactId: "artifact-1",
					instruction: "add a filter",
				},
			);
			await service.runProductionWorkflowWorkspaceCommand(
				"thread-1",
				"42",
				"tenant-a",
				{
					command: "npm test",
				},
			);
			await service.startProductionWorkflowWorkspaceDevServer(
				"thread-1",
				"42",
				"tenant-a",
				{ port: 5173 },
			);
			await service.stopProductionWorkflowWorkspaceDevServer(
				"thread-1",
				"42",
				"tenant-a",
			);
			await service.createProductionWorkflowWorkspacePreviewTicket(
				"thread-1",
				"42",
				"tenant-a",
				{ port: 5173 },
			);
			await service.proxyProductionWorkflowWorkspacePreview(
				"t".repeat(40),
				"thread-1",
				{
					method: "GET",
					path: "assets/main.js",
					query: "v=1&label=hello+world",
					headers: { accept: "text/javascript" },
				},
			);
			await service.exportProductionWorkflowWorkspace(
				"thread-1",
				"42",
				"tenant-a",
			);
			await service.deleteProductionWorkflowWorkspace(
				"thread-1",
				"42",
				"tenant-a",
				{ confirmDiscard: true },
			);

			const calls = mockFetch.mock.calls;
			expect(calls).toHaveLength(10);
			for (const [url, init] of calls.slice(0, 7).concat(calls.slice(8))) {
				expect(url).toMatch(
					/ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a/,
				);
				expect((init as RequestInit).headers).toEqual(
					expect.objectContaining({ Authorization: "Bearer test-token" }),
				);
			}
			expect(calls.map(([url]) => String(url))).toEqual([
				expect.stringMatching(
					/\/workspace\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\/start\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\/agent\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\/command\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\/dev-server\/start\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\/dev-server\/stop\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\/preview-ticket\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				"http://localhost:3000/api/v1/rag/admin/agent-ops/workflows/thread-1/workspace/preview/" +
					"tttttttttttttttttttttttttttttttttttttttt/assets/main.js?v=1&label=hello+world",
				expect.stringMatching(
					/\/workspace\/export\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.stringMatching(
					/\/workspace\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
			]);
			expect((calls[1][1] as RequestInit).body).toBe(
				JSON.stringify({ artifactId: "artifact-1" }),
			);
			expect((calls[2][1] as RequestInit).body).toBe(
				JSON.stringify({
					artifactId: "artifact-1",
					instruction: "add a filter",
				}),
			);
			expect((calls[3][1] as RequestInit).body).toBe(
				JSON.stringify({ command: "npm test" }),
			);
			expect((calls[7][1] as RequestInit).headers).toEqual(
				expect.objectContaining({
					Authorization: "Bearer test-token",
					accept: "text/javascript",
				}),
			);
			expect((calls[8][1] as RequestInit).method).toBe("POST");
			expect((calls[8][1] as RequestInit).headers).toEqual(
				expect.objectContaining({ "content-type": "application/json" }),
			);
			expect((calls[8][1] as RequestInit).body).toBe(JSON.stringify({}));
			expect((calls[9][1] as RequestInit).method).toBe("DELETE");
			expect((calls[9][1] as RequestInit).body).toBe(
				JSON.stringify({ confirmDiscard: true }),
			);
		});

		it("proxies Git provider discovery and selected repository startup", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ code: 200, data: [] }),
			});

			await service.getProductionGitProviders();
			await service.getProductionGitRepositories("github");
			await service.startProductionWorkflowWorkspace(
				"thread-1",
				"42",
				"tenant-a",
				{
					artifactId: "artifact-1",
					provider: "github",
					repositoryId: "repo-42",
				},
			);

			const calls = mockFetch.mock.calls;
			expect(calls[0][0]).toBe(
				"http://localhost:3000/api/v1/rag/admin/agent-ops/git/providers",
			);
			expect(calls[1][0]).toBe(
				"http://localhost:3000/api/v1/rag/admin/agent-ops/git/repositories?provider=github",
			);
			expect(String(calls[2][0])).toMatch(
				/\/workflows\/thread-1\/workspace\/start\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
			);
			expect((calls[2][1] as RequestInit).body).toBe(
				JSON.stringify({
					artifactId: "artifact-1",
					provider: "github",
					repositoryId: "repo-42",
				}),
			);
			for (const [, init] of calls) {
				expect((init as RequestInit).headers).toEqual(
					expect.objectContaining({ Authorization: "Bearer test-token" }),
				);
			}
		});

		it("proxies confirmed workspace branch pushes with owner and tenant scope", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ code: 200, data: { pushed: true } }),
			});

			await service.pushProductionWorkflowWorkspaceBranch(
				"thread-1",
				"42",
				"tenant-a",
				{ confirmPush: true, includeWorkingChanges: true },
			);

			expect(mockFetch).toHaveBeenCalledWith(
				expect.stringMatching(
					/\/rag\/admin\/agent-ops\/workflows\/thread-1\/workspace\/push\?ownerUserId=admin%3A[a-f0-9]{58}&tenantId=tenant-a$/,
				),
				expect.objectContaining({
					method: "POST",
					body: JSON.stringify({
						confirmPush: true,
						includeWorkingChanges: true,
					}),
				}),
			);
		});

		it("keeps workflow loop and command client timeouts within their execution budgets", async () => {
			const requestSpy = jest
				.spyOn(service as any, "request")
				.mockResolvedValue({ available: true, status: 200, data: {} });
			const rawRequestSpy = jest
				.spyOn(service as any, "requestRaw")
				.mockResolvedValue(new Response("preview", { status: 200 }));

			await service.runProductionWorkflowWorkspaceAgent(
				"thread-1",
				"42",
				"tenant-a",
				{
					artifactId: "artifact-1",
					instruction: "install dependencies and run tests",
				},
			);
			await service.runProductionWorkflowWorkspaceCommand(
				"thread-1",
				"42",
				"tenant-a",
				{
					command: "npm test",
				},
			);
			await service.createProductionWorkflowWorkspacePreviewTicket(
				"thread-1",
				"42",
				"tenant-a",
				{ port: 5173 },
			);
			await service.proxyProductionWorkflowWorkspacePreview(
				"t".repeat(40),
				"thread-1",
				{
					method: "GET",
					path: "assets/main.js",
					query: "",
					headers: { accept: "text/javascript" },
				},
			);
			await service.exportProductionWorkflowWorkspace(
				"thread-1",
				"42",
				"tenant-a",
			);

			expect(requestSpy).toHaveBeenNthCalledWith(
				1,
				expect.stringMatching(/\/workspace\/agent\?.*tenantId=tenant-a$/),
				expect.objectContaining({ method: "POST" }),
				true,
				530_000,
			);
			expect(requestSpy).toHaveBeenNthCalledWith(
				2,
				expect.stringMatching(/\/workspace\/command\?.*tenantId=tenant-a$/),
				expect.objectContaining({ method: "POST" }),
				true,
				270_000,
			);
			expect(requestSpy).toHaveBeenNthCalledWith(
				3,
				expect.stringMatching(
					/\/workspace\/preview-ticket\?.*tenantId=tenant-a$/,
				),
				expect.objectContaining({
					method: "POST",
					body: JSON.stringify({ port: 5173 }),
				}),
				true,
				30_000,
			);
			expect(rawRequestSpy).toHaveBeenCalledWith(
				expect.stringContaining("/workspace/preview/"),
				true,
				{ accept: "text/javascript" },
				"GET",
				undefined,
				90_000,
			);
			expect(requestSpy).toHaveBeenNthCalledWith(
				4,
				expect.stringMatching(/\/workspace\/export\?.*tenantId=tenant-a$/),
				expect.objectContaining({ method: "POST", body: JSON.stringify({}) }),
				true,
				180_000,
			);
		});

		it("keeps a caller cancellation signal attached through the preview response body", async () => {
			mockFetch.mockResolvedValue(new Response("preview", { status: 200 }));
			const signal = new AbortController().signal;

			await (service as any).requestRaw(
				"/rag/admin/agent-ops/workflows/thread-1/workspace/preview/ticket",
				true,
				{ accept: "text/html" },
				"GET",
				undefined,
				90_000,
				signal,
			);

			expect(mockFetch).toHaveBeenCalledWith(
				expect.stringContaining("/workspace/preview/ticket"),
				expect.objectContaining({ signal }),
			);
		});

		it("forwards image search uploads with the internal token and caller scope", async () => {
			mockFetch.mockResolvedValue(
				new Response(JSON.stringify({ code: 200, data: { results: [] } }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
			const file = {
				buffer: Buffer.from("image-bytes"),
				mimetype: "image/png",
				originalname: "query.png",
			} as Express.Multer.File;

			await service.searchImagesByImage(
				"user-1",
				"tenant-a",
				"editor",
				file,
				12,
			);

			const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
			expect(url).toBe("http://localhost:3000/api/v1/rag/admin/images/search");
			expect(init.method).toBe("POST");
			expect(init.headers).toEqual(
				expect.objectContaining({ Authorization: "Bearer test-token" }),
			);
			expect((init.body as FormData).get("userId")).toBe("user-1");
			expect((init.body as FormData).get("tenantId")).toBe("tenant-a");
			expect((init.body as FormData).get("role")).toBe("editor");
			expect((init.body as FormData).get("limit")).toBe("12");
			expect((init.body as FormData).get("file")).toMatchObject({
				name: "query.png",
				type: "image/png",
			});
		});

		it("maps numeric admin IDs before forwarding document uploads", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 202,
				text: async () => JSON.stringify({ data: { taskId: "task-1" } }),
			});
			const file = {
				buffer: Buffer.from("pdf-bytes"),
				mimetype: "application/pdf",
				originalname: "sample.pdf",
			} as Express.Multer.File;

			await service.uploadDocument(file, { ownerUserId: 1 });

			const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
			expect(url).toBe(
				"http://localhost:3000/api/v1/rag/admin/documents/upload",
			);
			expect((init.body as FormData).get("ownerUserId")).toBe(
				"admin:481d475cf7936970fbcf9ccba276189a8f488961d4caa7a07274ebc154",
			);
		});

		it("uses the internal admin contract for queue status and guarded repair actions", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({ code: 200, data: { available: true } }),
			});

			await service.getDocumentQueueStatus();
			await service.getPendingDocumentTasks(25);
			await service.cancelQueuedDocumentTask("task/id");
			await service.getIndexRepairQueueStatus();
			await service.getFailedIndexRepairs(25);
			await service.retryIndexRepair("repair/id");
			await service.getIndexReconcilerStatus();
			await service.runIndexReconciler();

			const calls = mockFetch.mock.calls;
			expect(calls.map(([url]) => url)).toEqual([
				"http://localhost:3000/api/v1/rag/admin/documents/queue/status",
				"http://localhost:3000/api/v1/rag/admin/documents/tasks/pending?limit=25",
				"http://localhost:3000/api/v1/rag/admin/documents/tasks/task%2Fid/cancel",
				"http://localhost:3000/api/v1/rag/admin/documents/index-repair/status",
				"http://localhost:3000/api/v1/rag/admin/documents/index-repair/failed?limit=25",
				"http://localhost:3000/api/v1/rag/admin/documents/index-repair/repair%2Fid/retry",
				"http://localhost:3000/api/v1/rag/admin/documents/index-reconciler/status",
				"http://localhost:3000/api/v1/rag/admin/documents/index-reconciler/run",
			]);
			for (const [, init] of calls) {
				expect((init as RequestInit).headers).toEqual(
					expect.objectContaining({ Authorization: "Bearer test-token" }),
				);
			}
			expect((calls[2][1] as RequestInit).method).toBe("POST");
			expect((calls[5][1] as RequestInit).method).toBe("POST");
			expect((calls[7][1] as RequestInit).method).toBe("POST");
		});

		it("uses the internal Feishu Wiki admin contract without forwarding browser credentials", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({ code: 200, data: { status: "completed" } }),
			});

			await service.syncFeishuWiki("admin-1", "spc-123", true);
			await service.getFeishuWikiStatus("admin-1", "spc-123");

			expect(mockFetch).toHaveBeenNthCalledWith(
				1,
				"http://localhost:3000/api/v1/rag/admin/integrations/feishu/wiki/sync?ownerUserId=admin-1",
				expect.objectContaining({
					method: "POST",
					headers: expect.objectContaining({
						Authorization: "Bearer test-token",
						"content-type": "application/json",
					}),
					body: JSON.stringify({ spaceId: "spc-123", shareWithinTenant: true }),
				}),
			);
			expect(mockFetch).toHaveBeenNthCalledWith(
				2,
				"http://localhost:3000/api/v1/rag/admin/integrations/feishu/wiki/status?ownerUserId=admin-1&spaceId=spc-123",
				expect.objectContaining({ method: "GET" }),
			);
			expect((mockFetch.mock.calls[1][1] as RequestInit).headers).toEqual(
				expect.objectContaining({ Authorization: "Bearer test-token" }),
			);
		});

		it("requests an internal speech ticket using the trusted service token and verified owner context", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ data: { ticket: "speech-ticket" } }),
			});

			await service.issueSpeechTicket("owner-1", "user");

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/auth/internal/speech-ticket",
				expect.objectContaining({
					method: "POST",
					headers: expect.objectContaining({
						Authorization: "Bearer test-token",
						"content-type": "application/json",
					}),
					body: JSON.stringify({
						ownerUserId: "owner-1",
						ownerRole: "user",
					}),
				}),
			);
		});

		it("should handle 401 error", async () => {
			mockFetch.mockResolvedValue({
				ok: false,
				status: 401,
				text: async () =>
					JSON.stringify({ code: 401, message: "unauthorized" }),
			});

			const result = await service.getCapabilities();

			expect(result.available).toBe(false);
			expect(result.status).toBe(401);
			expect(result.error).toBeDefined();
		});

		it("should handle timeout", async () => {
			mockFetch.mockImplementation(
				() =>
					new Promise((_, reject) => {
						const error = new Error("The operation was aborted");
						error.name = "AbortError";
						setTimeout(() => reject(error), 100);
					}),
			);

			const result = await service.getCapabilities();

			expect(result.available).toBe(false);
			expect(result.error).toContain("abort");
		});

		it("should call search popular queries", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: {
							available: true,
							data: [{ query: "test", count: 5 }],
						},
					}),
			});

			const result = await service.getSearchPopularQueries();

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/search/queries/popular",
				expect.objectContaining({
					method: "GET",
					headers: expect.objectContaining({
						Authorization: "Bearer test-token",
					}),
				}),
			);

			expect(result.available).toBe(true);
		});

		it("should call qa negative feedback", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: { available: true, data: [] },
					}),
			});

			const result = await service.getQaNegativeFeedback();

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/qa/negative-feedback",
				expect.any(Object),
			);

			expect(result.available).toBe(true);
		});

		it("should call role presets catalog", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: {
							defaultRolePresetId: "business-owner",
							roles: [{ id: "business-owner", name: "业务负责人" }],
						},
					}),
			});

			const result = await service.getRolePresets();

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/role-presets",
				expect.any(Object),
			);
			expect(result.available).toBe(true);
		});

		it("should call AG-UI admin stream with service token", async () => {
			const controller = new AbortController();
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				body: {},
			});

			await service.streamAgui(
				{
					query: "测试 AG-UI",
					mode: "agentic",
					userId: "admin-user",
					rolePresetId: "product-manager",
				},
				controller.signal,
			);

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/agui/admin/stream?query=%E6%B5%8B%E8%AF%95+AG-UI&mode=agentic&model=qwen&userId=admin-user&rolePresetId=product-manager",
				expect.objectContaining({
					headers: {
						Authorization: "Bearer test-token",
					},
					signal: controller.signal,
				}),
			);
		});

		it("defaults AG-UI admin stream mode to auto and forwards trace identifiers", async () => {
			const controller = new AbortController();
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				body: {},
			});

			await service.streamAgui(
				{ query: "默认路由", userId: "admin-user" },
				controller.signal,
				"00-trace-span-01",
				"request-1",
			);

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/agui/admin/stream?query=%E9%BB%98%E8%AE%A4%E8%B7%AF%E7%94%B1&mode=auto&model=qwen&userId=admin-user",
				expect.objectContaining({
					headers: {
						Authorization: "Bearer test-token",
						traceparent: "00-trace-span-01",
						"x-request-id": "request-1",
					},
					signal: controller.signal,
				}),
			);
		});

		it("should call graph schema", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: { available: true, nodeCount: 0 },
					}),
			});

			const result = await service.getGraphSchema();

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/graph/schema",
				expect.any(Object),
			);

			expect(result.available).toBe(true);
		});

		it("should call documents list", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: { documents: [], total: 0 },
					}),
			});

			const result = await service.getDocuments({ page: 1, pageSize: 20 });

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/documents?page=1&pageSize=20",
				expect.any(Object),
			);

			expect(result.available).toBe(true);
		});

		it("should call download document", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: { filename: "test.pdf" },
					}),
			});

			const result = await service.downloadDocument("doc-123");

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/documents/doc-123/download",
				expect.any(Object),
			);

			expect(result.available).toBe(true);
		});

		// ─── Error / Edge Case Tests ─────────────────────────────

		it("should handle malformed JSON from rag backend", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => "not-json",
			});

			const result = await service.getCapabilities();
			expect(result.available).toBe(false);
			expect(result.error).toContain("not valid JSON");
		});

		it("should handle network failure gracefully", async () => {
			mockFetch.mockRejectedValue(new TypeError("fetch failed"));

			const result = await service.getCapabilities();
			expect(result.available).toBe(false);
			expect(result.status).toBe(null);
			expect(result.error).toContain("fetch failed");
		});

		it("should handle 503 from rag-backend", async () => {
			mockFetch.mockResolvedValue({
				ok: false,
				status: 503,
				text: async () => JSON.stringify({ message: "Service Unavailable" }),
			});

			const result = await service.getCapabilities();
			expect(result.available).toBe(false);
			expect(result.status).toBe(503);
		});

		// ─── Document Actions ────────────────────────────────────

		it("should call reindex document", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({ code: 200, data: { success: true } }),
			});

			const result = await service.reindexDocument("doc-456");

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/documents/doc-456/reindex",
				expect.objectContaining({ method: "POST" }),
			);
			expect(result.available).toBe(true);
		});

		it("should call delete document", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({ code: 200, data: { success: true } }),
			});

			const result = await service.deleteDocument("doc-789");

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/documents/doc-789",
				expect.objectContaining({ method: "DELETE" }),
			);
			expect(result.available).toBe(true);
		});

		it("should call archive document", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({ code: 200, data: { archived: true } }),
			});

			const result = await service.archiveDocument("doc-111");
			expect(result.available).toBe(true);
		});

		it("should call batch document operation", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () => JSON.stringify({ code: 200, data: { processed: 3 } }),
			});

			const result = await service.batchDocumentOperation({
				ids: ["1", "2", "3"],
				action: "delete",
			});
			expect(result.available).toBe(true);
		});

		// ─── Evaluation ──────────────────────────────────────────

		it("should call run evaluation", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: { runId: "eval-1", status: "running" },
					}),
			});

			const result = await service.runEvaluation({
				dataset: "ds-1",
				mode: "offline" as any,
			});

			expect(mockFetch).toHaveBeenCalledWith(
				"http://localhost:3000/api/v1/rag/admin/evaluations/run",
				expect.objectContaining({
					method: "POST",
					body: expect.stringContaining("dataset"),
				}),
			);
			expect(result.available).toBe(true);
		});

		// ─── Graph Ops - disabled state ──────────────────────────

		it("should handle graph disabled (503) for entities", async () => {
			mockFetch.mockResolvedValue({
				ok: false,
				status: 503,
				text: async () => JSON.stringify({ message: "GraphRAG is disabled" }),
			});

			const result = await service.getGraphEntities();
			expect(result.available).toBe(false);
			expect(result.error).toContain("disabled");
		});

		it("should handle graph empty state", async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				status: 200,
				text: async () =>
					JSON.stringify({
						code: 200,
						data: { available: true, nodeCount: 0, data: [] },
					}),
			});

			const result = await service.getGraphSchema();
			expect(result.available).toBe(true);
			// The raw response body is wrapped in { code, data }
			expect(result.data).toHaveProperty("code");
		});

		// ─── Timeout/Abort ───────────────────────────────────────

		it("should handle AbortError for evaluations timeout", async () => {
			mockFetch.mockImplementation(
				() =>
					new Promise((_, reject) => {
						const error = new Error("The operation was aborted");
						error.name = "AbortError";
						reject(error);
					}),
			);

			const result = await service.getEvaluations();
			expect(result.available).toBe(false);
			expect(result.data).toBeNull();
		});
	});
});

describe("resolveRagServiceToken", () => {
	const originalNodeEnv = process.env.NODE_ENV;
	const originalToken = process.env.RAG_SERVICE_TOKEN;

	afterEach(() => {
		if (originalNodeEnv === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = originalNodeEnv;
		}
		if (originalToken === undefined) {
			delete process.env.RAG_SERVICE_TOKEN;
		} else {
			process.env.RAG_SERVICE_TOKEN = originalToken;
		}
	});

	it("uses configured service token first", () => {
		const config = {
			get: jest.fn((key: string) =>
				key === "RAG_SERVICE_TOKEN" ? " configured-token " : undefined,
			),
		} as unknown as ConfigService;

		expect(resolveRagServiceToken(config)).toBe("configured-token");
	});

	it("uses local dev token outside production when token is missing", () => {
		delete process.env.RAG_SERVICE_TOKEN;
		process.env.NODE_ENV = "development";
		const config = {
			get: jest.fn(() => undefined),
		} as unknown as ConfigService;

		expect(resolveRagServiceToken(config)).toBe("local-rag-service-token");
	});

	it("fails fast in production when token is missing", () => {
		delete process.env.RAG_SERVICE_TOKEN;
		process.env.NODE_ENV = "production";
		const config = {
			get: jest.fn(() => undefined),
		} as unknown as ConfigService;

		expect(() => resolveRagServiceToken(config)).toThrow(
			"RAG_SERVICE_TOKEN is required when NODE_ENV=production",
		);
	});
});
