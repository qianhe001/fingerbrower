import crypto from 'node:crypto';
import { generateFingerprint } from '@shared/fingerprint-generator';
import type {
  ApiKeyRecord,
  AppSettings,
  AuditLogRecord,
  BrowserProfile,
  CookieItem,
  ExtensionRecord,
  FingerprintConfig,
  KernelRecord,
  ProfileGroup,
  ProxyCheckResult,
  ProxyConfig,
  Role,
  TeamUser,
} from '@shared/types';
import { isGlobalScopeRole } from '@shared/permissions';
import { AuthActor, AuthorizationError, assertPermission, canAccessGroup } from '../security/auth';
import { CryptoService } from '../security/crypto';
import type { IDatabase } from './driver';

interface ProfileRow {
  id: string;
  serial_number: number;
  name: string;
  group_id: string;
  platform: string;
  username_account: string;
  notes: string;
  tags_json: string;
  startup_urls_json: string;
  proxy_id: string | null;
  inline_proxy_enc: string;
  kernel_id: string | null;
  extension_ids_json: string;
  fingerprint_json: string;
  cookies_enc: string;
  cookie_count: number;
  last_launched_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface ProxyRow {
  id: string;
  name: string;
  protocol: ProxyConfig['protocol'];
  host: string;
  port: number;
  username: string;
  password_enc: string;
  change_ip_url: string;
  last_check_ip: string;
  last_check_country: string;
  last_check_region: string;
  last_check_city: string;
  last_check_timezone: string;
  last_check_lat: number | null;
  last_check_lon: number | null;
  last_check_isp: string;
  last_check_latency_ms: number | null;
  last_check_status: 'ok' | 'error' | 'unknown';
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export class EnterpriseRepository {
  constructor(
    private readonly db: IDatabase,
    private readonly cryptoService: CryptoService
  ) {}

  private newId(prefix: string): string {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }

  async writeAuditLog(entry: {
    actor: Pick<AuthActor, 'id' | 'username' | 'role'>;
    action: string;
    targetType: string;
    targetId: string;
    groupId?: string | null;
    result: 'success' | 'denied' | 'error';
    details?: string;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO audit_logs (id, timestamp, actor_id, actor_username, actor_role, action, target_type, target_id, group_id, result, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        this.newId('aud'),
        new Date().toISOString(),
        entry.actor.id,
        entry.actor.username,
        entry.actor.role,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.groupId ?? null,
        entry.result,
        entry.details ?? '',
      ]
    );
  }

  async guard(
    actor: AuthActor,
    permission: Parameters<typeof assertPermission>[1],
    action: string,
    targetType: string,
    targetId: string,
    groupId?: string | null
  ): Promise<void> {
    try {
      assertPermission(actor, permission, groupId);
    } catch (err) {
      if (err instanceof AuthorizationError) {
        await this.writeAuditLog({
          actor,
          action,
          targetType,
          targetId,
          groupId,
          result: 'denied',
          details: err.message,
        });
      }
      throw err;
    }
  }

  // ---------------- Auth & Users ----------------

  async getUserById(userId: string): Promise<TeamUser | null> {
    const row = await this.db.get<{
      id: string;
      username: string;
      display_name: string;
      role: Role;
      is_active: number;
      last_login_at: string | null;
      created_at: string;
    }>('SELECT id, username, display_name, role, is_active, last_login_at, created_at FROM users WHERE id = ?', [userId]);
    if (!row) return null;
    const groups = await this.db.all<{ group_id: string }>(
      'SELECT group_id FROM user_group_access WHERE user_id = ?',
      [row.id]
    );
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      groupIds: groups.map((g) => g.group_id),
      isActive: Boolean(row.is_active),
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
    };
  }

  async getSystemActor(): Promise<AuthActor> {
    const owner = await this.db.get<{
      id: string;
      username: string;
      display_name: string;
      role: Role;
    }>("SELECT id, username, display_name, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1");
    if (owner) {
      return {
        id: owner.id,
        username: owner.username,
        displayName: owner.display_name,
        role: owner.role,
        groupIds: [],
      };
    }
    return { id: 'system', username: 'system', displayName: 'System', role: 'owner', groupIds: [] };
  }

  async authenticate(username: string, password: string): Promise<TeamUser | null> {
    const row = await this.db.get<{
      id: string;
      username: string;
      display_name: string;
      password_hash: string;
      role: Role;
      is_active: number;
      created_at: string;
    }>('SELECT * FROM users WHERE username = ?', [username]);
    if (!row || !row.is_active) return null;
    if (!CryptoService.verifyPassword(password, row.password_hash)) return null;
    const now = new Date().toISOString();
    await this.db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [now, row.id]);
    const user = await this.getUserById(row.id);
    if (user) {
      await this.writeAuditLog({
        actor: { id: user.id, username: user.username, role: user.role },
        action: 'auth.login',
        targetType: 'user',
        targetId: user.id,
        result: 'success',
        details: `用户 ${user.username} 登录控制台`,
      });
    }
    return user;
  }

  async listUsers(actor: AuthActor): Promise<TeamUser[]> {
    await this.guard(actor, 'team:manage', 'team.list', 'user', '*');
    const rows = await this.db.all<{
      id: string;
      username: string;
      display_name: string;
      role: Role;
      is_active: number;
      last_login_at: string | null;
      created_at: string;
    }>('SELECT id, username, display_name, role, is_active, last_login_at, created_at FROM users ORDER BY created_at ASC');

    const result: TeamUser[] = [];
    for (const r of rows) {
      const groups = await this.db.all<{ group_id: string }>(
        'SELECT group_id FROM user_group_access WHERE user_id = ?',
        [r.id]
      );
      result.push({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        groupIds: groups.map((g) => g.group_id),
        isActive: Boolean(r.is_active),
        lastLoginAt: r.last_login_at,
        createdAt: r.created_at,
      });
    }
    return result;
  }

  async listSwitchableUsers(): Promise<Pick<TeamUser, 'id' | 'username' | 'displayName' | 'role'>[]> {
    const rows = await this.db.all<{ id: string; username: string; display_name: string; role: Role }>(
      'SELECT id, username, display_name, role FROM users WHERE is_active = 1 ORDER BY created_at ASC'
    );
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      role: r.role,
    }));
  }

  async createUser(
    actor: AuthActor,
    input: { username: string; displayName: string; password: string; role: Role; groupIds: string[] }
  ): Promise<TeamUser> {
    await this.guard(actor, 'team:manage', 'team.create_user', 'user', input.username);
    const id = this.newId('usr');
    const now = new Date().toISOString();
    await this.db.transaction(async () => {
      await this.db.run(
        'INSERT INTO users (id, username, display_name, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, input.username.trim(), input.displayName.trim(), CryptoService.hashPassword(input.password), input.role, 1, now]
      );
      for (const gid of input.groupIds) {
        await this.db.run('INSERT OR IGNORE INTO user_group_access (user_id, group_id) VALUES (?, ?)', [id, gid]);
      }
    });
    await this.writeAuditLog({
      actor,
      action: 'team.create_user',
      targetType: 'user',
      targetId: id,
      result: 'success',
      details: `创建成员 ${input.username} (${input.role})`,
    });
    return (await this.getUserById(id))!;
  }

  async updateUserAccess(
    actor: AuthActor,
    userId: string,
    input: { role?: Role; displayName?: string; groupIds?: string[]; isActive?: boolean; password?: string }
  ): Promise<TeamUser> {
    await this.guard(actor, 'team:manage', 'team.update_user', 'user', userId);
    const existing = await this.getUserById(userId);
    if (!existing) throw new Error('成员不存在');

    await this.db.transaction(async () => {
      if (input.role !== undefined || input.displayName !== undefined || input.isActive !== undefined) {
        await this.db.run(
          'UPDATE users SET role = ?, display_name = ?, is_active = ? WHERE id = ?',
          [
            input.role ?? existing.role,
            input.displayName ?? existing.displayName,
            input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive ? 1 : 0,
            userId,
          ]
        );
      }
      if (input.password) {
        await this.db.run('UPDATE users SET password_hash = ? WHERE id = ?', [
          CryptoService.hashPassword(input.password),
          userId,
        ]);
      }
      if (input.groupIds) {
        await this.db.run('DELETE FROM user_group_access WHERE user_id = ?', [userId]);
        for (const gid of input.groupIds) {
          await this.db.run('INSERT OR IGNORE INTO user_group_access (user_id, group_id) VALUES (?, ?)', [userId, gid]);
        }
      }
    });

    await this.writeAuditLog({
      actor,
      action: 'team.update_user',
      targetType: 'user',
      targetId: userId,
      result: 'success',
      details: `更新成员权限 ${existing.username} -> role=${input.role ?? existing.role}`,
    });

    return (await this.getUserById(userId))!;
  }

  // ---------------- Groups ----------------

  async listGroups(actor: AuthActor): Promise<ProfileGroup[]> {
    await this.guard(actor, 'profile:read', 'group.list', 'group', '*');
    const rows = await this.db.all<{
      id: string;
      name: string;
      description: string;
      color: string;
      created_at: string;
      updated_at: string;
      profile_count: number;
    }>(
      `SELECT g.*, (SELECT COUNT(*) FROM profiles p WHERE p.group_id = g.id) AS profile_count
       FROM groups g ORDER BY g.created_at ASC`
    );
    return rows
      .filter((r) => canAccessGroup(actor, r.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        color: r.color,
        profileCount: Number(r.profile_count),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  async createGroup(
    actor: AuthActor,
    input: { name: string; description?: string; color?: string }
  ): Promise<ProfileGroup> {
    await this.guard(actor, 'group:manage', 'group.create', 'group', input.name);
    const id = this.newId('grp');
    const now = new Date().toISOString();
    await this.db.run(
      'INSERT INTO groups (id, name, description, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, input.name.trim(), input.description ?? '', input.color ?? '#4F46E5', now, now]
    );
    await this.writeAuditLog({
      actor,
      action: 'group.create',
      targetType: 'group',
      targetId: id,
      groupId: id,
      result: 'success',
      details: `创建分组 ${input.name}`,
    });
    return {
      id,
      name: input.name.trim(),
      description: input.description ?? '',
      color: input.color ?? '#4F46E5',
      profileCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  async updateGroup(
    actor: AuthActor,
    groupId: string,
    input: { name?: string; description?: string; color?: string }
  ): Promise<void> {
    await this.guard(actor, 'group:manage', 'group.update', 'group', groupId, groupId);
    const existing = await this.db.get<{ name: string; description: string; color: string }>(
      'SELECT name, description, color FROM groups WHERE id = ?',
      [groupId]
    );
    if (!existing) throw new Error('分组不存在');
    await this.db.run('UPDATE groups SET name = ?, description = ?, color = ?, updated_at = ? WHERE id = ?', [
      input.name ?? existing.name,
      input.description ?? existing.description,
      input.color ?? existing.color,
      new Date().toISOString(),
      groupId,
    ]);
    await this.writeAuditLog({
      actor,
      action: 'group.update',
      targetType: 'group',
      targetId: groupId,
      groupId,
      result: 'success',
      details: `更新分组 ${input.name ?? existing.name}`,
    });
  }

  async deleteGroup(actor: AuthActor, groupId: string): Promise<void> {
    await this.guard(actor, 'group:manage', 'group.delete', 'group', groupId, groupId);
    if (groupId === 'grp-default') throw new Error('默认分组不可删除');
    await this.db.transaction(async () => {
      await this.db.run("UPDATE profiles SET group_id = 'grp-default' WHERE group_id = ?", [groupId]);
      await this.db.run('DELETE FROM groups WHERE id = ?', [groupId]);
    });
    await this.writeAuditLog({
      actor,
      action: 'group.delete',
      targetType: 'group',
      targetId: groupId,
      result: 'success',
      details: `删除分组 ${groupId}（环境已迁移至默认分组）`,
    });
  }

  // ---------------- Proxies ----------------

  private mapProxyRow(row: ProxyRow, includeSecret: boolean): ProxyConfig {
    let password = '';
    if (includeSecret && row.password_enc) {
      try {
        password = this.cryptoService.decrypt(row.password_enc);
      } catch {
        password = '';
      }
    } else if (row.password_enc) {
      password = '••••••••';
    }

    return {
      id: row.id,
      name: row.name,
      protocol: row.protocol,
      host: row.host,
      port: Number(row.port),
      username: row.username,
      password,
      changeIpUrl: row.change_ip_url,
      lastCheckIp: row.last_check_ip,
      lastCheckCountry: row.last_check_country,
      lastCheckRegion: row.last_check_region,
      lastCheckCity: row.last_check_city,
      lastCheckTimezone: row.last_check_timezone,
      lastCheckLat: row.last_check_lat ?? undefined,
      lastCheckLon: row.last_check_lon ?? undefined,
      lastCheckIsp: row.last_check_isp,
      lastCheckLatencyMs: row.last_check_latency_ms ?? undefined,
      lastCheckStatus: row.last_check_status,
      lastCheckedAt: row.last_checked_at ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async listProxies(actor: AuthActor): Promise<(ProxyConfig & { profileCount: number })[]> {
    await this.guard(actor, 'proxy:read', 'proxy.list', 'proxy', '*');
    const includeSecret = isGlobalScopeRole(actor.role);
    const rows = await this.db.all<ProxyRow & { profile_count: number }>(
      `SELECT pr.*, (SELECT COUNT(*) FROM profiles p WHERE p.proxy_id = pr.id) AS profile_count
       FROM proxies pr ORDER BY pr.created_at DESC`
    );
    return rows.map((r) => ({
      ...this.mapProxyRow(r, includeSecret),
      profileCount: Number(r.profile_count),
    }));
  }

  async getProxyInternal(proxyId: string): Promise<ProxyConfig | null> {
    const row = await this.db.get<ProxyRow>('SELECT * FROM proxies WHERE id = ?', [proxyId]);
    if (!row) return null;
    return this.mapProxyRow(row, true);
  }

  async createProxy(actor: AuthActor, input: ProxyConfig): Promise<ProxyConfig> {
    await this.guard(actor, 'proxy:manage', 'proxy.create', 'proxy', `${input.host}:${input.port}`);
    const id = input.id || this.newId('prx');
    const now = new Date().toISOString();
    const pwdEnc = input.password ? this.cryptoService.encrypt(input.password) : '';
    await this.db.run(
      `INSERT INTO proxies (id, name, protocol, host, port, username, password_enc, change_ip_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name || `${input.protocol.toUpperCase()} ${input.host}:${input.port}`,
        input.protocol,
        input.host.trim(),
        Number(input.port),
        input.username ?? '',
        pwdEnc,
        input.changeIpUrl ?? '',
        now,
        now,
      ]
    );
    await this.writeAuditLog({
      actor,
      action: 'proxy.create',
      targetType: 'proxy',
      targetId: id,
      result: 'success',
      details: `新增代理 ${input.protocol}://${input.host}:${input.port}`,
    });
    return (await this.getProxyInternal(id))!;
  }

  async updateProxy(actor: AuthActor, proxyId: string, input: Partial<ProxyConfig>): Promise<ProxyConfig> {
    await this.guard(actor, 'proxy:manage', 'proxy.update', 'proxy', proxyId);
    const existing = await this.getProxyInternal(proxyId);
    if (!existing) throw new Error('代理不存在');
    const nextPwd =
      input.password !== undefined && input.password !== '••••••••' ? input.password : existing.password || '';
    const pwdEnc = nextPwd ? this.cryptoService.encrypt(nextPwd) : '';
    await this.db.run(
      `UPDATE proxies SET name = ?, protocol = ?, host = ?, port = ?, username = ?, password_enc = ?, change_ip_url = ?, updated_at = ?
       WHERE id = ?`,
      [
        input.name ?? existing.name ?? '',
        input.protocol ?? existing.protocol,
        (input.host ?? existing.host).trim(),
        Number(input.port ?? existing.port),
        input.username ?? existing.username ?? '',
        pwdEnc,
        input.changeIpUrl ?? existing.changeIpUrl ?? '',
        new Date().toISOString(),
        proxyId,
      ]
    );
    await this.writeAuditLog({
      actor,
      action: 'proxy.update',
      targetType: 'proxy',
      targetId: proxyId,
      result: 'success',
      details: `更新代理 ${proxyId}`,
    });
    return (await this.getProxyInternal(proxyId))!;
  }

  async saveProxyCheckResult(proxyId: string, check: ProxyCheckResult): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      `UPDATE proxies SET
        last_check_ip = ?, last_check_country = ?, last_check_region = ?, last_check_city = ?,
        last_check_timezone = ?, last_check_lat = ?, last_check_lon = ?, last_check_isp = ?,
        last_check_latency_ms = ?, last_check_status = ?, last_checked_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        check.ip ?? '',
        check.countryCode ? `${check.country || ''} (${check.countryCode})`.trim() : check.country ?? '',
        check.region ?? '',
        check.city ?? '',
        check.timezone ?? '',
        check.latitude ?? null,
        check.longitude ?? null,
        check.isp ?? '',
        check.latencyMs ?? null,
        check.ok ? 'ok' : 'error',
        now,
        now,
        proxyId,
      ]
    );
  }

  async deleteProxy(actor: AuthActor, proxyId: string): Promise<void> {
    await this.guard(actor, 'proxy:manage', 'proxy.delete', 'proxy', proxyId);
    await this.db.run('DELETE FROM proxies WHERE id = ?', [proxyId]);
    await this.writeAuditLog({
      actor,
      action: 'proxy.delete',
      targetType: 'proxy',
      targetId: proxyId,
      result: 'success',
      details: `删除代理 ${proxyId}`,
    });
  }

  // ---------------- Profiles ----------------

  private mapProfileRow(row: ProfileRow, includeSecrets: boolean): BrowserProfile {
    let inlineProxy: ProxyConfig | null = null;
    if (row.inline_proxy_enc) {
      try {
        const parsed = JSON.parse(this.cryptoService.decrypt(row.inline_proxy_enc)) as ProxyConfig;
        if (!includeSecrets && parsed.password) {
          parsed.password = '••••••••';
        }
        inlineProxy = parsed;
      } catch {
        inlineProxy = null;
      }
    }

    let cookies: CookieItem[] | undefined;
    if (includeSecrets && row.cookies_enc) {
      try {
        cookies = JSON.parse(this.cryptoService.decrypt(row.cookies_enc)) as CookieItem[];
      } catch {
        cookies = [];
      }
    }

    return {
      id: row.id,
      serialNumber: Number(row.serial_number),
      name: row.name,
      groupId: row.group_id,
      platform: row.platform,
      usernameAccount: row.username_account,
      notes: row.notes,
      tags: JSON.parse(row.tags_json || '[]') as string[],
      startupUrls: JSON.parse(row.startup_urls_json || '[]') as string[],
      proxyId: row.proxy_id,
      inlineProxy,
      kernelId: row.kernel_id,
      extensionIds: JSON.parse(row.extension_ids_json || '[]') as string[],
      fingerprint: JSON.parse(row.fingerprint_json) as FingerprintConfig,
      cookies,
      cookieCount: Number(row.cookie_count || 0),
      lastLaunchedAt: row.last_launched_at,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async listProfiles(actor: AuthActor, groupId?: string): Promise<BrowserProfile[]> {
    await this.guard(actor, 'profile:read', 'profile.list', 'profile', '*', groupId);
    const rows = groupId
      ? await this.db.all<ProfileRow>('SELECT * FROM profiles WHERE group_id = ? ORDER BY serial_number ASC', [groupId])
      : await this.db.all<ProfileRow>('SELECT * FROM profiles ORDER BY serial_number ASC');

    return rows
      .filter((r) => canAccessGroup(actor, r.group_id))
      .map((r) => this.mapProfileRow(r, false));
  }

  async getProfile(actor: AuthActor, profileId: string, includeSecrets = false): Promise<BrowserProfile | null> {
    const row = await this.db.get<ProfileRow>('SELECT * FROM profiles WHERE id = ?', [profileId]);
    if (!row) return null;
    await this.guard(actor, 'profile:read', 'profile.read', 'profile', profileId, row.group_id);
    if (includeSecrets) {
      await this.guard(actor, 'profile:cookies_export', 'profile.read_secrets', 'profile', profileId, row.group_id);
    }
    return this.mapProfileRow(row, includeSecrets);
  }

  async getProfileInternal(profileId: string): Promise<BrowserProfile | null> {
    const row = await this.db.get<ProfileRow>('SELECT * FROM profiles WHERE id = ?', [profileId]);
    if (!row) return null;
    return this.mapProfileRow(row, true);
  }

  private async nextSerialNumber(): Promise<number> {
    const row = await this.db.get<{ max_sn: number | null }>('SELECT MAX(serial_number) AS max_sn FROM profiles');
    return row && row.max_sn ? Number(row.max_sn) + 1 : 1001;
  }

  async createProfile(
    actor: AuthActor,
    input: Partial<BrowserProfile> & { name: string }
  ): Promise<BrowserProfile> {
    const groupId = input.groupId || 'grp-default';
    await this.guard(actor, 'profile:create', 'profile.create', 'profile', input.name, groupId);

    const id = input.id || this.newId('prf');
    const serialNumber = await this.nextSerialNumber();
    const now = new Date().toISOString();
    const fingerprint = input.fingerprint || generateFingerprint();
    const cookies = input.cookies || [];
    const cookiesEnc = cookies.length ? this.cryptoService.encrypt(JSON.stringify(cookies)) : '';
    const inlineProxyEnc = input.inlineProxy
      ? this.cryptoService.encrypt(JSON.stringify(input.inlineProxy))
      : '';

    await this.db.run(
      `INSERT INTO profiles (
        id, serial_number, name, group_id, platform, username_account, notes,
        tags_json, startup_urls_json, proxy_id, inline_proxy_enc, kernel_id,
        extension_ids_json, fingerprint_json, cookies_enc, cookie_count,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        serialNumber,
        input.name.trim(),
        groupId,
        input.platform || 'General',
        input.usernameAccount || '',
        input.notes || '',
        JSON.stringify(input.tags || []),
        JSON.stringify(input.startupUrls || []),
        input.proxyId || null,
        inlineProxyEnc,
        input.kernelId || null,
        JSON.stringify(input.extensionIds || []),
        JSON.stringify(fingerprint),
        cookiesEnc,
        cookies.length,
        actor.username,
        now,
        now,
      ]
    );

    await this.writeAuditLog({
      actor,
      action: 'profile.create',
      targetType: 'profile',
      targetId: id,
      groupId,
      result: 'success',
      details: `创建浏览器环境 #${serialNumber} ${input.name} (${fingerprint.os})`,
    });

    return (await this.getProfileInternal(id))!;
  }

  async updateProfile(
    actor: AuthActor,
    profileId: string,
    patch: Partial<BrowserProfile>
  ): Promise<BrowserProfile> {
    const existing = await this.getProfileInternal(profileId);
    if (!existing) throw new Error('环境不存在');
    const targetGroup = patch.groupId || existing.groupId;
    await this.guard(actor, 'profile:update', 'profile.update', 'profile', profileId, existing.groupId);
    if (targetGroup !== existing.groupId) {
      await this.guard(actor, 'profile:update', 'profile.move_group', 'profile', profileId, targetGroup);
    }

    let inlineProxyEnc = '';
    if (patch.inlineProxy !== undefined) {
      if (patch.inlineProxy) {
        const mergedProxy = { ...patch.inlineProxy };
        if (mergedProxy.password === '••••••••' && existing.inlineProxy?.password) {
          mergedProxy.password = existing.inlineProxy.password;
        }
        inlineProxyEnc = this.cryptoService.encrypt(JSON.stringify(mergedProxy));
      }
    } else if (existing.inlineProxy) {
      inlineProxyEnc = this.cryptoService.encrypt(JSON.stringify(existing.inlineProxy));
    }

    const nextCookies = patch.cookies !== undefined ? patch.cookies : existing.cookies || [];
    const cookiesEnc = nextCookies.length ? this.cryptoService.encrypt(JSON.stringify(nextCookies)) : '';
    const now = new Date().toISOString();

    await this.db.run(
      `UPDATE profiles SET
        name = ?, group_id = ?, platform = ?, username_account = ?, notes = ?,
        tags_json = ?, startup_urls_json = ?, proxy_id = ?, inline_proxy_enc = ?,
        kernel_id = ?, extension_ids_json = ?, fingerprint_json = ?,
        cookies_enc = ?, cookie_count = ?, updated_at = ?
       WHERE id = ?`,
      [
        patch.name ?? existing.name,
        targetGroup,
        patch.platform ?? existing.platform,
        patch.usernameAccount ?? existing.usernameAccount ?? '',
        patch.notes ?? existing.notes,
        JSON.stringify(patch.tags ?? existing.tags),
        JSON.stringify(patch.startupUrls ?? existing.startupUrls),
        patch.proxyId !== undefined ? patch.proxyId : existing.proxyId ?? null,
        inlineProxyEnc,
        patch.kernelId !== undefined ? patch.kernelId : existing.kernelId ?? null,
        JSON.stringify(patch.extensionIds ?? existing.extensionIds),
        JSON.stringify(patch.fingerprint ?? existing.fingerprint),
        cookiesEnc,
        nextCookies.length,
        now,
        profileId,
      ]
    );

    await this.writeAuditLog({
      actor,
      action: 'profile.update',
      targetType: 'profile',
      targetId: profileId,
      groupId: targetGroup,
      result: 'success',
      details: `更新环境 #${existing.serialNumber} ${patch.name ?? existing.name}`,
    });

    return (await this.getProfileInternal(profileId))!;
  }

  async saveProfileCookiesInternal(profileId: string, cookies: CookieItem[]): Promise<void> {
    const cookiesEnc = cookies.length ? this.cryptoService.encrypt(JSON.stringify(cookies)) : '';
    await this.db.run('UPDATE profiles SET cookies_enc = ?, cookie_count = ?, updated_at = ? WHERE id = ?', [
      cookiesEnc,
      cookies.length,
      new Date().toISOString(),
      profileId,
    ]);
  }

  async markProfileLaunchedInternal(profileId: string): Promise<void> {
    await this.db.run('UPDATE profiles SET last_launched_at = ? WHERE id = ?', [
      new Date().toISOString(),
      profileId,
    ]);
  }

  async deleteProfile(actor: AuthActor, profileId: string): Promise<void> {
    const existing = await this.getProfileInternal(profileId);
    if (!existing) return;
    await this.guard(actor, 'profile:delete', 'profile.delete', 'profile', profileId, existing.groupId);
    await this.db.run('DELETE FROM profiles WHERE id = ?', [profileId]);
    await this.writeAuditLog({
      actor,
      action: 'profile.delete',
      targetType: 'profile',
      targetId: profileId,
      groupId: existing.groupId,
      result: 'success',
      details: `删除环境 #${existing.serialNumber} ${existing.name}`,
    });
  }

  async exportEncryptedProfiles(actor: AuthActor, profileIds: string[], passphrase: string): Promise<string> {
    const exported: BrowserProfile[] = [];
    for (const id of profileIds) {
      const p = await this.getProfile(actor, id, true);
      if (p) exported.push(p);
    }
    if (!exported.length) throw new Error('未选择可导出的环境');
    const blob = CryptoService.encryptBundle({ exportedAt: new Date().toISOString(), profiles: exported }, passphrase);
    await this.writeAuditLog({
      actor,
      action: 'profile.export_bundle',
      targetType: 'profile',
      targetId: profileIds.join(','),
      result: 'success',
      details: `加密导出 ${exported.length} 个环境配置与 Cookie`,
    });
    return blob;
  }

  async importEncryptedProfiles(actor: AuthActor, bundleText: string, passphrase: string, targetGroupId?: string): Promise<BrowserProfile[]> {
    const groupId = targetGroupId || 'grp-default';
    await this.guard(actor, 'profile:create', 'profile.import_bundle', 'profile', '*', groupId);
    const decoded = CryptoService.decryptBundle<{ profiles: BrowserProfile[] }>(bundleText, passphrase);
    const created: BrowserProfile[] = [];
    for (const item of decoded.profiles || []) {
      const p = await this.createProfile(actor, {
        name: `${item.name} (导入)`,
        groupId,
        platform: item.platform,
        usernameAccount: item.usernameAccount,
        notes: item.notes,
        tags: item.tags,
        startupUrls: item.startupUrls,
        inlineProxy: item.inlineProxy,
        fingerprint: item.fingerprint,
        cookies: item.cookies,
      });
      created.push(p);
    }
    return created;
  }

  // ---------------- Extensions ----------------

  async listExtensions(actor: AuthActor): Promise<ExtensionRecord[]> {
    await this.guard(actor, 'profile:read', 'extension.list', 'extension', '*');
    const rows = await this.db.all<{
      id: string;
      name: string;
      version: string;
      description: string;
      path: string;
      enabled_for_all: number;
      created_at: string;
    }>('SELECT * FROM extensions ORDER BY created_at DESC');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      version: r.version,
      description: r.description,
      path: r.path,
      enabledForAll: Boolean(r.enabled_for_all),
      createdAt: r.created_at,
    }));
  }

  async listExtensionsInternal(): Promise<ExtensionRecord[]> {
    const rows = await this.db.all<{
      id: string;
      name: string;
      version: string;
      description: string;
      path: string;
      enabled_for_all: number;
      created_at: string;
    }>('SELECT * FROM extensions ORDER BY created_at DESC');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      version: r.version,
      description: r.description,
      path: r.path,
      enabledForAll: Boolean(r.enabled_for_all),
      createdAt: r.created_at,
    }));
  }

  async createExtension(
    actor: AuthActor,
    input: { name: string; version: string; description: string; path: string; enabledForAll?: boolean }
  ): Promise<ExtensionRecord> {
    await this.guard(actor, 'extension:manage', 'extension.create', 'extension', input.name);
    const id = this.newId('ext');
    const now = new Date().toISOString();
    await this.db.run(
      'INSERT INTO extensions (id, name, version, description, path, enabled_for_all, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, input.name, input.version, input.description, input.path, input.enabledForAll ? 1 : 0, now]
    );
    await this.writeAuditLog({
      actor,
      action: 'extension.create',
      targetType: 'extension',
      targetId: id,
      result: 'success',
      details: `添加扩展 ${input.name} (${input.version})`,
    });
    return {
      id,
      name: input.name,
      version: input.version,
      description: input.description,
      path: input.path,
      enabledForAll: Boolean(input.enabledForAll),
      createdAt: now,
    };
  }

  async toggleExtensionGlobal(actor: AuthActor, extId: string, enabledForAll: boolean): Promise<void> {
    await this.guard(actor, 'extension:manage', 'extension.toggle', 'extension', extId);
    await this.db.run('UPDATE extensions SET enabled_for_all = ? WHERE id = ?', [enabledForAll ? 1 : 0, extId]);
  }

  async deleteExtension(actor: AuthActor, extId: string): Promise<void> {
    await this.guard(actor, 'extension:manage', 'extension.delete', 'extension', extId);
    await this.db.run('DELETE FROM extensions WHERE id = ?', [extId]);
  }

  // ---------------- Kernels ----------------

  async listKernelsInternal(): Promise<KernelRecord[]> {
    const rows = await this.db.all<{
      id: string;
      name: string;
      type: KernelRecord['type'];
      version: string;
      executable_path: string;
      is_default: number;
      custom_flags_template: string;
      created_at: string;
    }>('SELECT * FROM kernels ORDER BY is_default DESC, created_at ASC');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      version: r.version,
      executablePath: r.executable_path,
      isDefault: Boolean(r.is_default),
      customFlagsTemplate: r.custom_flags_template,
      createdAt: r.created_at,
    }));
  }

  async upsertDetectedKernelInternal(input: {
    id: string;
    name: string;
    type: KernelRecord['type'];
    version: string;
    executablePath: string;
    isDefault?: boolean;
  }): Promise<void> {
    const existing = await this.db.get<{ id: string }>('SELECT id FROM kernels WHERE executable_path = ?', [
      input.executablePath,
    ]);
    if (existing) {
      await this.db.run('UPDATE kernels SET version = ?, name = ? WHERE id = ?', [
        input.version,
        input.name,
        existing.id,
      ]);
      return;
    }
    const anyDefault = await this.db.get<{ id: string }>('SELECT id FROM kernels WHERE is_default = 1');
    const setDefault = !anyDefault && input.isDefault ? 1 : 0;
    await this.db.run(
      'INSERT INTO kernels (id, name, type, version, executable_path, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [input.id, input.name, input.type, input.version, input.executablePath, setDefault, new Date().toISOString()]
    );
  }

  async registerCustomKernel(
    actor: AuthActor,
    input: { name: string; type: KernelRecord['type']; version: string; executablePath: string; customFlagsTemplate?: string }
  ): Promise<KernelRecord> {
    await this.guard(actor, 'kernel:manage', 'kernel.register', 'kernel', input.name);
    const id = this.newId('krn');
    const now = new Date().toISOString();
    await this.db.run(
      'INSERT INTO kernels (id, name, type, version, executable_path, is_default, custom_flags_template, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, input.name, input.type, input.version, input.executablePath, 0, input.customFlagsTemplate ?? '', now]
    );
    await this.writeAuditLog({
      actor,
      action: 'kernel.register',
      targetType: 'kernel',
      targetId: id,
      result: 'success',
      details: `注册内核 ${input.name} (${input.version})`,
    });
    return {
      id,
      name: input.name,
      type: input.type,
      version: input.version,
      executablePath: input.executablePath,
      isDefault: false,
      customFlagsTemplate: input.customFlagsTemplate,
      createdAt: now,
    };
  }

  async setDefaultKernel(actor: AuthActor, kernelId: string): Promise<void> {
    await this.guard(actor, 'kernel:manage', 'kernel.set_default', 'kernel', kernelId);
    await this.db.transaction(async () => {
      await this.db.run('UPDATE kernels SET is_default = 0');
      await this.db.run('UPDATE kernels SET is_default = 1 WHERE id = ?', [kernelId]);
    });
  }

  async deleteKernel(actor: AuthActor, kernelId: string): Promise<void> {
    await this.guard(actor, 'kernel:manage', 'kernel.delete', 'kernel', kernelId);
    await this.db.run('DELETE FROM kernels WHERE id = ?', [kernelId]);
  }

  // ---------------- Audit Logs ----------------

  async listAuditLogs(actor: AuthActor, limit = 200): Promise<AuditLogRecord[]> {
    await this.guard(actor, 'audit:read', 'audit.list', 'audit', '*');
    const rows = await this.db.all<{
      id: string;
      timestamp: string;
      actor_id: string;
      actor_username: string;
      actor_role: Role;
      action: string;
      target_type: string;
      target_id: string;
      group_id: string | null;
      result: 'success' | 'denied' | 'error';
      details: string;
    }>('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?', [limit]);

    return rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actorId: r.actor_id,
      actorUsername: r.actor_username,
      actorRole: r.actor_role,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      groupId: r.group_id,
      result: r.result,
      details: r.details,
    }));
  }

  // ---------------- API Keys & Settings ----------------

  async listApiKeys(actor: AuthActor): Promise<ApiKeyRecord[]> {
    await this.guard(actor, 'api:manage', 'api.list_keys', 'api_key', '*');
    const rows = await this.db.all<{
      id: string;
      name: string;
      key_prefix: string;
      created_by: string;
      last_used_at: string | null;
      revoked_at: string | null;
      created_at: string;
    }>('SELECT id, name, key_prefix, created_by, last_used_at, revoked_at, created_at FROM api_keys ORDER BY created_at DESC');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      keyPrefix: r.key_prefix,
      createdBy: r.created_by,
      lastUsedAt: r.last_used_at,
      revokedAt: r.revoked_at,
      createdAt: r.created_at,
    }));
  }

  async createApiKey(actor: AuthActor, name: string): Promise<ApiKeyRecord> {
    await this.guard(actor, 'api:manage', 'api.create_key', 'api_key', name);
    const id = this.newId('key');
    const generated = CryptoService.generateApiKey();
    const now = new Date().toISOString();
    await this.db.run(
      'INSERT INTO api_keys (id, name, key_prefix, key_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, name.trim(), generated.prefix, generated.hash, actor.id, now]
    );
    await this.writeAuditLog({
      actor,
      action: 'api.create_key',
      targetType: 'api_key',
      targetId: id,
      result: 'success',
      details: `生成 Local API 密钥 ${name}`,
    });
    return {
      id,
      name: name.trim(),
      keyPrefix: generated.prefix,
      keyValue: generated.rawKey,
      createdBy: actor.id,
      createdAt: now,
    };
  }

  async revokeApiKey(actor: AuthActor, keyId: string): Promise<void> {
    await this.guard(actor, 'api:manage', 'api.revoke_key', 'api_key', keyId);
    await this.db.run('UPDATE api_keys SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), keyId]);
    await this.writeAuditLog({
      actor,
      action: 'api.revoke_key',
      targetType: 'api_key',
      targetId: keyId,
      result: 'success',
      details: `吊销 Local API 密钥 ${keyId}`,
    });
  }

  async verifyApiKey(rawKey: string): Promise<boolean> {
    if (!rawKey) return false;
    const hash = CryptoService.hashApiKey(rawKey);
    const row = await this.db.get<{ id: string }>(
      'SELECT id FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL',
      [hash]
    );
    if (!row) return false;
    await this.db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
    return true;
  }

  async getSettingsInternal(): Promise<AppSettings> {
    const rows = await this.db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      localApiEnabled: map.get('localApiEnabled') !== 'false',
      localApiPort: Number(map.get('localApiPort') || 50325),
      requireApiKey: map.get('requireApiKey') === 'true',
      defaultPortScanProtection: map.get('defaultPortScanProtection') !== 'false',
      defaultLaunchHeadless: map.get('defaultLaunchHeadless') === 'true',
      autoSyncGeoIpOnLaunch: map.get('autoSyncGeoIpOnLaunch') === 'true',
      dbDriver: this.db.driverName,
    };
  }

  async updateSettings(actor: AuthActor, patch: Partial<AppSettings>): Promise<AppSettings> {
    await this.guard(actor, 'settings:manage', 'settings.update', 'settings', 'global');
    const entries: [string, string][] = [];
    if (patch.localApiEnabled !== undefined) entries.push(['localApiEnabled', String(patch.localApiEnabled)]);
    if (patch.localApiPort !== undefined) entries.push(['localApiPort', String(patch.localApiPort)]);
    if (patch.requireApiKey !== undefined) entries.push(['requireApiKey', String(patch.requireApiKey)]);
    if (patch.defaultPortScanProtection !== undefined)
      entries.push(['defaultPortScanProtection', String(patch.defaultPortScanProtection)]);
    if (patch.defaultLaunchHeadless !== undefined)
      entries.push(['defaultLaunchHeadless', String(patch.defaultLaunchHeadless)]);
    if (patch.autoSyncGeoIpOnLaunch !== undefined)
      entries.push(['autoSyncGeoIpOnLaunch', String(patch.autoSyncGeoIpOnLaunch)]);

    for (const [k, v] of entries) {
      await this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, v]);
    }

    await this.writeAuditLog({
      actor,
      action: 'settings.update',
      targetType: 'settings',
      targetId: 'global',
      result: 'success',
      details: `更新系统配置 (${entries.map(([k, v]) => `${k}=${v}`).join(', ')})`,
    });

    return this.getSettingsInternal();
  }
}
