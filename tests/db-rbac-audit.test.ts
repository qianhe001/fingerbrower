import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteWasmDriver } from '../src/main/db/driver';
import { EnterpriseRepository } from '../src/main/db/repository';
import { initializeSchemaAndSeed } from '../src/main/db/schema';
import { AuthorizationError } from '../src/main/security/auth';
import { CryptoService } from '../src/main/security/crypto';
import { generateFingerprint } from '../src/shared/fingerprint-generator';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Enterprise SQLite Persistence, Encryption-at-Rest, RBAC & Audit Logs', () => {
  it('persists encrypted secrets across DB reload and enforces RBAC + group isolation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-db-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'test.sqlite');

    const db1 = await SqliteWasmDriver.open(dbPath);
    await initializeSchemaAndSeed(db1);
    const cryptoSvc = new CryptoService(dir);
    const repo1 = new EnterpriseRepository(db1, cryptoSvc);
    const owner = await repo1.getSystemActor();

    // Create a second group and an operator scoped only to grp-default
    const vipGroup = await repo1.createGroup(owner, { name: 'VIP Group' });
    const proxy = await repo1.createProxy(owner, {
      name: 'US Socks5',
      protocol: 'socks5',
      host: '10.20.30.40',
      port: 1080,
      username: 'u1',
      password: 'plaintext-secret-password',
    });

    // Verify raw DB stores encrypted password, NOT plaintext
    const rawProxyRow = await db1.get<{ password_enc: string }>('SELECT password_enc FROM proxies WHERE id = ?', [
      proxy.id!,
    ]);
    expect(rawProxyRow?.password_enc).toMatch(/^v1:/);
    expect(rawProxyRow?.password_enc).not.toContain('plaintext-secret-password');

    const pDefault = await repo1.createProfile(owner, {
      name: 'Default Store',
      groupId: 'grp-default',
      proxyId: proxy.id,
      fingerprint: generateFingerprint({ os: 'windows', seed: 's1' }),
      cookies: [{ name: 'sid', value: 'cookie-secret-val', domain: '.example.com' }],
    });

    const pVip = await repo1.createProfile(owner, {
      name: 'VIP Store',
      groupId: vipGroup.id,
      fingerprint: generateFingerprint({ os: 'macos', seed: 's2' }),
    });

    const rawProfileRow = await db1.get<{ cookies_enc: string }>('SELECT cookies_enc FROM profiles WHERE id = ?', [
      pDefault.id,
    ]);
    expect(rawProfileRow?.cookies_enc).toMatch(/^v1:/);
    expect(rawProfileRow?.cookies_enc).not.toContain('cookie-secret-val');

    await db1.close();

    // Reload from disk and verify persistence + RBAC
    const db2 = await SqliteWasmDriver.open(dbPath);
    const repo2 = new EnterpriseRepository(db2, new CryptoService(dir));

    const operatorUser = await repo2.authenticate('operator', 'operator123');
    expect(operatorUser).not.toBeNull();
    const opActor = {
      id: operatorUser!.id,
      username: operatorUser!.username,
      displayName: operatorUser!.displayName,
      role: operatorUser!.role,
      groupIds: operatorUser!.groupIds,
    };

    // Operator sees grp-default profile, NOT vipGroup profile
    const opProfiles = await repo2.listProfiles(opActor);
    expect(opProfiles.map((p) => p.id)).toContain(pDefault.id);
    expect(opProfiles.map((p) => p.id)).not.toContain(pVip.id);

    // Operator cannot see plaintext proxy password
    const opProxies = await repo2.listProxies(opActor);
    expect(opProxies[0].password).toBe('••••••••');

    // Operator is denied creating or deleting profiles, and audit log records 'denied'
    await expect(
      repo2.createProfile(opActor, { name: 'Forbidden Env', groupId: 'grp-default' })
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(repo2.deleteProfile(opActor, pDefault.id)).rejects.toBeInstanceOf(AuthorizationError);

    const owner2 = await repo2.getSystemActor();
    const audits = await repo2.listAuditLogs(owner2, 50);
    const deniedEntries = audits.filter((a) => a.result === 'denied');
    expect(deniedEntries.length).toBeGreaterThanOrEqual(2);
    expect(deniedEntries.some((a) => a.action === 'profile.delete')).toBe(true);

    await db2.close();
  });
});
