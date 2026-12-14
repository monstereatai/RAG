import {
	ConflictException,
	BadRequestException,
	ForbiddenException,
	NotFoundException,
} from "@nestjs/common";
import {
	BusinessProjectMembers,
	BusinessProjects,
} from "../../providers/db/entities/enterprise-collaboration.entity";
import { EnterpriseAgentRegistry } from "./enterprise-agent.registry";
import { createEnterpriseAgentRegistryDataSource } from "./enterprise-agent-registry.test-support";
import type { DataSource } from "typeorm";

describe("EnterpriseAgentRegistry durable storage (D01–D05)", () => {
	let db: DataSource;
	let registry: EnterpriseAgentRegistry;
	const tenantId = "t-demo";
	const userId = "u-1";

	beforeEach(() => {
		db = createEnterpriseAgentRegistryDataSource();
		registry = new EnterpriseAgentRegistry(db);
	});

	it("seeds one tenant-scoped definition and published version set on first access", async () => {
		await registry.ensureTenant(tenantId);
		const list = await registry.listDefinitions(tenantId, {
			enabledOnly: true,
		});
		expect(list.map((item) => item.agentId)).toEqual(
			expect.arrayContaining([
				"digital.generic.assistant",
				"ecommerce-operator",
				"project-data-analyst",
				"digital.ops.sre",
				"digital.prod_dev.coordinator",
			]),
		);
		expect(
			await registry.getPublishedVersion(tenantId, "ecommerce-operator"),
		).toMatchObject({ published: true, version: 1 });
		const otherTenant = await registry.listDefinitions("other-tenant");
		expect(otherTenant).toHaveLength(5);
		expect(otherTenant[0]?.tenantId).toBe("other-tenant");
		expect(
			await registry.listAuditEvents({
				tenantId,
				agentId: "ecommerce-operator",
			}),
		).toHaveLength(1);
		expect(
			await new EnterpriseAgentRegistry(db).getPublishedVersion(
				tenantId,
				"ecommerce-operator",
			),
		).toMatchObject({ version: 1 });
	});

	it("publishes immutable versions atomically and rejects duplicate or stale versions", async () => {
		const v1 = await registry.getPublishedVersion(
			tenantId,
			"project-data-analyst",
		);
		const toolRefs = ["analytics.query"];
		const v2 = await registry.publishVersion(
			{
				tenantId,
				agentId: "project-data-analyst",
				version: 2,
				promptRef: "analytics-agent-v2",
				modelRef: "qwen-plus",
				runtimeRef: "agent-core",
				skillRefs: ["text2sql"],
				knowledgeBaseRefs: ["project.analytics"],
				toolRefs,
				approvalPolicyRef: "strict",
				budgetPolicyRef: "tenant-quota",
				evalSuiteRef: "analytics-eval",
			},
			{ actorUserId: "admin-1", requestId: "req-publish-1" },
		);
		expect(v2.published).toBe(true);
		expect(
			(await registry.getDefinition(tenantId, "project-data-analyst"))
				.currentVersion,
		).toBe(2);
		expect(v1.promptRef).toBe("analytics-agent");

		toolRefs.push("unreviewed.tool");
		v2.toolRefs.push("mutated.after.publish");
		expect(
			(await registry.getPublishedVersion(tenantId, "project-data-analyst"))
				.toolRefs,
		).toEqual(["analytics.query"]);
		expect(
			await registry.listAuditEvents({
				tenantId,
				agentId: "project-data-analyst",
			}),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.version_published",
					actorUserId: "admin-1",
					requestId: "req-publish-1",
					version: 2,
				}),
			]),
		);
		await expect(
			registry.publishVersion({
				tenantId,
				agentId: "project-data-analyst",
				version: 2,
				skillRefs: [],
				knowledgeBaseRefs: [],
				toolRefs: [],
			}),
		).rejects.toBeInstanceOf(ConflictException);
		await expect(
			registry.publishVersion({
				tenantId,
				agentId: "project-data-analyst",
				version: 1,
				skillRefs: [],
				knowledgeBaseRefs: [],
				toolRefs: [],
			}),
		).rejects.toBeInstanceOf(ConflictException);
	});

	it("serializes concurrent publication and advances only one current version", async () => {
		const config = {
			tenantId,
			agentId: "ecommerce-operator",
			version: 2,
			skillRefs: [],
			knowledgeBaseRefs: [],
			toolRefs: [],
		};
		const results = await Promise.allSettled([
			registry.publishVersion(config),
			registry.publishVersion(config),
		]);
		expect(
			results.filter((result) => result.status === "fulfilled"),
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === "rejected"),
		).toHaveLength(1);
		expect(
			(await registry.getDefinition(tenantId, "ecommerce-operator"))
				.currentVersion,
		).toBe(2);
	});

	it("reads the same published state from a fresh Registry instance after restart", async () => {
		await registry.publishVersion({
			tenantId,
			agentId: "ecommerce-operator",
			version: 2,
			promptRef: "ecommerce-agent-v2",
			skillRefs: ["commerce-ops-v2"],
			knowledgeBaseRefs: ["project.commerce"],
			toolRefs: ["ecommerce.query"],
		});

		const restartedRegistry = new EnterpriseAgentRegistry(db);
		await expect(
			restartedRegistry.getPublishedVersion(tenantId, "ecommerce-operator"),
		).resolves.toMatchObject({
			version: 2,
			promptRef: "ecommerce-agent-v2",
			skillRefs: ["commerce-ops-v2"],
		});
	});

	it("loads an exact immutable version within its tenant and returns an isolated copy", async () => {
		await registry.publishVersion({
			tenantId,
			agentId: "ecommerce-operator",
			version: 2,
			promptRef: "ecommerce-agent-v2",
			skillRefs: ["commerce-ops-v2"],
			knowledgeBaseRefs: ["project.commerce.v2"],
			toolRefs: ["ecommerce.query.v2"],
		});

		const originalV1 = await registry.getVersionConfig(
			tenantId,
			"ecommerce-operator",
			1,
		);
		const historicalV1 = await registry.getVersionConfig(
			tenantId,
			"ecommerce-operator",
			1,
		);
		const currentV2 = await registry.getVersionConfig(
			tenantId,
			"ecommerce-operator",
			2,
		);
		const transactionalV1 = await db.transaction((manager) =>
			registry.getVersionConfig(tenantId, "ecommerce-operator", 1, manager),
		);

		expect(originalV1).toMatchObject({
			version: 1,
			promptRef: "ecommerce-agent",
			skillRefs: ["commerce-ops"],
		});
		expect(transactionalV1).toEqual(originalV1);
		expect(currentV2).toMatchObject({
			version: 2,
			promptRef: "ecommerce-agent-v2",
			skillRefs: ["commerce-ops-v2"],
		});
		historicalV1.skillRefs.push("mutated by caller");
		expect(
			(await registry.getVersionConfig(tenantId, "ecommerce-operator", 1))
				.skillRefs,
		).toEqual(originalV1.skillRefs);
		await expect(
			registry.getVersionConfig("other-tenant", "ecommerce-operator", 2),
		).rejects.toBeInstanceOf(NotFoundException);
		await expect(
			registry.getVersionConfig(tenantId, "ecommerce-operator", 99),
		).rejects.toBeInstanceOf(NotFoundException);
		await expect(
			registry.getVersionConfig(tenantId, "ecommerce-operator", 0),
		).rejects.toBeInstanceOf(BadRequestException);
	});

	it("keeps definition snapshots isolated and prevents direct publication-pointer rollback", async () => {
		const original = await registry.getDefinition(
			tenantId,
			"digital.generic.assistant",
		);
		const aliases = [...original.aliases, "custom alias"];
		const upserted = await registry.upsertDefinition({ ...original, aliases });

		aliases.push("mutated input");
		upserted.aliases.push("mutated return");
		(await registry.getDefinition(tenantId, original.agentId)).aliases.push(
			"mutated get",
		);
		(await registry.listDefinitions(tenantId))[0]?.aliases.push("mutated list");

		expect(
			(await registry.getDefinition(tenantId, original.agentId)).aliases,
		).toEqual([...original.aliases, "custom alias"]);

		await registry.publishVersion({
			tenantId,
			agentId: original.agentId,
			version: 2,
			skillRefs: [],
			knowledgeBaseRefs: [],
			toolRefs: [],
		});
		await expect(
			registry.upsertDefinition({
				...(await registry.getDefinition(tenantId, original.agentId)),
				currentVersion: 1,
			}),
		).rejects.toBeInstanceOf(ConflictException);
		expect(
			(await registry.getDefinition(tenantId, original.agentId)).currentVersion,
		).toBe(2);
	});

	it("enforces tenant visibility, explicit private grants, revocation, disable and audit", async () => {
		await registry.upsertDefinition({
			tenantId,
			agentId: "private.finance",
			roleFamily: "data",
			jobTitle: "Finance analyst",
			displayName: "Finance agent",
			aliases: [],
			visibility: "private",
			enabled: true,
		});
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "private.finance",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		await registry.grantAgent(tenantId, userId, "private.finance", {
			actorUserId: "admin-1",
		});
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "private.finance",
			}),
		).resolves.toMatchObject({ agentId: "private.finance" });
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "ecommerce-operator",
			}),
		).resolves.toMatchObject({ agentId: "ecommerce-operator" });
		await registry.revokeAgent(tenantId, userId, "private.finance", {
			actorUserId: "admin-1",
		});
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "private.finance",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		await registry.setEnabled(tenantId, "ecommerce-operator", false, {
			actorUserId: "admin-2",
		});
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "ecommerce-operator",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(
			(
				await registry.listAuditEvents({ tenantId, agentId: "private.finance" })
			).map(({ action }) => action),
		).toEqual(
			expect.arrayContaining([
				"agent.created",
				"agent.access_granted",
				"agent.access_revoked",
			]),
		);
	});

	it("enables bindings only for active same-tenant projects and allows archived revocation", async () => {
		await db.manager.insert(BusinessProjects, {
			id: "project-a",
			tenantId,
			ownerUserId: userId,
			name: "Active project",
			type: "business",
			status: "active",
			templateVersionId: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await db.manager.insert(BusinessProjectMembers, {
			id: "project-member-1",
			tenantId,
			projectId: "project-a",
			userId,
			role: "owner",
			status: "active",
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "ecommerce-operator",
				projectId: "project-a",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		const binding = await registry.setProjectBinding({
			tenantId,
			projectId: "project-a",
			agentId: "ecommerce-operator",
			enabled: true,
			actorUserId: "admin-1",
			requestId: "req-bind-1",
		});
		expect(binding).toMatchObject({ projectId: "project-a", enabled: true });
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "ecommerce-operator",
				projectId: "project-a",
			}),
		).resolves.toMatchObject({ agentId: "ecommerce-operator" });
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId: "u-nonmember",
				agentId: "ecommerce-operator",
				projectId: "project-a",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(
			await registry.listProjectBindings({
				tenantId,
				agentId: "ecommerce-operator",
				enabledOnly: true,
			}),
		).toHaveLength(1);
		await expect(
			registry.setProjectBinding({
				tenantId: "other-tenant",
				projectId: "project-a",
				agentId: "ecommerce-operator",
				enabled: true,
			}),
		).rejects.toBeInstanceOf(NotFoundException);
		expect(
			await registry.listAuditEvents({
				tenantId,
				agentId: "ecommerce-operator",
			}),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.project_binding_enabled",
					requestId: "req-bind-1",
				}),
			]),
		);
		await db.manager.update(
			BusinessProjects,
			{ id: "project-a", tenantId },
			{ status: "archived" },
		);
		await expect(
			registry.setProjectBinding({
				tenantId,
				projectId: "project-a",
				agentId: "ecommerce-operator",
				enabled: true,
			}),
		).rejects.toBeInstanceOf(ConflictException);
		await registry.setProjectBinding({
			tenantId,
			projectId: "project-a",
			agentId: "ecommerce-operator",
			enabled: false,
			actorUserId: "admin-1",
		});
		await expect(
			registry.assertAgentCallable({
				tenantId,
				userId,
				agentId: "ecommerce-operator",
				projectId: "project-a",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
	});

	it("keeps role scopes separate and re-checks access before binding a DM thread", async () => {
		const commerce = await registry.scopeForRole(
			"ecommerce-operator",
			tenantId,
		);
		const ops = await registry.scopeForRole("digital.ops.sre", tenantId);
		expect(commerce.roleFamily).toBe("ecommerce");
		expect(ops.roleFamily).toBe("ops");
		expect(commerce.toolRefs).not.toEqual(ops.toolRefs);
		expect(commerce.toolRefs).not.toContain("ops.runbook");

		const thread = await registry.bindOrGetThread({
			tenantId,
			employeeUserId: userId,
			agentId: "digital.generic.assistant",
			conversationId: "conv-1",
		});
		expect(thread.conversationId).toBe("conv-1");
		expect(
			registry.getThread({
				tenantId,
				employeeUserId: userId,
				agentId: "digital.generic.assistant",
			})?.conversationId,
		).toBe("conv-1");
		await expect(
			registry.bindOrGetThread({
				tenantId,
				employeeUserId: userId,
				agentId: "digital.generic.assistant",
				conversationId: "conv-other",
			}),
		).rejects.toThrow(/already bound/);
	});
});
