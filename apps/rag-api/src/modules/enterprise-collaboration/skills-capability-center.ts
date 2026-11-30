/**
 * M05 — Skills capability center catalog (publish/enable/ACL on top of SkillsService + D07).
 */

import type { SkillCatalogEntry } from './role-skill-composition';

export type SkillLifecycle = 'draft' | 'published' | 'disabled' | 'expired';

export interface CapabilitySkill extends SkillCatalogEntry {
  name: string;
  tags: string[];
  lifecycle: SkillLifecycle;
  tenantId: string;
  favoriteUserIds: string[];
  dependsOnSkillIds: string[];
  publishedAt?: string;
  expiresAt?: string;
}

export class SkillsCapabilityCenter {
  private readonly skills = new Map<string, CapabilitySkill>();

  register(skill: CapabilitySkill): CapabilitySkill {
    const key = `${skill.tenantId}::${skill.skillId}::${skill.version}`;
    this.skills.set(key, {
      ...skill,
      favoriteUserIds: [...skill.favoriteUserIds],
      tags: [...skill.tags],
    });
    return skill;
  }

  publish(input: {
    tenantId: string;
    skillId: string;
    version: string;
    availableTools: string[];
  }): CapabilitySkill {
    const skill = this.require(input.tenantId, input.skillId, input.version);
    const missing = skill.requiredTools.filter(
      (t) => !input.availableTools.includes(t),
    );
    if (missing.length) {
      throw new Error(`missing_tools:${missing.join(',')}`);
    }
    for (const dep of skill.dependsOnSkillIds) {
      const depOk = [...this.skills.values()].some(
        (s) =>
          s.tenantId === input.tenantId &&
          s.skillId === dep &&
          s.lifecycle === 'published',
      );
      if (!depOk) throw new Error(`missing_dependency:${dep}`);
    }
    skill.lifecycle = 'published';
    skill.publishedAt = new Date().toISOString();
    return skill;
  }

  disable(tenantId: string, skillId: string, version: string): void {
    this.require(tenantId, skillId, version).lifecycle = 'disabled';
  }

  favorite(tenantId: string, skillId: string, version: string, userId: string): void {
    const skill = this.require(tenantId, skillId, version);
    if (!skill.favoriteUserIds.includes(userId)) {
      skill.favoriteUserIds.push(userId);
    }
  }

  search(input: {
    tenantId: string;
    query?: string;
    roleId?: string;
    tags?: string[];
    onlyPublished?: boolean;
  }): CapabilitySkill[] {
    const q = (input.query ?? '').toLowerCase();
    return [...this.skills.values()].filter((s) => {
      if (s.tenantId !== input.tenantId) return false;
      if (input.onlyPublished !== false && s.lifecycle !== 'published') return false;
      if (s.expiresAt && new Date(s.expiresAt) <= new Date()) return false;
      if (input.roleId && !s.allowedRoleIds.includes(input.roleId)) return false;
      if (input.tags?.length && !input.tags.some((t) => s.tags.includes(t))) {
        return false;
      }
      if (
        q &&
        !s.name.toLowerCase().includes(q) &&
        !s.skillId.toLowerCase().includes(q) &&
        !s.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }

  /** Freeze skill versions used by a run for audit replay. */
  pinForRun(
    tenantId: string,
    refs: Array<{ skillId: string; version: string }>,
  ): Array<{ skillId: string; version: string; lifecycle: SkillLifecycle }> {
    return refs.map((ref) => {
      const skill = this.require(tenantId, ref.skillId, ref.version);
      return {
        skillId: skill.skillId,
        version: skill.version,
        lifecycle: skill.lifecycle,
      };
    });
  }

  private require(
    tenantId: string,
    skillId: string,
    version: string,
  ): CapabilitySkill {
    const skill = this.skills.get(`${tenantId}::${skillId}::${version}`);
    if (!skill) throw new Error('skill_not_found');
    return skill;
  }
}
