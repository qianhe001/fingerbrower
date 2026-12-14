import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export class CryptoService {
  private readonly masterKey: Buffer;

  constructor(dataDir?: string, safeStorage?: SafeStorageLike) {
    const envKey = process.env.AEGIS_MASTER_KEY;
    if (envKey) {
      this.masterKey = crypto.createHash('sha256').update(envKey).digest();
      return;
    }

    if (!dataDir) {
      this.masterKey = crypto.randomBytes(32);
      return;
    }

    fs.mkdirSync(dataDir, { recursive: true });
    const keyPath = path.join(dataDir, 'master.key');
    const safeKeyPath = path.join(dataDir, 'master.key.dpapi');

    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      if (fs.existsSync(safeKeyPath)) {
        const raw = fs.readFileSync(safeKeyPath);
        const hex = safeStorage.decryptString(raw);
        this.masterKey = Buffer.from(hex, 'hex');
        return;
      }
      if (fs.existsSync(keyPath)) {
        const hex = fs.readFileSync(keyPath, 'utf8').trim();
        this.masterKey = Buffer.from(hex, 'hex');
        return;
      }
      const generated = crypto.randomBytes(32);
      const encrypted = safeStorage.encryptString(generated.toString('hex'));
      fs.writeFileSync(safeKeyPath, encrypted, { mode: 0o600 });
      this.masterKey = generated;
      return;
    }

    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === 32) {
        this.masterKey = buf;
        return;
      }
    }

    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
    this.masterKey = generated;
  }

  encrypt(plaintext: string): string {
    if (!plaintext) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(ciphertext: string): string {
    if (!ciphertext) return '';
    if (!ciphertext.startsWith('v1:')) {
      throw new Error('Unsupported ciphertext format');
    }
    const parts = ciphertext.split(':');
    if (parts.length !== 4) {
      throw new Error('Malformed encrypted payload');
    }
    const [, ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  }

  static hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt:${salt}:${derived}`;
  }

  static verifyPassword(password: string, stored: string): boolean {
    const parts = stored.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, hashHex] = parts;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(password, salt, 64);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  }

  static hashApiKey(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  static generateApiKey(): { rawKey: string; prefix: string; hash: string } {
    const token = crypto.randomBytes(24).toString('hex');
    const rawKey = `aegis_live_${token}`;
    return {
      rawKey,
      prefix: rawKey.slice(0, 16),
      hash: CryptoService.hashApiKey(rawKey),
    };
  }

  static encryptBundle(payload: unknown, passphrase: string): string {
    if (!passphrase || passphrase.length < 4) {
      throw new Error('导出加密包密码至少需要 4 位字符');
    }
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(passphrase, salt, 32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const json = JSON.stringify(payload);
    const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      format: 'AEGIS_ENCRYPTED_BUNDLE_V1',
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    });
  }

  static decryptBundle<T = unknown>(bundleText: string, passphrase: string): T {
    const parsed = JSON.parse(bundleText) as {
      format: string;
      salt: string;
      iv: string;
      tag: string;
      data: string;
    };
    if (parsed.format !== 'AEGIS_ENCRYPTED_BUNDLE_V1') {
      throw new Error('无效的 AegisBrowser 加密数据包格式');
    }
    const salt = Buffer.from(parsed.salt, 'base64');
    const iv = Buffer.from(parsed.iv, 'base64');
    const tag = Buffer.from(parsed.tag, 'base64');
    const data = Buffer.from(parsed.data, 'base64');
    const key = crypto.scryptSync(passphrase, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    return JSON.parse(json) as T;
  }
}
