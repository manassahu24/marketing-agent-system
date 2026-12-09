/**
 * Capability registry — the single source of truth for authorization (docs/SECURITY.md §3).
 *
 * Rules:
 *  - Deny by default: a capability that is not in this catalogue can never be granted.
 *  - Roles are per-tenant; the live matrix lives in `role_permissions` and is seeded from here.
 *  - `owner` may change the matrix (audited); every other role uses what is seeded.
 */

export const CAPABILITIES = [
  "client.read",
  "client.write",
  "client.archive",
  "client.export",
  "client.knowledge_write",
  "budget.configure",
  "workflow.run",
  "workflow.cancel",
  "agent.configure",
  "agent.view_prompts",
  "approval.decide",
  "approval.configure",
  "campaign.create",
  "campaign.launch",
  "campaign.budget_change",
  "content.publish",
  "social.publish",
  "seo.site_change",
  "report.generate",
  "report.send",
  "integration.manage",
  "integration.read_status",
  "user.manage",
  "audit.read",
  "tenant.configure",
  "notification.read",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const ROLES = [
  "owner",
  "admin",
  "account_manager",
  "strategist",
  "creative",
  "analyst",
  "client",
  "auditor",
] as const;

export type Role = (typeof ROLES)[number];

/** Default matrix. `true` = granted, `false` = explicitly denied (stored so owner sees it). */
export const ROLE_MATRIX: Record<Role, Partial<Record<Capability, boolean>>> = {
  owner: Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Partial<Record<Capability, boolean>>,

  admin: {
    "client.read": true,
    "client.write": true,
    "client.archive": true,
    "client.export": true,
    "client.knowledge_write": true,
    "budget.configure": true,
    "workflow.run": true,
    "workflow.cancel": true,
    "agent.configure": true,
    "agent.view_prompts": true,
    "approval.decide": true,
    "campaign.create": true,
    "campaign.launch": true,
    "content.publish": true,
    "social.publish": true,
    "seo.site_change": true,
    "report.generate": true,
    "report.send": true,
    "integration.read_status": true,
    "user.manage": true,
    "audit.read": true,
    "notification.read": true,
  },

  account_manager: {
    "client.read": true,
    "client.write": true,
    "client.export": true,
    "client.knowledge_write": true,
    "workflow.run": true,
    "workflow.cancel": true,
    "approval.decide": true,
    "campaign.create": true,
    "campaign.launch": true,
    "content.publish": true,
    "social.publish": true,
    "seo.site_change": true,
    "report.generate": true,
    "report.send": true,
    "integration.read_status": true,
    "notification.read": true,
  },

  strategist: {
    "client.read": true,
    "client.write": true,
    "client.knowledge_write": true,
    "workflow.run": true,
    "workflow.cancel": true,
    "campaign.create": true,
    "seo.site_change": true,
    "report.generate": true,
    "integration.read_status": true,
    "notification.read": true,
  },

  creative: {
    "client.read": true,
    "client.knowledge_write": true,
    "workflow.run": true,
    "content.publish": true,
    "social.publish": true,
    "notification.read": true,
  },

  analyst: {
    "client.read": true,
    "workflow.run": true,
    "report.generate": true,
    "integration.read_status": true,
    "notification.read": true,
  },

  client: {
    "client.read": true,
    "approval.decide": true,
    "notification.read": true,
  },

  auditor: {
    "audit.read": true,
    "integration.read_status": true,
  },
};

export function isCapability(value: string): value is Capability {
  return (CAPABILITIES as readonly string[]).includes(value);
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function defaultGrants(role: Role): Capability[] {
  return CAPABILITIES.filter((c) => ROLE_MATRIX[role][c] === true);
}
