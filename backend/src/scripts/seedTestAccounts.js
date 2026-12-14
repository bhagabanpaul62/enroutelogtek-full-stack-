/**
 * Test accounts for a client to try Enroute on a live server: one APPROVED company of each type
 * (customer, transporter, fleet owner, broker), each with an Owner user whose emailed login code is
 * switched OFF (their mailboxes do not exist), connected the way the demo data is. Nothing else:
 * no loads, trips or plans. Each company starts on the normal trial the first time it is used.
 *
 * The password is never stored in the repository (it is public): pass it in TEST_ACCOUNT_PASSWORD.
 * Idempotent: a second run leaves existing companies and users as they are (it does not change
 * their password). A platform admin can turn the login code back on from Users.
 *
 * Usage: TEST_ACCOUNT_PASSWORD='...' node src/scripts/seedTestAccounts.js
 */
import 'dotenv/config';
import bcrypt from 'bcrypt';
import { newPasswordProblem } from '#features/auth/login.rules.js';
import { seedCompany, seedConnection } from './lib/seedAccounts.js';

// Not real mailboxes: these accounts sign in with their password only. Phone numbers and codes
// only need to be unique in the companies table.
const ACCOUNTS = [
    { key: 'customer', type: 'customer', name: 'Test Customer Co', email: 'test.customer@enroute.local', phone: '9000000901', code: 'TEST-CUS', city: 'Mumbai', state: 'Maharashtra', pin: '400001' },
    { key: 'transporter', type: 'transporter', name: 'Test Transporter Co', email: 'test.transporter@enroute.local', phone: '9000000902', code: 'TEST-TRN', city: 'Pune', state: 'Maharashtra', pin: '411001' },
    { key: 'fleetowner', type: 'fleet_owner', name: 'Test Fleet Owner Co', email: 'test.fleetowner@enroute.local', phone: '9000000903', code: 'TEST-FLT', city: 'Nashik', state: 'Maharashtra', pin: '422001' },
    { key: 'broker', type: 'broker', name: 'Test Broker Co', email: 'test.broker@enroute.local', phone: '9000000904', code: 'TEST-BRK', city: 'Surat', state: 'Gujarat', pin: '395001' },
];

const CONNECTIONS = [
    ['customer', 'transporter'],
    ['transporter', 'fleetowner'],
    ['transporter', 'broker'],
    ['broker', 'fleetowner'],
];

const run = async () => {
    const password = process.env.TEST_ACCOUNT_PASSWORD;
    const problem = newPasswordProblem(password);
    if (problem) throw new Error(`Set TEST_ACCOUNT_PASSWORD. ${problem.message}`);

    const passwordHash = await bcrypt.hash(password, 10);
    const ids = {};
    for (const spec of ACCOUNTS) {
        ids[spec.key] = await seedCompany({ ...spec, loginOtpRequired: false }, passwordHash);
    }
    for (const [a, b] of CONNECTIONS) await seedConnection(ids[a], ids[b], `${a} <-> ${b}`);
    console.log(`Test accounts done: ${ACCOUNTS.map((spec) => spec.email).join(', ')}`);
};

run()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error('Test accounts failed:', error.message);
        process.exit(1);
    });
