/**
 * Accounts for seed scripts (seedDemo, seedTestAccounts): approved companies with their Owner
 * users, and the connections between them. Rows are written directly, the way registration and
 * approval would leave them; nothing here sends email.
 */
import { and, eq, or } from 'drizzle-orm';
import { db } from '#shared/db/index.js';
import { users } from '#features/auth/schemas/index.js';
import { branch, companies } from '#features/company/schemas/index.js';
import { companyConnections } from '#features/network/schemas/index.js';
import { createPresetRoles } from '#features/team/services/role.service.js';

/** One progress line: "created <text>" or "exists  <text>". */
export const log = (changed, text) => console.log(`${changed ? 'created' : 'exists '} ${text}`);

/**
 * Finds or creates an APPROVED company with its Owner user (preset roles and one HQ branch), the
 * same way registration and approval leave them. Idempotent: looked up by email; an existing
 * company is set back to approved, an existing user is left as it is.
 * @param {{ type: string, name: string, email: string, phone: string, code: string, city: string,
 *   state: string, pin: string, loginOtpRequired?: boolean }} spec code doubles as the branch code
 *   and the Enroute id (ENR-<code>); phone and code must be unique.
 * @param {string} passwordHash bcrypt hash for a new Owner user
 * @returns {Promise<string>} the company id
 */
export async function seedCompany(spec, passwordHash) {
    let [company] = await db.select().from(companies).where(eq(companies.companyEmailId, spec.email)).limit(1);
    if (!company) {
        [company] = await db
            .insert(companies)
            .values({
                companyName: spec.name,
                enrouteCompanyId: `ENR-${spec.code}`,
                companyType: spec.type,
                companyEmailId: spec.email,
                companyPhoneNumber: spec.phone,
                companyStatus: 'approved',
            })
            .returning();
        log(true, `company ${spec.email}`);
    } else {
        if (company.companyStatus !== 'approved') {
            await db.update(companies).set({ companyStatus: 'approved' }).where(eq(companies.id, company.id));
        }
        log(false, `company ${spec.email}`);
    }

    // Owner user with roles and branch, in one transaction, only when the user is missing.
    const [user] = await db.select().from(users).where(eq(users.email, spec.email)).limit(1);
    if (!user) {
        await db.transaction(async (tx) => {
            const { ownerRoleId } = await createPresetRoles(tx, company.id, spec.type);
            const [owner] = await tx
                .insert(users)
                .values({
                    companyId: company.id,
                    name: `${spec.name} Owner`,
                    email: spec.email,
                    isEmailVerified: true,
                    passwordHash,
                    userStatus: 'active',
                    userRole: 'admin',
                    roleId: ownerRoleId,
                    loginOtpRequired: spec.loginOtpRequired ?? true,
                })
                .returning();
            const [newBranch] = await tx
                .insert(branch)
                .values({
                    companyId: company.id,
                    userId: owner.id,
                    branchName: `${spec.city} HQ`,
                    branchCode: spec.code,
                    address: '1 Demo Street',
                    city: spec.city,
                    state: spec.state,
                    pinCode: spec.pin,
                })
                .returning();
            await tx.update(users).set({ branchId: newBranch.id }).where(eq(users.id, owner.id));
        });
        log(true, `owner user ${spec.email}`);
    } else {
        log(false, `owner user ${spec.email}`);
    }
    return company.id;
}

/**
 * Makes two companies accepted connections of each other. Idempotent.
 * @param {string} aId company id
 * @param {string} bId company id
 * @param {string} label for the log line
 */
export async function seedConnection(aId, bId, label) {
    const [row] = await db
        .select()
        .from(companyConnections)
        .where(
            or(
                and(eq(companyConnections.sourceCompanyId, aId), eq(companyConnections.targetCompanyId, bId)),
                and(eq(companyConnections.sourceCompanyId, bId), eq(companyConnections.targetCompanyId, aId)),
            ),
        )
        .limit(1);
    if (!row) {
        await db.insert(companyConnections).values({ sourceCompanyId: aId, targetCompanyId: bId, connectionStatus: 'accepted' });
        return log(true, `connection ${label}`);
    }
    if (row.connectionStatus !== 'accepted') {
        await db.update(companyConnections).set({ connectionStatus: 'accepted', blockedByCompanyId: null }).where(eq(companyConnections.id, row.id));
        return log(true, `connection ${label} (set to accepted)`);
    }
    log(false, `connection ${label}`);
}
