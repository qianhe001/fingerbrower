import type {
  ApiKeyRecord,
  AppSettings,
  AuditLogRecord,
  BrowserProfile,
  ExtensionRecord,
  KernelRecord,
  ProfileGroup,
  ProxyCheckResult,
  ProxyConfig,
  Role,
  RunningSessionInfo,
  TeamUser,
} from './types';

export interface SwitchableUserOption {
  id: string;
  username: string;
  displayName: string;
  role: Role;
}

export interface AegisBridge {
  auth: {
    getCurrent(): Promise<TeamUser>;
    login(username: string, password: string): Promise<TeamUser>;
    switchUser(userId: string): Promise<TeamUser>;
    listSwitchableUsers(): Promise<SwitchableUserOption[]>;
  };
  profiles: {
    list(groupId?: string): Promise<BrowserProfile[]>;
    get(id: string, includeSecrets?: boolean): Promise<BrowserProfile | null>;
    create(input: Partial<BrowserProfile> & { name: string }): Promise<BrowserProfile>;
    batchCreate(input: {
      count: number;
      namePrefix: string;
      groupId: string;
      os: BrowserProfile['fingerprint']['os'];
      platform: string;
      proxyIds?: string[];
    }): Promise<BrowserProfile[]>;
    update(id: string, patch: Partial<BrowserProfile>): Promise<BrowserProfile>;
    clone(id: string): Promise<BrowserProfile>;
    delete(ids: string[]): Promise<void>;
    moveGroup(ids: string[], groupId: string): Promise<void>;
    exportEncrypted(ids: string[], passphrase: string): Promise<string>;
    importEncrypted(bundleText: string, passphrase: string, targetGroupId?: string): Promise<BrowserProfile[]>;
  };
  browser: {
    listRunning(): Promise<RunningSessionInfo[]>;
    launch(profileId: string, options?: { openDiagnostic?: boolean; headless?: boolean }): Promise<RunningSessionInfo>;
    stop(profileId: string): Promise<void>;
    launchBatch(profileIds: string[]): Promise<RunningSessionInfo[]>;
    stopBatch(profileIds: string[]): Promise<void>;
    onStatusChanged(callback: (sessions: RunningSessionInfo[]) => void): () => void;
  };
  groups: {
    list(): Promise<ProfileGroup[]>;
    create(input: { name: string; description?: string; color?: string }): Promise<ProfileGroup>;
    update(id: string, input: { name?: string; description?: string; color?: string }): Promise<void>;
    delete(id: string): Promise<void>;
  };
  proxies: {
    list(): Promise<(ProxyConfig & { profileCount: number })[]>;
    create(input: ProxyConfig): Promise<ProxyConfig>;
    batchImport(rawLines: string, defaultProtocol?: ProxyConfig['protocol']): Promise<ProxyConfig[]>;
    update(id: string, patch: Partial<ProxyConfig>): Promise<ProxyConfig>;
    delete(id: string): Promise<void>;
    check(proxyOrId: string | ProxyConfig): Promise<ProxyCheckResult>;
  };
  extensions: {
    list(): Promise<ExtensionRecord[]>;
    addFromDirectory(dirPath: string): Promise<ExtensionRecord>;
    toggleGlobal(id: string, enabledForAll: boolean): Promise<void>;
    delete(id: string): Promise<void>;
  };
  kernels: {
    list(): Promise<KernelRecord[]>;
    rescan(): Promise<KernelRecord[]>;
    registerCustom(input: {
      name: string;
      type: KernelRecord['type'];
      version: string;
      executablePath: string;
      customFlagsTemplate?: string;
    }): Promise<KernelRecord>;
    setDefault(id: string): Promise<void>;
    delete(id: string): Promise<void>;
  };
  team: {
    listUsers(): Promise<TeamUser[]>;
    createUser(input: {
      username: string;
      displayName: string;
      password: string;
      role: Role;
      groupIds: string[];
    }): Promise<TeamUser>;
    updateUserAccess(
      userId: string,
      input: { role?: Role; displayName?: string; groupIds?: string[]; isActive?: boolean; password?: string }
    ): Promise<TeamUser>;
  };
  audit: {
    list(limit?: number): Promise<AuditLogRecord[]>;
  };
  api: {
    listKeys(): Promise<ApiKeyRecord[]>;
    createKey(name: string): Promise<ApiKeyRecord>;
    revokeKey(id: string): Promise<void>;
    getStatus(): Promise<{ running: boolean; port: number; baseUrl: string; diagnosticUrl: string }>;
  };
  settings: {
    get(): Promise<AppSettings>;
    update(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  system: {
    selectDirectory(title?: string): Promise<string | null>;
    selectFile(title?: string): Promise<string | null>;
    openExternal(url: string): Promise<void>;
  };
}
