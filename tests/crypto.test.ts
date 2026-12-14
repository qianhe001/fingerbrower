import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CryptoService } from '../src/main/security/crypto';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('CryptoService', () => {
  it('encrypts and decrypts secrets with AES-256-GCM and persists key across reload', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-crypto-'));
    tempDirs.push(dir);

    const svc1 = new CryptoService(dir);
    const cipher = svc1.encrypt('super-secret-proxy-pass-!@#');
    expect(cipher).toMatch(/^v1:/);
    expect(cipher).not.toContain('super-secret-proxy-pass');

    const svc2 = new CryptoService(dir);
    expect(svc2.decrypt(cipher)).toBe('super-secret-proxy-pass-!@#');
  });

  it('rejects tampered ciphertext', () => {
    const svc = new CryptoService();
    const cipher = svc.encrypt('cookie-session-token');
    const parts = cipher.split(':');
    parts[3] = Buffer.from('tampered-payload').toString('base64');
    expect(() => svc.decrypt(parts.join(':'))).toThrow();
  });

  it('verifies scrypt password hashes and encrypted profile bundles', () => {
    const hash = CryptoService.hashPassword('Enterprise#2026');
    expect(CryptoService.verifyPassword('Enterprise#2026', hash)).toBe(true);
    expect(CryptoService.verifyPassword('WrongPass', hash)).toBe(false);

    const bundle = CryptoService.encryptBundle({ profiles: [{ name: 'Shop-1' }] }, 'pass-1234');
    expect(bundle).not.toContain('Shop-1');
    const decoded = CryptoService.decryptBundle<{ profiles: { name: string }[] }>(bundle, 'pass-1234');
    expect(decoded.profiles[0].name).toBe('Shop-1');
    expect(() => CryptoService.decryptBundle(bundle, 'wrong-pass')).toThrow();
  });
});
