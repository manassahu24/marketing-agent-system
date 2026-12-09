import { eq } from "drizzle-orm";
import { db } from "@/db";
import { clientScopes, rolePermissions, tenantMemberships, users } from "@/db/schema";
import { CAPABILITIES, ROLES, ROLE_MATRIX } from "@/lib/capabilities";
import { requireActor } from "@/server/session-guard";
import { can } from "@/server/permissions";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const actor = await requireActor("user.manage");

  const members = await db
    .select({
      membershipId: tenantMemberships.id,
      email: users.email,
      fullName: users.fullName,
      status: users.status,
      role: tenantMemberships.role,
      clientScope: tenantMemberships.clientScope,
      isActive: tenantMemberships.isActive,
      lastLoginAt: users.lastLoginAt,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(eq(tenantMemberships.tenantId, actor.tenantId));

  const grants = await db
    .select({ role: rolePermissions.role, capability: rolePermissions.capability, allowed: rolePermissions.allowed })
    .from(rolePermissions)
    .where(eq(rolePermissions.tenantId, actor.tenantId));

  const scopes = await db
    .select({ membershipId: clientScopes.membershipId, clientId: clientScopes.clientId })
    .from(clientScopes)
    .where(eq(clientScopes.tenantId, actor.tenantId));

  // Compare the live DB matrix against the static matrix so drift is visible in the UI.
  const drift = grants.filter((grant) => {
    const expected = ROLE_MATRIX[grant.role as (typeof ROLES)[number]]?.[grant.capability as never] === true;
    return expected !== grant.allowed;
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Users &amp; permissions</h1>
        <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">
          {members.length} memberships · {CAPABILITIES.length} capabilities · deny-by-default authorization.
        </p>
      </header>

      <section className="card overflow-hidden">
        <div className="border-b px-4 py-3">
          <h2 className="text-[15px] font-bold">Memberships</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="md-table">
            <thead>
              <tr>
                <th className="md-cell">Member</th>
                <th className="md-cell">Role</th>
                <th className="md-cell">Client scope</th>
                <th className="md-cell">Status</th>
                <th className="md-cell">Capabilities</th>
                <th className="md-cell">Last login</th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const granted = grants.filter((g) => g.role === member.role && g.allowed).length;
                return (
                  <tr key={member.membershipId}>
                    <td className="md-cell">
                      <span className="text-[13.5px] font-semibold">{member.fullName}</span>
                      <span className="block text-[12px] text-[var(--text-faint)]">{member.email}</span>
                    </td>
                    <td className="md-cell">
                      <span className="badge badge-brand">{member.role}</span>
                    </td>
                    <td className="md-cell text-[13px]">
                      {member.clientScope === "all" ? (
                        "all clients"
                      ) : (
                        <span>
                          {scopes.filter((s) => s.membershipId === member.membershipId).length} selected
                        </span>
                      )}
                    </td>
                    <td className="md-cell">
                      <span className={`badge ${member.status === "active" ? "badge-ok" : "badge-warn"}`}>
                        {member.status}
                      </span>
                      {!member.isActive ? <span className="badge badge-danger ml-1">membership off</span> : null}
                    </td>
                    <td className="md-cell text-[12.5px] text-[var(--text-muted)]">{granted} granted</td>
                    <td className="md-cell text-[12px] text-[var(--text-faint)]">
                      {member.lastLoginAt ? member.lastLoginAt.toISOString().slice(0, 16).replace("T", " ") : "never"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {drift.length > 0 ? (
        <section className="card border-[#fedf89] bg-[var(--warn-soft)] p-4 text-[13.5px] text-[var(--warn)]">
          <p className="font-semibold">{drift.length} permission rows differ from the code matrix</p>
          <p className="mt-1 text-[var(--text-muted)]">
            The database matrix is authoritative at request time. Review these rows before relying on role defaults.
          </p>
        </section>
      ) : null}

      <section className="card overflow-hidden">
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <h2 className="text-[15px] font-bold">Capability matrix (database, authoritative)</h2>
          <span className="badge">{ROLES.length} roles × {CAPABILITIES.length} capabilities</span>
        </div>
        <div className="overflow-x-auto">
          <table className="md-table">
            <thead>
              <tr>
                <th className="md-cell">Capability</th>
                {ROLES.map((role) => (
                  <th key={role} className="md-cell">
                    {role}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {CAPABILITIES.map((capability) => (
                <tr key={capability}>
                  <td className="md-cell">
                    <code className="kbd">{capability}</code>
                  </td>
                  {ROLES.map((role) => {
                    const allowed = grants.some(
                      (g) => g.role === role && g.capability === capability && g.allowed,
                    );
                    return (
                      <td key={role} className="md-cell">
                        <span className={`badge ${allowed ? "badge-ok" : ""}`}>{allowed ? "✓" : "—"}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card-muted p-4 text-[13px] text-[var(--text-muted)]">
        <p className="font-semibold text-[var(--text)]">How authorization is enforced</p>
        <p className="mt-1">
          Every route handler declares the capability it requires and the wrapper refuses the request before any
          service runs. Row-level client scopes narrow <code className="kbd">client.read</code> further. Postgres RLS
          policies provide a second layer when the app connects as the least-privilege role, and the tenant-isolation
          test suite proves both.
        </p>
        {can(actor, "audit.read") ? (
          <p className="mt-2">
            Capability and role changes are recorded in the append-only audit trail — see{" "}
            <a href="/activity" className="md-link">
              Activity log
            </a>
            .
          </p>
        ) : null}
      </section>
    </div>
  );
}
