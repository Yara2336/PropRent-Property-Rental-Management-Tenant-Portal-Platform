import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';

test('resolveSessionSecret never throws in production when SESSION_SECRET is unset or short, and verifyPassword handles malformed inputs safely', async () => {
  const authMod = await import('../server/auth.ts');

  const fallbackUnset = authMod.resolveSessionSecret({ NODE_ENV: 'production' } as NodeJS.ProcessEnv);
  assert.ok(typeof fallbackUnset === 'string' && fallbackUnset.length >= 32);

  const fallbackShort = authMod.resolveSessionSecret({
    NODE_ENV: 'production',
    SESSION_SECRET: 'too-short',
  } as NodeJS.ProcessEnv);
  assert.ok(typeof fallbackShort === 'string' && fallbackShort.length >= 32);
  assert.equal(fallbackUnset, fallbackShort, 'Ephemeral fallback should stay consistent across calls in one process');

  const configured = authMod.resolveSessionSecret({
    NODE_ENV: 'production',
    SESSION_SECRET: 'a-very-long-and-valid-configured-session-secret-123456',
  } as NodeJS.ProcessEnv);
  assert.equal(configured, 'a-very-long-and-valid-configured-session-secret-123456');

  assert.equal(authMod.verifyPassword('secret', ''), false);
  assert.equal(authMod.verifyPassword('secret', 'no-colon-separator'), false);
  assert.equal(authMod.verifyPassword('secret', 'salt:not-valid-hex!'), false);
  assert.equal(authMod.verifyPassword('secret', 'salt:abc'), false);
  assert.equal(authMod.verifyPassword('', 'salt:abcd'), false);
  assert.equal(authMod.verifyPassword(null as unknown as string, 'salt:abcd'), false);
});

test('Cookie session persistence across refresh, CSRF checks, malformed JSON 400s, and invalid param/enum 400 validation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proprent-auth-test-'));
  const dbFile = path.join(tmpDir, 'test.db');

  process.env.DB_CLIENT = 'sqlite';
  process.env.DB_PATH = dbFile;
  process.env.SESSION_SECRET = 'test-session-secret-proprent-auth-2026-xyz-012345';
  process.env.APP_URL = 'http://127.0.0.1:3000';

  const dbMod = await import('../server/db.ts');
  const seedMod = await import('../server/seed.ts');
  const authMod = await import('../server/auth.ts');
  const routesMod = await import('../server/routes.ts');

  await dbMod.initializeSchema();
  await seedMod.seedInitialData();

  // Configure Admin user password in isolated temp DB
  const adminEmail = 'admin@proprent.test';
  const adminPass = 'AdminPass123!';
  const adminRow = await dbMod.asyncDb.get<{ id: number }>(
    `SELECT u.id FROM "User" u JOIN "Role" r ON u.role_id = r.id WHERE r.name = 'Admin' LIMIT 1`
  );
  assert.ok(adminRow);
  await dbMod.asyncDb.run(
    `UPDATE "User" SET email = ?, password_hash = ?, status = 'Active' WHERE id = ?`,
    adminEmail,
    authMod.hashPassword(adminPass),
    adminRow.id
  );

  // Also set up an Invited user to test /auth/activate setting HttpOnly cookie
  const rawInviteToken = crypto.randomBytes(16).toString('base64url');
  const inviteExpires = new Date(Date.now() + 3600_000).toISOString().slice(0, 19).replace('T', ' ');
  const invitedTenant = await dbMod.asyncDb.get<{ id: number; email: string }>(
    `SELECT u.id, u.email FROM "User" u JOIN "Role" r ON u.role_id = r.id WHERE r.name = 'Tenant' LIMIT 1`
  );
  assert.ok(invitedTenant);
  await dbMod.asyncDb.run(
    `UPDATE "User" SET password_hash = NULL, status = 'Invited', reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?`,
    authMod.hashScopedToken('invite', rawInviteToken),
    inviteExpires,
    invitedTenant.id
  );

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in (err as unknown as Record<string, unknown>)) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });
  app.use('/api', routesMod.apiRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Login sets HttpOnly cookie AND returns bearer token
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPass }),
    });
    assert.equal(loginRes.status, 200);
    const setCookieHeader = loginRes.headers.get('set-cookie') || '';
    assert.match(setCookieHeader, /proprent_session=[^;]+/);
    assert.match(setCookieHeader, /HttpOnly/i);

    const sessionCookiePair = setCookieHeader.split(';')[0];
    const loginBody = (await loginRes.json()) as { token: string; user: { id: number; role_name: string } };
    assert.ok(loginBody.token);
    assert.equal(loginBody.user.role_name, 'Admin');

    // 2. Refresh restoration: GET /api/auth/me works with Cookie ONLY (no Authorization header)
    const meWithCookie = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: sessionCookiePair },
    });
    assert.equal(meWithCookie.status, 200);
    const meJson = (await meWithCookie.json()) as { user: { id: number; role_name: string } };
    assert.equal(meJson.user.id, adminRow.id);
    assert.equal(meJson.user.role_name, 'Admin');

    // 3. CSRF enforcement on cookie-authenticated mutations
    const csrfBlocked = await fetch(`${baseUrl}/threads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookiePair,
      },
      body: JSON.stringify({ subject: 'CSRF Check', body: 'Should fail without header/origin' }),
    });
    assert.equal(csrfBlocked.status, 403);

    const csrfAllowed = await fetch(`${baseUrl}/threads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookiePair,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ subject: 'Same-origin header', body: 'Should succeed' }),
    });
    assert.equal(csrfAllowed.status, 201);

    // 4. Logout clears cookie cleanly even without Bearer header
    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookiePair,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.equal(logoutRes.status, 200);
    const clearCookieHeader = logoutRes.headers.get('set-cookie') || '';
    assert.match(clearCookieHeader, /proprent_session=;/);
    assert.match(clearCookieHeader, /Max-Age=0/);

    // 5. Account activation also sets session cookie
    const activateRes = await fetch(`${baseUrl}/auth/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: invitedTenant.email,
        inviteToken: rawInviteToken,
        password: 'TenantNewPassword123!',
      }),
    });
    assert.equal(activateRes.status, 200);
    const activateCookie = (activateRes.headers.get('set-cookie') || '').split(';')[0];
    assert.match(activateCookie, /proprent_session=[^;]+/);

    const meTenantCookie = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: activateCookie },
    });
    assert.equal(meTenantCookie.status, 200);
    const tenantMeJson = (await meTenantCookie.json()) as { user: { role_name: string } };
    assert.equal(tenantMeJson.user.role_name, 'Tenant');

    // 6. Malformed JSON returns 400 JSON instead of 500
    const badJsonRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email": ',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = (await badJsonRes.json()) as { error: string };
    assert.equal(badJsonBody.error, 'Invalid JSON request body.');

    // 7. Invalid :id parameters & invalid enums/dates/numbers return 400 (not 500)
    const adminHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginBody.token}`,
    };

    const invalidCases: Array<[string, string, unknown?]> = [
      ['PUT', '/properties/abc', { name: 'X' }],
      ['GET', '/units?property_id=abc'],
      ['POST', '/units/abc/media', { title: 'Photo', url: '/img.jpg' }],
      ['DELETE', '/media/abc'],
      ['GET', '/tenants/abc'],
      ['PATCH', '/tickets/abc', { status: 'Open' }],
      ['POST', '/tickets/abc/attachments', { file_name: 'a.jpg', file_url: '/a.jpg' }],
      ['PATCH', '/work-orders/abc', { status: 'In Progress' }],
      ['PATCH', '/notifications/abc/read'],
      ['POST', '/threads/abc/messages', { body: 'hi' }],
      ['PATCH', '/threads/abc/status', { status: 'Open' }],
      ['PATCH', '/admin/users/abc', { full_name: 'Nobody' }],
      ['POST', '/admin/users/abc/invite'],
      ['POST', '/admin/users/abc/reset-token'],
      ['PATCH', '/admin/roles/abc', { description: 'Desc' }],
      ['POST', '/properties', {
        name: 'Bad Type',
        address_line1: '1 Main',
        city: 'Austin',
        state: 'TX',
        postal_code: '78701',
        property_type: 'Spaceship',
      }],
      ['POST', '/invoices', {
        lease_id: 1,
        due_date: 'not-a-date',
        amount: 500,
        description: 'Rent',
      }],
      ['POST', '/payments', {
        invoice_id: 1,
        amount: 100,
        payment_method: 'CryptoCoins',
        transaction_ref: 'REF-1',
      }],
      ['POST', '/ledger', {
        property_id: 1,
        entry_type: 'Sideways',
        category: 'Rent Payment',
        amount: 100,
        description: 'Bad entry',
      }],
      ['POST', '/tickets', {
        unit_id: 1,
        title: 'Leak',
        description: 'Water',
        priority: 'SuperDuper',
      }],
    ];

    for (const [method, endpoint, body] of invalidCases) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: adminHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for ${method} ${endpoint}, got ${res.status}`
      );
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await dbMod.closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
