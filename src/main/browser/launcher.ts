import { ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import type { BrowserProfile, ProxyConfig, RunningSessionInfo } from '@shared/types';
import type { EnterpriseRepository } from '../db/repository';
import { LocalProxyBridge } from '../proxy/proxy-bridge';
import { checkProxy } from '../proxy/proxy-checker';
import type { AuthActor } from '../security/auth';
import { CdpSession } from './cdp-client';
import { buildHelperExtension } from './extension-builder';
import { buildFingerprintInjectionScript } from './fingerprint-script';
import { getProfilePaths, prepareProfilePreferences } from './isolation';
import type { KernelManager } from './kernel-manager';

export interface LaunchProfileOptions {
  headless?: boolean;
  openDiagnostic?: boolean;
  startupUrls?: string[];
  extraFlags?: string[];
}

interface RunningContext {
  profile: BrowserProfile;
  proc: ChildProcess;
  cdp: CdpSession;
  proxyBridge: LocalProxyBridge | null;
  debugPort: number;
  startedAt: string;
  headless: boolean;
  stopping: boolean;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close((err) => {
        if (err) reject(err);
        else if (addr && typeof addr !== 'string') resolve(addr.port);
        else reject(new Error('Failed to allocate port'));
      });
    });
    srv.on('error', reject);
  });
}

export class BrowserLauncher extends EventEmitter {
  private sessions = new Map<string, RunningContext>();
  private diagnosticBaseUrl = '';

  constructor(
    private readonly dataDir: string,
    private readonly repo: EnterpriseRepository,
    private readonly kernelManager: KernelManager
  ) {
    super();
  }

  setDiagnosticBaseUrl(url: string): void {
    this.diagnosticBaseUrl = url;
  }

  getRunningSessions(): RunningSessionInfo[] {
    const list: RunningSessionInfo[] = [];
    for (const [profileId, ctx] of this.sessions) {
      const stats = ctx.proxyBridge?.getStats() || { bytesIn: 0, bytesOut: 0, requestCount: 0 };
      list.push({
        profileId,
        serialNumber: ctx.profile.serialNumber,
        profileName: ctx.profile.name,
        pid: ctx.proc.pid || 0,
        debugPort: ctx.debugPort,
        wsEndpoint: ctx.cdp.browserWsEndpoint,
        proxyBridgePort: ctx.proxyBridge?.listenPort,
        startedAt: ctx.startedAt,
        bytesIn: stats.bytesIn,
        bytesOut: stats.bytesOut,
        requestCount: stats.requestCount,
        headless: ctx.headless,
      });
    }
    return list;
  }

  getSession(profileId: string): RunningSessionInfo | null {
    return this.getRunningSessions().find((s) => s.profileId === profileId) || null;
  }

  getCdpSession(profileId: string): CdpSession | null {
    return this.sessions.get(profileId)?.cdp || null;
  }

  async launchProfile(
    actor: AuthActor,
    profileId: string,
    options: LaunchProfileOptions = {}
  ): Promise<RunningSessionInfo> {
    const existing = this.sessions.get(profileId);
    if (existing) {
      return this.getSession(profileId)!;
    }

    const profile = await this.repo.getProfileInternal(profileId);
    if (!profile) {
      throw new Error(`未找到环境: ${profileId}`);
    }

    await this.repo.guard(actor, 'profile:launch', 'browser.launch', 'profile', profileId, profile.groupId);

    const kernel = await this.kernelManager.resolveKernel(profile.kernelId);
    const settings = await this.repo.getSettingsInternal();
    const headless = options.headless ?? settings.defaultLaunchHeadless;

    // Resolve active proxy (pool proxy or inline proxy)
    let activeProxy: ProxyConfig | null = null;
    if (profile.proxyId) {
      activeProxy = await this.repo.getProxyInternal(profile.proxyId);
    } else if (profile.inlineProxy && profile.inlineProxy.protocol !== 'direct' && profile.inlineProxy.host) {
      activeProxy = profile.inlineProxy;
    }

    // Clone fingerprint config for launch-time GeoIP sync if requested
    const effectiveFp = JSON.parse(JSON.stringify(profile.fingerprint)) as BrowserProfile['fingerprint'];
    if (activeProxy && (settings.autoSyncGeoIpOnLaunch || effectiveFp.timezone.mode === 'based_on_ip')) {
      if (activeProxy.lastCheckTimezone && effectiveFp.timezone.mode === 'based_on_ip') {
        effectiveFp.timezone.value = activeProxy.lastCheckTimezone;
      } else if (settings.autoSyncGeoIpOnLaunch) {
        const res = await checkProxy(activeProxy, { timeoutMs: 4000 }).catch(() => null);
        if (res?.ok) {
          if (res.timezone && effectiveFp.timezone.mode === 'based_on_ip') {
            effectiveFp.timezone.value = res.timezone;
          }
          if (res.suggestedLanguages?.length && effectiveFp.languages.mode === 'based_on_ip') {
            effectiveFp.languages.list = res.suggestedLanguages;
          }
          if (res.latitude !== undefined && res.longitude !== undefined && effectiveFp.geolocation.basedOnIp) {
            effectiveFp.geolocation.latitude = res.latitude;
            effectiveFp.geolocation.longitude = res.longitude;
          }
          if (res.ip && effectiveFp.webrtc.mode === 'replace') {
            effectiveFp.webrtc.publicIp = res.ip;
          }
        }
      }
    }

    // Start per-profile local Proxy Bridge if proxied
    let proxyBridge: LocalProxyBridge | null = null;
    if (activeProxy && activeProxy.protocol !== 'direct' && activeProxy.host) {
      proxyBridge = new LocalProxyBridge(activeProxy);
      await proxyBridge.start();
    }

    const paths = getProfilePaths(this.dataDir, profile.id);
    prepareProfilePreferences(paths.userDataDir, paths.downloadsDir, effectiveFp);

    const allowedPorts: number[] = [];
    if (this.diagnosticBaseUrl) {
      try {
        allowedPorts.push(Number(new URL(this.diagnosticBaseUrl).port));
      } catch {}
    }

    const injectionScript = buildFingerprintInjectionScript(profile.id, effectiveFp, {
      allowedLocalPorts: allowedPorts,
    });
    const helperExtPath = buildHelperExtension(paths.helperExtensionDir, injectionScript);

    const debugPort = await getFreePort();
    const args: string[] = [
      `--user-data-dir=${paths.userDataDir}`,
      `--disk-cache-dir=${paths.cacheDir}`,
      `--remote-debugging-port=${debugPort}`,
      '--no-first-run',
      '--no-default-browser-check',
      // Intentionally omit --enable-automation and --disable-blink-features to avoid Chrome's unsupported-flag infobar;
      // navigator.webdriver stays false via clean launch + CDP stealth prototype override.
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-client-side-phishing-detection',
      '--disable-default-apps',
      '--disable-features=Translate',
      '--password-store=basic',
      `--window-size=${effectiveFp.screen.width},${effectiveFp.screen.height}`,
    ];

    if (effectiveFp.languages.mode !== 'real' && effectiveFp.languages.list.length > 0) {
      args.push(`--lang=${effectiveFp.languages.list[0]}`);
    }

    if (effectiveFp.webrtc.mode !== 'real') {
      args.push('--force-webrtc-ip-handling-policy=disable_non_proxied_udp');
      args.push('--enforce-webrtc-ip-permission-check');
    }

    if (proxyBridge) {
      args.push(`--proxy-server=http://127.0.0.1:${proxyBridge.listenPort}`);
      args.push('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
    }

    if (headless) {
      args.push('--headless=new');
      args.push('--disable-gpu');
    }

    // Load user extensions + defense-in-depth helper extension for Chromium/custom/Edge kernels
    const allExtensions = await this.repo.listExtensionsInternal();
    const selectedExtPaths = allExtensions
      .filter((e) => (e.enabledForAll || profile.extensionIds.includes(e.id)) && fs.existsSync(e.path))
      .map((e) => e.path);

    if (kernel.type !== 'chrome' || selectedExtPaths.length > 0) {
      const extList = [helperExtPath, ...selectedExtPaths];
      args.push(`--load-extension=${extList.join(',')}`);
    }

    if (kernel.customFlagsTemplate) {
      const extra = kernel.customFlagsTemplate.split(/\s+/).filter(Boolean);
      args.push(...extra);
    }
    if (options.extraFlags?.length) {
      args.push(...options.extraFlags);
    }

    const startupUrls =
      options.openDiagnostic && this.diagnosticBaseUrl
        ? [`${this.diagnosticBaseUrl}/fingerprint-check?profileId=${encodeURIComponent(profile.id)}`]
        : options.startupUrls?.length
          ? options.startupUrls
          : profile.startupUrls.length
            ? profile.startupUrls
            : this.diagnosticBaseUrl
              ? [`${this.diagnosticBaseUrl}/fingerprint-check?profileId=${encodeURIComponent(profile.id)}`]
              : ['about:blank'];

    // Always launch on about:blank so CDP installs all overrides & cookies BEFORE any target URL loads.
    args.push('about:blank');

    const proc = spawn(kernel.executablePath, args, {
      detached: false,
      stdio: 'ignore',
      windowsHide: headless,
    });

    let processExited = false;
    proc.once('exit', () => {
      processExited = true;
    });

    const cdp = new CdpSession(
      debugPort,
      effectiveFp,
      injectionScript,
      paths.downloadsDir,
      profile.cookies || []
    );

    const ctx: RunningContext = {
      profile,
      proc,
      cdp,
      proxyBridge,
      debugPort,
      startedAt: new Date().toISOString(),
      headless,
      stopping: false,
    };

    try {
      await cdp.connect(20000, () => processExited);
      this.sessions.set(profile.id, ctx);

      // Navigate initial tab + open additional startup tabs after CDP injection & cookies are ready
      if (startupUrls[0] && startupUrls[0] !== 'about:blank') {
        await cdp.navigatePrimary(startupUrls[0]);
      }
      for (let i = 1; i < startupUrls.length; i++) {
        await cdp.send('Target.createTarget', { url: startupUrls[i] }).catch(() => {});
      }

      proc.once('exit', () => {
        this.handleProcessExited(profile.id).catch(() => {});
      });

      await this.repo.markProfileLaunchedInternal(profile.id);
      await this.repo.writeAuditLog({
        actor,
        action: 'browser.launch',
        targetType: 'profile',
        targetId: profile.id,
        groupId: profile.groupId,
        result: 'success',
        details: `启动环境 #${profile.serialNumber} ${profile.name} (PID:${proc.pid}, Debug:${debugPort}${proxyBridge ? `, Bridge:${proxyBridge.listenPort}` : ''})`,
      });

      const info = this.getSession(profile.id)!;
      this.emit('status-changed', this.getRunningSessions());
      return info;
    } catch (err) {
      try {
        proc.kill();
      } catch {}
      if (proxyBridge) {
        await proxyBridge.stop().catch(() => {});
      }
      this.sessions.delete(profile.id);
      throw err;
    }
  }

  private async handleProcessExited(profileId: string): Promise<void> {
    const ctx = this.sessions.get(profileId);
    if (!ctx) return;
    this.sessions.delete(profileId);
    if (ctx.proxyBridge) {
      await ctx.proxyBridge.stop().catch(() => {});
    }
    this.emit('status-changed', this.getRunningSessions());
  }

  async stopProfile(actor: AuthActor, profileId: string): Promise<void> {
    const ctx = this.sessions.get(profileId);
    if (!ctx || ctx.stopping) return;
    await this.repo.guard(actor, 'profile:launch', 'browser.stop', 'profile', profileId, ctx.profile.groupId);

    ctx.stopping = true;
    try {
      // Export latest cookies back into encrypted vault before closing
      const cookies = await ctx.cdp.exportCookies().catch(() => []);
      if (cookies.length > 0) {
        await this.repo.saveProfileCookiesInternal(profileId, cookies);
      }
      await ctx.cdp.close().catch(() => {});
    } finally {
      if (!ctx.proc.killed) {
        try {
          ctx.proc.kill('SIGTERM');
        } catch {}
      }
      if (ctx.proxyBridge) {
        await ctx.proxyBridge.stop().catch(() => {});
      }
      this.sessions.delete(profileId);
      await this.repo.writeAuditLog({
        actor,
        action: 'browser.stop',
        targetType: 'profile',
        targetId: profileId,
        groupId: ctx.profile.groupId,
        result: 'success',
        details: `关闭环境 #${ctx.profile.serialNumber} ${ctx.profile.name}`,
      });
      this.emit('status-changed', this.getRunningSessions());
    }
  }

  async stopAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    const sys = await this.repo.getSystemActor();
    for (const id of ids) {
      await this.stopProfile(sys, id).catch(() => {});
    }
  }
}
