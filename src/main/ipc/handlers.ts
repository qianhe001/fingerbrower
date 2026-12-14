import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { generateFingerprint } from '@shared/fingerprint-generator';
import type { BrowserProfile, KernelRecord, ProxyConfig, Role } from '@shared/types';
import type { LocalApiServer } from '../api/local-api';
import { readExtensionManifest } from '../browser/extension-builder';
import { cleanupProfileData } from '../browser/isolation';
import type { KernelManager } from '../browser/kernel-manager';
import type { BrowserLauncher } from '../browser/launcher';
import type { EnterpriseRepository } from '../db/repository';
import type { DiagnosticServer } from '../diagnostic/test-server';
import { checkProxy } from '../proxy/proxy-checker';
import type { AuthActor } from '../security/auth';

function parseProxyLine(line: string, defaultProtocol: ProxyConfig['protocol'] = 'socks5'): ProxyConfig | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  // Format 1: protocol://user:pass@host:port or protocol://host:port
  if (trimmed.includes('://')) {
    try {
      const u = new URL(trimmed);
      const proto = u.protocol.replace(':', '').toLowerCase();
      const protocol: ProxyConfig['protocol'] =
        proto === 'http' || proto === 'https' || proto === 'socks5' ? proto : defaultProtocol;
      return {
        protocol,
        host: u.hostname,
        port: Number(u.port || (protocol === 'http' ? 80 : protocol === 'https' ? 443 : 1080)),
        username: decodeURIComponent(u.username || ''),
        password: decodeURIComponent(u.password || ''),
      };
    } catch {
      return null;
    }
  }

  // Format 2: host:port:user:pass or host:port
  const parts = trimmed.split(':');
  if (parts.length >= 2) {
    const port = Number(parts[1]);
    if (!parts[0] || Number.isNaN(port) || port <= 0) return null;
    return {
      protocol: defaultProtocol,
      host: parts[0],
      port,
      username: parts[2] || '',
      password: parts.slice(3).join(':') || '',
    };
  }
  return null;
}

export function registerIpcHandlers(deps: {
  dataDir: string;
  repo: EnterpriseRepository;
  kernelManager: KernelManager;
  launcher: BrowserLauncher;
  localApi: LocalApiServer;
  diagnostic: DiagnosticServer;
}): void {
  const { dataDir, repo, kernelManager, launcher, localApi, diagnostic } = deps;

  let currentActorId = 'usr-owner';

  async function getActor(): Promise<AuthActor> {
    const user = await repo.getUserById(currentActorId);
    if (user && user.isActive) {
      return {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        groupIds: user.groupIds,
      };
    }
    return repo.getSystemActor();
  }

  launcher.on('status-changed', (sessions) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('browser:status-changed', sessions);
      }
    }
  });

  // Auth
  ipcMain.handle('auth:getCurrent', async () => {
    const u = await repo.getUserById(currentActorId);
    if (u) return u;
    const sys = await repo.getSystemActor();
    return {
      id: sys.id,
      username: sys.username,
      displayName: sys.displayName,
      role: sys.role,
      groupIds: sys.groupIds,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
  });

  ipcMain.handle('auth:login', async (_e, username: string, password: string) => {
    const user = await repo.authenticate(username, password);
    if (!user) throw new Error('用户名或密码错误');
    currentActorId = user.id;
    return user;
  });

  ipcMain.handle('auth:switchUser', async (_e, userId: string) => {
    const user = await repo.getUserById(userId);
    if (!user || !user.isActive) throw new Error('目标成员不存在或已停用');
    currentActorId = user.id;
    await repo.writeAuditLog({
      actor: { id: user.id, username: user.username, role: user.role },
      action: 'auth.switch_role',
      targetType: 'user',
      targetId: user.id,
      result: 'success',
      details: `切换控制台操作身份为 ${user.username} (${user.role})`,
    });
    return user;
  });

  ipcMain.handle('auth:listSwitchableUsers', async () => repo.listSwitchableUsers());

  // Profiles
  ipcMain.handle('profiles:list', async (_e, groupId?: string) => repo.listProfiles(await getActor(), groupId));
  ipcMain.handle('profiles:get', async (_e, id: string, includeSecrets?: boolean) =>
    repo.getProfile(await getActor(), id, Boolean(includeSecrets))
  );
  ipcMain.handle('profiles:create', async (_e, input: Partial<BrowserProfile> & { name: string }) =>
    repo.createProfile(await getActor(), input)
  );
  ipcMain.handle(
    'profiles:batchCreate',
    async (
      _e,
      input: {
        count: number;
        namePrefix: string;
        groupId: string;
        os: BrowserProfile['fingerprint']['os'];
        platform: string;
        proxyIds?: string[];
      }
    ) => {
      const actor = await getActor();
      const created: BrowserProfile[] = [];
      const count = Math.max(1, Math.min(50, Number(input.count || 1)));
      for (let i = 0; i < count; i++) {
        const fp = generateFingerprint({ os: input.os });
        const proxyId =
          input.proxyIds && input.proxyIds.length > 0 ? input.proxyIds[i % input.proxyIds.length] : null;
        const p = await repo.createProfile(actor, {
          name: `${input.namePrefix || 'Env'}-${String(i + 1).padStart(2, '0')}`,
          groupId: input.groupId || 'grp-default',
          platform: input.platform || 'General',
          proxyId,
          fingerprint: fp,
        });
        created.push(p);
      }
      return created;
    }
  );
  ipcMain.handle('profiles:update', async (_e, id: string, patch: Partial<BrowserProfile>) =>
    repo.updateProfile(await getActor(), id, patch)
  );
  ipcMain.handle('profiles:clone', async (_e, id: string) => {
    const actor = await getActor();
    const src = await repo.getProfile(actor, id, false);
    if (!src) throw new Error('源环境不存在');
    const newFp = generateFingerprint({ os: src.fingerprint.os });
    return repo.createProfile(actor, {
      name: `${src.name} (克隆)`,
      groupId: src.groupId,
      platform: src.platform,
      notes: src.notes,
      tags: src.tags,
      startupUrls: src.startupUrls,
      proxyId: src.proxyId,
      kernelId: src.kernelId,
      extensionIds: src.extensionIds,
      fingerprint: { ...src.fingerprint, seed: newFp.seed, deviceName: newFp.deviceName, macAddress: newFp.macAddress },
    });
  });
  ipcMain.handle('profiles:delete', async (_e, ids: string[]) => {
    const actor = await getActor();
    for (const id of ids) {
      await launcher.stopProfile(actor, id).catch(() => {});
      await repo.deleteProfile(actor, id);
      cleanupProfileData(dataDir, id);
    }
  });
  ipcMain.handle('profiles:moveGroup', async (_e, ids: string[], groupId: string) => {
    const actor = await getActor();
    for (const id of ids) {
      await repo.updateProfile(actor, id, { groupId });
    }
  });
  ipcMain.handle('profiles:exportEncrypted', async (_e, ids: string[], passphrase: string) =>
    repo.exportEncryptedProfiles(await getActor(), ids, passphrase)
  );
  ipcMain.handle('profiles:importEncrypted', async (_e, bundleText: string, passphrase: string, targetGroupId?: string) =>
    repo.importEncryptedProfiles(await getActor(), bundleText, passphrase, targetGroupId)
  );

  // Browser lifecycle
  ipcMain.handle('browser:listRunning', async () => launcher.getRunningSessions());
  ipcMain.handle('browser:launch', async (_e, profileId: string, options?: { openDiagnostic?: boolean; headless?: boolean }) =>
    launcher.launchProfile(await getActor(), profileId, options)
  );
  ipcMain.handle('browser:stop', async (_e, profileId: string) =>
    launcher.stopProfile(await getActor(), profileId)
  );
  ipcMain.handle('browser:launchBatch', async (_e, profileIds: string[]) => {
    const actor = await getActor();
    const res = [];
    for (const id of profileIds) {
      res.push(await launcher.launchProfile(actor, id));
    }
    return res;
  });
  ipcMain.handle('browser:stopBatch', async (_e, profileIds: string[]) => {
    const actor = await getActor();
    for (const id of profileIds) {
      await launcher.stopProfile(actor, id).catch(() => {});
    }
  });

  // Groups
  ipcMain.handle('groups:list', async () => repo.listGroups(await getActor()));
  ipcMain.handle('groups:create', async (_e, input: { name: string; description?: string; color?: string }) =>
    repo.createGroup(await getActor(), input)
  );
  ipcMain.handle('groups:update', async (_e, id: string, input: { name?: string; description?: string; color?: string }) =>
    repo.updateGroup(await getActor(), id, input)
  );
  ipcMain.handle('groups:delete', async (_e, id: string) => repo.deleteGroup(await getActor(), id));

  // Proxies
  ipcMain.handle('proxies:list', async () => repo.listProxies(await getActor()));
  ipcMain.handle('proxies:create', async (_e, input: ProxyConfig) => repo.createProxy(await getActor(), input));
  ipcMain.handle(
    'proxies:batchImport',
    async (_e, rawLines: string, defaultProtocol: ProxyConfig['protocol'] = 'socks5') => {
      const actor = await getActor();
      const created: ProxyConfig[] = [];
      for (const line of rawLines.split(/\r?\n/)) {
        const parsed = parseProxyLine(line, defaultProtocol);
        if (parsed) {
          created.push(await repo.createProxy(actor, parsed));
        }
      }
      return created;
    }
  );
  ipcMain.handle('proxies:update', async (_e, id: string, patch: Partial<ProxyConfig>) =>
    repo.updateProxy(await getActor(), id, patch)
  );
  ipcMain.handle('proxies:delete', async (_e, id: string) => repo.deleteProxy(await getActor(), id));
  ipcMain.handle('proxies:check', async (_e, proxyOrId: string | ProxyConfig) => {
    const actor = await getActor();
    await repo.guard(actor, 'proxy:read', 'proxy.check', 'proxy', typeof proxyOrId === 'string' ? proxyOrId : proxyOrId.host);
    let cfg: ProxyConfig | null = null;
    if (typeof proxyOrId === 'string') {
      cfg = await repo.getProxyInternal(proxyOrId);
      if (!cfg) throw new Error('代理不存在');
    } else {
      cfg = proxyOrId;
    }
    const res = await checkProxy(cfg);
    if (typeof proxyOrId === 'string') {
      await repo.saveProxyCheckResult(proxyOrId, res);
    }
    return res;
  });

  // Extensions
  ipcMain.handle('extensions:list', async () => repo.listExtensions(await getActor()));
  ipcMain.handle('extensions:addFromDirectory', async (_e, dirPath: string) => {
    const actor = await getActor();
    const manifest = readExtensionManifest(dirPath);
    return repo.createExtension(actor, {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      path: dirPath,
      enabledForAll: false,
    });
  });
  ipcMain.handle('extensions:toggleGlobal', async (_e, id: string, enabledForAll: boolean) =>
    repo.toggleExtensionGlobal(await getActor(), id, enabledForAll)
  );
  ipcMain.handle('extensions:delete', async (_e, id: string) => repo.deleteExtension(await getActor(), id));

  // Kernels
  ipcMain.handle('kernels:list', async () => kernelManager.listKernels());
  ipcMain.handle('kernels:rescan', async () => kernelManager.syncSystemKernels());
  ipcMain.handle(
    'kernels:registerCustom',
    async (
      _e,
      input: {
        name: string;
        type: KernelRecord['type'];
        version: string;
        executablePath: string;
        customFlagsTemplate?: string;
      }
    ) => repo.registerCustomKernel(await getActor(), input)
  );
  ipcMain.handle('kernels:setDefault', async (_e, id: string) => repo.setDefaultKernel(await getActor(), id));
  ipcMain.handle('kernels:delete', async (_e, id: string) => repo.deleteKernel(await getActor(), id));

  // Team & RBAC
  ipcMain.handle('team:listUsers', async () => repo.listUsers(await getActor()));
  ipcMain.handle(
    'team:createUser',
    async (_e, input: { username: string; displayName: string; password: string; role: Role; groupIds: string[] }) =>
      repo.createUser(await getActor(), input)
  );
  ipcMain.handle(
    'team:updateUserAccess',
    async (
      _e,
      userId: string,
      input: { role?: Role; displayName?: string; groupIds?: string[]; isActive?: boolean; password?: string }
    ) => repo.updateUserAccess(await getActor(), userId, input)
  );

  // Audit
  ipcMain.handle('audit:list', async (_e, limit?: number) => repo.listAuditLogs(await getActor(), limit));

  // API Keys & Status
  ipcMain.handle('api:listKeys', async () => repo.listApiKeys(await getActor()));
  ipcMain.handle('api:createKey', async (_e, name: string) => repo.createApiKey(await getActor(), name));
  ipcMain.handle('api:revokeKey', async (_e, id: string) => repo.revokeApiKey(await getActor(), id));
  ipcMain.handle('api:getStatus', async () => ({
    running: Boolean(localApi.baseUrl),
    port: localApi.listenPort,
    baseUrl: localApi.baseUrl,
    diagnosticUrl: `${diagnostic.baseUrl}/fingerprint-check`,
  }));

  // Settings
  ipcMain.handle('settings:get', async () => {
    const s = await repo.getSettingsInternal();
    return {
      ...s,
      dataDir,
      diagnosticUrl: `${diagnostic.baseUrl}/fingerprint-check`,
    };
  });
  ipcMain.handle('settings:update', async (_e, patch: Record<string, unknown>) => {
    const updated = await repo.updateSettings(await getActor(), patch);
    if (patch.localApiEnabled === false) {
      await localApi.stop();
    } else if (patch.localApiEnabled === true || patch.localApiPort !== undefined) {
      await localApi.start(updated.localApiPort);
    }
    return {
      ...updated,
      dataDir,
      diagnosticUrl: `${diagnostic.baseUrl}/fingerprint-check`,
    };
  });

  // System dialogs
  ipcMain.handle('system:selectDirectory', async (_e, title?: string) => {
    const res = await dialog.showOpenDialog({
      title: title || '选择目录',
      properties: ['openDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle('system:selectFile', async (_e, title?: string) => {
    const res = await dialog.showOpenDialog({
      title: title || '选择可执行文件',
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0] || null;
  });

  ipcMain.handle('system:openExternal', async (_e, url: string) => {
    await shell.openExternal(url);
  });
}
