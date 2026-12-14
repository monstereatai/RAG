import {
	BadRequestException,
	ForbiddenException,
	NotFoundException,
} from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { BusinessProjects } from "../../providers/db/entities/enterprise-collaboration.entity";
import { IS_PUBLIC_KEY } from "../../common/decorators/public.decorator";
import { ServiceTokenGuard } from "../../common/guards/service-token.guard";
import type { DataSource } from "typeorm";
import { EnterpriseAgentRegistry } from "./enterprise-agent.registry";
import { EnterpriseAgentsAdminController } from "./enterprise-agents-admin.controller";
import { createEnterpriseAgentRegistryDataSource } from "./enterprise-agent-registry.test-support";

describe("EnterpriseAgentsAdminController (C04)", () => {
	let registry: EnterpriseAgentRegistry;
	let controller: EnterpriseAgentsAdminController;
	let db: DataSource;
	const iam = {
		listActiveTenantMembers: jest.fn(),
		isActiveTenantMember: jest.fn(),
		listTenantMemberStates: jest.fn(),
	};

	beforeEach(() => {
		db = createEnterpriseAgentRegistryDataSource();
		registry = new EnterpriseAgentRegistry(db);
		iam.listActiveTenantMembers.mockReset();
		iam.isActiveTenantMember.mockReset();
		iam.listTenantMemberStates.mockReset();
		iam.listTenantMemberStates.mockResolvedValue([]);
		controller = new EnterpriseAgentsAdminController(registry, iam as never);
	});

	it("uses internal service authentication for the admin bridge", () => {
		expect(
			Reflect.getMetadata(IS_PUBLIC_KEY, EnterpriseAgentsAdminController),
		).toBe(true);
		expect(
			Reflect.getMetadata(GUARDS_METADATA, EnterpriseAgentsAdminController),
		).toContain(ServiceTokenGuard);
	});

	it("lists durable seeded agents with published versions", async () => {
		const result = await controller.list("legacy");
		expect(result.storage).toBe("database");
		expect(result.persistence).toBe("durable");
		expect(result.items.length).toBeGreaterThanOrEqual(5);
		expect(result.items[0]?.version?.published).toBe(true);
	});

	it("manages explicit user access only for private Agents and audits changes", async () => {
		await controller.create("legacy", {
			agentId: "private.finance",
			roleFamily: "data",
			jobTitle: "Finance analyst",
			displayName: "Finance agent",
			aliases: [],
			visibility: "private",
			actorUserId: "admin-1",
			requestId: "req-create-private",
		});
		iam.listActiveTenantMembers.mockResolvedValue({
			items: [
				{ userId: "employee-1", username: "finance.user" },
				{ userId: "employee-2", username: "other.user" },
			],
			nextCursor: null,
		});
		iam.isActiveTenantMember.mockResolvedValue(true);

		await expect(
			controller.listAgentAccess(
				"private.finance",
				"legacy",
				"finance",
				undefined,
				"20",
			),
		).resolves.toMatchObject({
			items: [
				{ userId: "employee-1", username: "finance.user", granted: false },
				{ userId: "employee-2", username: "other.user", granted: false },
			],
		});
		await controller.setAgentUserAccess(
			"private.finance",
			"employee-1",
			"legacy",
			{
				granted: true,
				actorUserId: "admin-1",
				requestId: "req-grant-1",
			},
		);
		await registry.grantAgent("legacy", "departed-1", "private.finance", {
			actorUserId: "admin-1",
		});
		iam.listTenantMemberStates.mockResolvedValue([
			{ userId: "departed-1", username: "departed.user", active: false },
		]);
		await expect(
			controller.listAgentAccess("private.finance", "legacy"),
		).resolves.toMatchObject({
			inactiveGrants: [
				{
					userId: "departed-1",
					username: "departed.user",
					active: false,
					granted: true,
				},
			],
		});
		await registry.setEnabled("legacy", "private.finance", true, {
			actorUserId: "admin-1",
		});
		await expect(
			registry.assertAgentCallable({
				tenantId: "legacy",
				userId: "employee-1",
				agentId: "private.finance",
			}),
		).resolves.toMatchObject({ agentId: "private.finance" });
		await expect(
			registry.assertAgentCallable({
				tenantId: "legacy",
				userId: "employee-2",
				agentId: "private.finance",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);

		iam.isActiveTenantMember.mockResolvedValue(false);
		await expect(
			controller.setAgentUserAccess("private.finance", "employee-2", "legacy", {
				granted: true,
			}),
		).rejects.toBeInstanceOf(NotFoundException);
		await expect(
			controller.setAgentUserAccess("private.finance", "employee-1", "legacy", {
				granted: false,
				actorUserId: "admin-1",
				requestId: "req-revoke-1",
			}),
		).resolves.toMatchObject({ granted: false });
		expect(
			await registry.listAuditEvents({
				tenantId: "legacy",
				agentId: "private.finance",
			}),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.access_granted",
					actorUserId: "admin-1",
					requestId: "req-grant-1",
				}),
				expect.objectContaining({
					action: "agent.access_revoked",
					actorUserId: "admin-1",
					requestId: "req-revoke-1",
				}),
			]),
		);
	});

	it("does not expose or change explicit access for tenant-visible Agents", async () => {
		await expect(
			controller.listAgentAccess("digital.generic.assistant", "legacy"),
		).rejects.toThrow(
			"Individual access is only configurable for private agents",
		);
		await expect(
			controller.setAgentUserAccess(
				"digital.generic.assistant",
				"employee-1",
				"legacy",
				{
					granted: true,
				},
			),
		).rejects.toThrow(
			"Individual access is only configurable for private agents",
		);
		expect(iam.listActiveTenantMembers).not.toHaveBeenCalled();
	});

	it("audits disable/enable and refuses callable access after disable", async () => {
		await expect(
			controller.setEnabled("ecommerce-operator", "legacy", {
				enabled: false,
				actorUserId: "operator-1",
				requestId: "req-disable-1",
			}),
		).resolves.toMatchObject({ definition: { enabled: false } });
		await expect(
			registry.assertAgentCallable({
				tenantId: "legacy",
				userId: "u1",
				agentId: "ecommerce-operator",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		expect(
			await registry.listAuditEvents({
				tenantId: "legacy",
				agentId: "ecommerce-operator",
			}),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.disabled",
					actorUserId: "operator-1",
					requestId: "req-disable-1",
				}),
			]),
		);
	});

	it("publishes the next frozen version and rejects malformed admin payloads", async () => {
		const published = await controller.publish(
			"digital.generic.assistant",
			"legacy",
			{
				modelRef: "qwen-plus",
				actorUserId: "operator-2",
				requestId: "req-publish-1",
			},
		);
		expect(published.version.version).toBeGreaterThan(1);
		expect(published.version.modelRef).toBe("qwen-plus");
		expect(published.definition.currentVersion).toBe(published.version.version);

		await expect(
			controller.setEnabled("ecommerce-operator", "legacy", {
				enabled: "true",
			}),
		).rejects.toBeInstanceOf(BadRequestException);
		await expect(
			controller.publish("digital.generic.assistant", "legacy", {
				skillRefs: ["valid", { injected: true }],
			}),
		).rejects.toBeInstanceOf(BadRequestException);
	});

	it("lists immutable versions and rolls back by publishing an audited new version", async () => {
		await controller.publish("digital.generic.assistant", "legacy", {
			modelRef: "model-v2",
			actorUserId: "operator-3",
		});
		await controller.publish("digital.generic.assistant", "legacy", {
			modelRef: "model-v3",
			actorUserId: "operator-3",
		});

		const history = await controller.listVersions(
			"digital.generic.assistant",
			"legacy",
		);
		expect(history.items.map((version) => version.version)).toEqual([3, 2, 1]);
		expect(history.currentVersion).toBe(3);

		const rolledBack = await controller.rollback(
			"digital.generic.assistant",
			"legacy",
			{
				version: 2,
				actorUserId: "operator-4",
				requestId: "req-rollback-1",
			},
		);
		expect(rolledBack).toMatchObject({
			sourceVersion: 2,
			version: { version: 4, modelRef: "model-v2" },
			definition: { currentVersion: 4 },
		});
		expect(
			await registry.getPublishedVersion("legacy", "digital.generic.assistant"),
		).toMatchObject({ version: 4, modelRef: "model-v2" });
		expect(
			await registry.getPublishedVersion("legacy", "digital.generic.assistant"),
		).not.toHaveProperty("version", 2);
		expect(
			await registry.listAuditEvents({
				tenantId: "legacy",
				agentId: "digital.generic.assistant",
			}),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.version_rolled_back",
					version: 4,
					actorUserId: "operator-4",
					requestId: "req-rollback-1",
				}),
			]),
		);
	});

	it("rejects invalid, unknown and current version rollback requests", async () => {
		await expect(
			controller.listVersions("digital.generic.assistant", "legacy", "0"),
		).rejects.toBeInstanceOf(BadRequestException);
		await expect(
			controller.rollback("digital.generic.assistant", "legacy", {
				version: "1",
			}),
		).rejects.toBeInstanceOf(BadRequestException);
		await expect(
			controller.rollback("digital.generic.assistant", "legacy", {
				version: 99,
			}),
		).rejects.toThrow("agent version 99 not found");
		await expect(
			controller.rollback("digital.generic.assistant", "legacy", {
				version: 1,
			}),
		).rejects.toThrow("cannot roll back to the current version");
	});

	it("lists tenant projects and controls audited Agent project bindings", async () => {
		await db.manager.insert(BusinessProjects, {
			id: "project-active",
			tenantId: "legacy",
			ownerUserId: "owner-1",
			name: "Active project",
			type: "business",
			status: "active",
			templateVersionId: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await db.manager.insert(BusinessProjects, {
			id: "project-archived",
			tenantId: "legacy",
			ownerUserId: "owner-1",
			name: "Archived project",
			type: "business",
			status: "archived",
			templateVersionId: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		});

		const initial = await controller.listProjectBindings(
			"digital.generic.assistant",
			"legacy",
		);
		expect(initial.items).toEqual([
			expect.objectContaining({
				projectId: "project-active",
				projectName: "Active project",
				projectStatus: "active",
				enabled: false,
			}),
			expect.objectContaining({
				projectId: "project-archived",
				projectStatus: "archived",
				enabled: false,
			}),
		]);

		const enabled = await controller.setProjectBinding(
			"digital.generic.assistant",
			"project-active",
			"legacy",
			{
				enabled: true,
				actorUserId: "operator-1",
				requestId: "req-project-bind-1",
			},
		);
		expect(enabled.binding).toMatchObject({
			enabled: true,
			createdBy: "operator-1",
			updatedBy: "operator-1",
		});
		await expect(
			controller.setProjectBinding(
				"digital.generic.assistant",
				"project-archived",
				"legacy",
				{ enabled: true },
			),
		).rejects.toThrow("is not active");
		await expect(
			controller.setProjectBinding(
				"digital.generic.assistant",
				"project-active",
				"legacy",
				{ enabled: "yes" },
			),
		).rejects.toBeInstanceOf(BadRequestException);
		expect(
			await registry.listAuditEvents({
				tenantId: "legacy",
				agentId: "digital.generic.assistant",
			}),
		).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.project_binding_enabled",
					actorUserId: "operator-1",
					requestId: "req-project-bind-1",
				}),
			]),
		);
	});

	it("creates a disabled Agent with an atomic empty v1 and audit record", async () => {
		const created = await controller.create("legacy", {
			agentId: "custom.research-assistant",
			roleFamily: "data",
			jobTitle: "企业研究员",
			displayName: "研究助手",
			aliases: ["研究", "调研"],
			visibility: "tenant",
			actorUserId: "operator-9",
			requestId: "req-create-agent-1",
		});

		expect(created).toMatchObject({
			storage: "database",
			definition: {
				tenantId: "legacy",
				agentId: "custom.research-assistant",
				currentVersion: 1,
				enabled: false,
				visibility: "tenant",
			},
			version: {
				version: 1,
				published: true,
				skillRefs: [],
				knowledgeBaseRefs: [],
				toolRefs: [],
			},
		});
		await expect(
			registry.assertAgentCallable({
				tenantId: "legacy",
				userId: "employee-1",
				agentId: "custom.research-assistant",
			}),
		).rejects.toBeInstanceOf(ForbiddenException);
		await expect(
			controller.create("legacy", {
				agentId: "custom.research-assistant",
				roleFamily: "data",
				jobTitle: "研究员",
				displayName: "重复助手",
				aliases: [],
				visibility: "tenant",
			}),
		).rejects.toThrow("already exists");
		await expect(
			controller.create("legacy", {
				agentId: "Custom.invalid",
				roleFamily: "unknown",
				jobTitle: "Bad",
				displayName: "Bad",
				aliases: ["ok", { injected: true }],
				visibility: "org_unit",
			}),
		).rejects.toBeInstanceOf(BadRequestException);
		await expect(
			controller.create("legacy", {
				agentId: "custom.private-agent",
				roleFamily: "data",
				jobTitle: "研究员",
				displayName: "个人助手",
				visibility: "private",
			}),
		).resolves.toMatchObject({
			definition: { agentId: "custom.private-agent", visibility: "private" },
			version: { version: 1, published: true },
		});
		await expect(
			controller.create("legacy", {
				agentId: "custom.org-agent",
				roleFamily: "data",
				jobTitle: "研究员",
				displayName: "组织助手",
				visibility: "tenant",
				orgUnitId: "org-1",
			}),
		).rejects.toThrow("orgUnitId cannot be set");
		await expect(
			registry.listAuditEvents({
				tenantId: "legacy",
				agentId: "custom.research-assistant",
			}),
		).resolves.toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					action: "agent.created",
					actorUserId: "operator-9",
					requestId: "req-create-agent-1",
				}),
			]),
		);
	});
});
