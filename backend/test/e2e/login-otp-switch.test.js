import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { PASSWORDS, api, login, startStack, stopStack } from './helpers.js';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DB_URL = process.env.E2E_DATABASE_URL || 'postgres://enrouteDb:enroute09832@localhost:5432/enroute_test';
const BROKER = 'broker@enroute.local';

/** A browser with no cookies yet. */
const freshClient = () => ({ cookies: new Map(), user: null });

const passwordStep = async (email, password) => {
    const client = freshClient();
    const response = await api(client, 'POST', '/auth/login', { email, password });
    return { client, response };
};

const userIdOf = async (admin, email) => {
    const list = await api(admin, 'GET', `/platform/users?search=${encodeURIComponent(email)}`);
    assert.equal(list.status, 200);
    const row = list.body.data.find((user) => user.email === email);
    assert.ok(row, `${email} is listed`);
    return row;
};

const runTestAccountsSeed = (password) =>
    spawnSync('node', ['src/scripts/seedTestAccounts.js'], {
        cwd: BACKEND_DIR,
        env: { ...process.env, DATABASE_URL: DB_URL, TEST_ACCOUNT_PASSWORD: password ?? '' },
        encoding: 'utf8',
    });

describe('login code switch: password-only sign-in for chosen accounts', { timeout: 180000 }, () => {
    let admin;
    before(
        async () => {
            await startStack();
            admin = await login('admin@enroute.local', PASSWORDS.admin);
        },
        { timeout: 120000 },
    );
    after(stopStack);

    test('every account needs the code until a platform admin switches it off', async () => {
        const row = await userIdOf(admin, BROKER);
        assert.equal(row.loginOtpRequired, true);

        const { client, response } = await passwordStep(BROKER, PASSWORDS.demo);
        assert.equal(response.status, 200);
        assert.equal(response.body.data.step, 'OTP_REQUIRED');
        assert.equal(client.cookies.has('accessToken'), false);
    });

    test('with the code off, the password alone signs in and keeps one session per user', async () => {
        const row = await userIdOf(admin, BROKER);
        const off = await api(admin, 'PATCH', `/platform/users/${row.id}/login-otp`, { required: false });
        assert.equal(off.status, 200);
        assert.deepEqual(off.body.data, { id: row.id, loginOtpRequired: false });
        assert.equal((await userIdOf(admin, BROKER)).loginOtpRequired, false);

        const first = await passwordStep(BROKER, PASSWORDS.demo);
        assert.equal(first.response.status, 200);
        assert.equal(first.response.body.data.step, 'SIGNED_IN');
        assert.equal(first.response.body.data.user.email, BROKER);
        assert.equal(first.response.body.data.user.companyType, 'broker');
        assert.equal(first.client.cookies.has('login_challenge'), false);
        const me = await api(first.client, 'GET', '/auth/about-me');
        assert.equal(me.status, 200);
        assert.equal(me.body.data.email, BROKER);

        // A second sign-in ends the first, exactly as the code step does.
        const second = await passwordStep(BROKER, PASSWORDS.demo);
        assert.equal(second.response.body.data.step, 'SIGNED_IN');
        const old = await api(first.client, 'GET', '/auth/about-me');
        assert.equal(old.status, 401);
        assert.equal(old.body.error.code, 'SESSION_REPLACED');
        assert.equal((await api(second.client, 'GET', '/auth/about-me')).status, 200);

        // The password is still checked.
        const wrong = await passwordStep(BROKER, 'Wrong@12345');
        assert.equal(wrong.response.status, 401);
        assert.equal(wrong.client.cookies.has('accessToken'), false);
    });

    test('a blocked company cannot use the password-only way in', async () => {
        const row = await userIdOf(admin, 'transporter2@enroute.local');
        assert.equal((await api(admin, 'PATCH', `/platform/users/${row.id}/login-otp`, { required: false })).status, 200);
        assert.equal((await api(admin, 'PATCH', `/platform/companies/${row.company.id}/block`)).status, 200);

        const { client, response } = await passwordStep('transporter2@enroute.local', PASSWORDS.demo);
        assert.equal(response.status, 403);
        assert.equal(client.cookies.has('accessToken'), false);
    });

    test('switching the code back on brings the emailed code back', async () => {
        const row = await userIdOf(admin, BROKER);
        const on = await api(admin, 'PATCH', `/platform/users/${row.id}/login-otp`, { required: true });
        assert.equal(on.status, 200);
        assert.equal(on.body.data.loginOtpRequired, true);

        const { response } = await passwordStep(BROKER, PASSWORDS.demo);
        assert.equal(response.body.data.step, 'OTP_REQUIRED');
        const signedIn = await login(BROKER, PASSWORDS.demo);
        assert.equal(signedIn.user.email, BROKER);
    });

    test('only platform admins can switch it, only for company users, only with a real boolean', async () => {
        const row = await userIdOf(admin, BROKER);
        const customer = await login('customer@enroute.local', PASSWORDS.demo);
        assert.equal(
            (await api(customer, 'PATCH', `/platform/users/${row.id}/login-otp`, { required: false })).status,
            403,
        );

        // A platform admin is not a company user: never matched, so their login keeps the code.
        const own = await api(admin, 'PATCH', `/platform/users/${admin.user.userId}/login-otp`, { required: false });
        assert.equal(own.status, 404);

        for (const body of [{ required: 'false' }, { required: 0 }, {}]) {
            assert.equal((await api(admin, 'PATCH', `/platform/users/${row.id}/login-otp`, body)).status, 422);
        }
        assert.equal((await api(admin, 'PATCH', '/platform/users/not-a-uuid/login-otp', { required: false })).status, 422);
        assert.equal((await userIdOf(admin, BROKER)).loginOtpRequired, true);
    });

    test('seedTestAccounts: four connected test accounts that sign in with the password only', async () => {
        assert.notEqual(runTestAccountsSeed('').status, 0, 'refuses to run without a password');

        const password = 'Client-Test-2026!';
        const first = runTestAccountsSeed(password);
        assert.equal(first.status, 0, first.stderr);
        const again = runTestAccountsSeed('Another-Pass-2026!');
        assert.equal(again.status, 0, again.stderr);
        assert.doesNotMatch(again.stdout, /created/, 'a second run changes nothing');

        const types = {
            'test.customer@enroute.local': 'customer',
            'test.transporter@enroute.local': 'transporter',
            'test.fleetowner@enroute.local': 'fleet_owner',
            'test.broker@enroute.local': 'broker',
        };
        for (const [email, type] of Object.entries(types)) {
            const { client, response } = await passwordStep(email, password);
            assert.equal(response.status, 200, `${email}: ${JSON.stringify(response.body)}`);
            assert.equal(response.body.data.step, 'SIGNED_IN');
            assert.equal(response.body.data.user.companyType, type);
            assert.equal(response.body.data.user.isOwner, true);
            assert.equal((await api(client, 'GET', '/auth/about-me')).status, 200);
        }

        const customer = (await passwordStep('test.customer@enroute.local', password)).client;
        const partners = await api(customer, 'GET', '/network');
        assert.equal(partners.status, 200);
        assert.match(JSON.stringify(partners.body.data), /Test Transporter Co/);
    });
});
