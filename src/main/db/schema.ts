import { CryptoService } from '../security/crypto';
import type { IDatabase } from './driver';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#4F46E5',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_group_access (
  user_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  PRIMARY KEY (user_id, group_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS proxies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  password_enc TEXT NOT NULL DEFAULT '',
  change_ip_url TEXT NOT NULL DEFAULT '',
  last_check_ip TEXT NOT NULL DEFAULT '',
  last_check_country TEXT NOT NULL DEFAULT '',
  last_check_region TEXT NOT NULL DEFAULT '',
  last_check_city TEXT NOT NULL DEFAULT '',
  last_check_timezone TEXT NOT NULL DEFAULT '',
  last_check_lat REAL,
  last_check_lon REAL,
  last_check_isp TEXT NOT NULL DEFAULT '',
  last_check_latency_ms INTEGER,
  last_check_status TEXT NOT NULL DEFAULT 'unknown',
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kernels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  version TEXT NOT NULL,
  executable_path TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  custom_flags_template TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extensions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1.0.0',
  description TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL,
  enabled_for_all INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  serial_number INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  group_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'General',
  username_account TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  startup_urls_json TEXT NOT NULL DEFAULT '[]',
  proxy_id TEXT,
  inline_proxy_enc TEXT NOT NULL DEFAULT '',
  kernel_id TEXT,
  extension_ids_json TEXT NOT NULL DEFAULT '[]',
  fingerprint_json TEXT NOT NULL,
  cookies_enc TEXT NOT NULL DEFAULT '',
  cookie_count INTEGER NOT NULL DEFAULT 0,
  last_launched_at TEXT,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (group_id) REFERENCES groups(id),
  FOREIGN KEY (proxy_id) REFERENCES proxies(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  group_id TEXT,
  result TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profiles_group ON profiles(group_id);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp);
`;

export async function initializeSchemaAndSeed(db: IDatabase): Promise<{ defaultApiKey?: string }> {
  await db.exec(SCHEMA_SQL);
  const now = new Date().toISOString();

  // Seed default group
  const existingGroup = await db.get<{ id: string }>('SELECT id FROM groups WHERE id = ?', ['grp-default']);
  if (!existingGroup) {
    await db.run(
      'INSERT INTO groups (id, name, description, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['grp-default', '默认分组', '企业全局默认环境分组', '#4F46E5', now, now]
    );
  }

  // Seed initial RBAC users if empty
  const userCountRow = await db.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM users');
  if (!userCountRow || Number(userCountRow.cnt) === 0) {
    await db.run(
      'INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['usr-owner', 'admin', '超级管理员', CryptoService.hashPassword('admin123'), 'owner', 1, now]
    );
    await db.run(
      'INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['usr-operator', 'operator', '运营专员 (演示)', CryptoService.hashPassword('operator123'), 'operator', 1, now]
    );
    await db.run(
      'INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['usr-viewer', 'auditor', '安全审计员 (演示)', CryptoService.hashPassword('auditor123'), 'viewer', 1, now]
    );

    await db.run('INSERT INTO user_group_access (user_id, group_id) VALUES (?, ?)', ['usr-operator', 'grp-default']);
    await db.run('INSERT INTO user_group_access (user_id, group_id) VALUES (?, ?)', ['usr-viewer', 'grp-default']);
  }

  // Seed default settings
  const defaultSettings: Record<string, string> = {
    localApiEnabled: 'true',
    localApiPort: '50325',
    requireApiKey: 'false',
    defaultPortScanProtection: 'true',
    defaultLaunchHeadless: 'false',
    autoSyncGeoIpOnLaunch: 'false',
  };
  for (const [k, v] of Object.entries(defaultSettings)) {
    const row = await db.get<{ key: string }>('SELECT key FROM settings WHERE key = ?', [k]);
    if (!row) {
      await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [k, v]);
    }
  }

  // Seed default API key if none exists
  let defaultApiKey: string | undefined;
  const keyCountRow = await db.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM api_keys');
  if (!keyCountRow || Number(keyCountRow.cnt) === 0) {
    const generated = CryptoService.generateApiKey();
    defaultApiKey = generated.rawKey;
    await db.run(
      'INSERT INTO api_keys (id, name, key_prefix, key_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['key-default', 'Default Automation Key', generated.prefix, generated.hash, 'usr-owner', now]
    );
  }

  return { defaultApiKey };
}
