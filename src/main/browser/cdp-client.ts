import http from 'node:http';
import WebSocket from 'ws';
import type { CookieItem, FingerprintConfig } from '@shared/types';

interface PendingCommand {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

export interface CdpTargetInfo {
  targetId: string;
  type: string;
  url: string;
}

export class CdpSession {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCommand>();
  private attachedSessions = new Map<string, CdpTargetInfo>();
  private sessionReady = new Map<string, Promise<void>>();
  private primarySessionId: string | null = null;
  private wsEndpoint = '';
  private closed = false;

  constructor(
    private readonly debugPort: number,
    private readonly fingerprint: FingerprintConfig,
    private readonly fingerprintScript: string,
    private readonly downloadsDir: string,
    private readonly initialCookies: CookieItem[] = []
  ) {}

  get browserWsEndpoint(): string {
    return this.wsEndpoint;
  }

  get firstSessionId(): string | null {
    return this.primarySessionId;
  }

  private async fetchVersionInfo(): Promise<{ webSocketDebuggerUrl: string }> {
    return new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${this.debugPort}/json/version`, { timeout: 2000 }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              webSocketDebuggerUrl?: string;
            };
            if (!parsed.webSocketDebuggerUrl) {
              reject(new Error('Missing webSocketDebuggerUrl'));
            } else {
              resolve({ webSocketDebuggerUrl: parsed.webSocketDebuggerUrl });
            }
          } catch (err) {
            reject(err);
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('CDP /json/version timeout'));
      });
    });
  }

  async connect(timeoutMs = 15000, abortSignal?: () => boolean): Promise<void> {
    const start = Date.now();
    let versionInfo: { webSocketDebuggerUrl: string } | null = null;

    while (!versionInfo) {
      if (abortSignal && abortSignal()) {
        throw new Error('Browser process exited before CDP became ready');
      }
      if (Date.now() - start > timeoutMs) {
        throw new Error(`Timed out waiting for Chrome DevTools Protocol on port ${this.debugPort}`);
      }
      try {
        versionInfo = await this.fetchVersionInfo();
      } catch {
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    this.wsEndpoint = versionInfo.webSocketDebuggerUrl;
    this.ws = new WebSocket(this.wsEndpoint);

    await new Promise<void>((resolve, reject) => {
      this.ws!.once('open', () => resolve());
      this.ws!.once('error', (err) => reject(err));
    });

    this.ws.on('message', (raw) => this.handleMessage(raw.toString()));
    this.ws.on('close', () => {
      this.closed = true;
      for (const [, p] of this.pending) {
        p.reject(new Error('CDP WebSocket closed'));
      }
      this.pending.clear();
    });

    // Enable auto-attach with waitForDebuggerOnStart so NO page script ever runs before our overrides!
    await this.send('Target.setDiscoverTargets', { discover: true });
    await this.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });

    // Attach to any existing initial page targets
    const targetsRes = (await this.send('Target.getTargets')) as {
      targetInfos?: Array<{ targetId: string; type: string; url: string }>;
    };
    const pageTargets = (targetsRes.targetInfos || []).filter(
      (t) => t.type === 'page' && !this.hasTarget(t.targetId)
    );
    for (const t of pageTargets) {
      const attachRes = (await this.send('Target.attachToTarget', {
        targetId: t.targetId,
        flatten: true,
      })) as { sessionId?: string };
      if (attachRes.sessionId) {
        await this.ensureSessionConfigured(attachRes.sessionId, t, false);
      }
    }

    await Promise.all(this.sessionReady.values());

    // Restore encrypted cookies if present
    if (this.initialCookies.length > 0 && this.primarySessionId) {
      try {
        await this.send('Network.enable', {}, this.primarySessionId);
        await this.send('Network.setCookies', { cookies: this.initialCookies }, this.primarySessionId);
      } catch {
        // best effort cookie restore
      }
    }
  }

  private hasTarget(targetId: string): boolean {
    for (const info of this.attachedSessions.values()) {
      if (info.targetId === targetId) return true;
    }
    return false;
  }

  private handleMessage(raw: string): void {
    let msg: {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      result?: Record<string, unknown>;
      error?: { message?: string };
    };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.id !== undefined) {
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        if (msg.error) {
          pending.reject(new Error(msg.error.message || 'CDP command failed'));
        } else {
          pending.resolve(msg.result || {});
        }
      }
      return;
    }

    if (msg.method === 'Target.attachedToTarget' && msg.params) {
      const sessionId = msg.params.sessionId as string;
      const targetInfo = msg.params.targetInfo as CdpTargetInfo;
      const waitingForDebugger = Boolean(msg.params.waitingForDebugger);
      this.ensureSessionConfigured(sessionId, targetInfo, waitingForDebugger).catch(() => {});
    } else if (msg.method === 'Target.detachedFromTarget' && msg.params) {
      const sessionId = msg.params.sessionId as string;
      this.attachedSessions.delete(sessionId);
      this.sessionReady.delete(sessionId);
      if (this.primarySessionId === sessionId) {
        const first = this.attachedSessions.keys().next();
        this.primarySessionId = first.done ? null : first.value;
      }
    }
  }

  private ensureSessionConfigured(
    sessionId: string,
    targetInfo: CdpTargetInfo,
    waitingForDebugger: boolean
  ): Promise<void> {
    const existing = this.sessionReady.get(sessionId);
    if (existing) {
      if (waitingForDebugger) {
        return existing.finally(() => {
          this.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
        });
      }
      return existing;
    }
    const p = this.configureTargetSession(sessionId, targetInfo, waitingForDebugger);
    this.sessionReady.set(sessionId, p);
    return p;
  }

  private async configureTargetSession(
    sessionId: string,
    targetInfo: CdpTargetInfo,
    waitingForDebugger: boolean
  ): Promise<void> {
    this.attachedSessions.set(sessionId, targetInfo);
    if (!this.primarySessionId && targetInfo.type === 'page') {
      this.primarySessionId = sessionId;
    }

    const fp = this.fingerprint;
    const isPageLike = targetInfo.type === 'page' || targetInfo.type === 'iframe';

    try {
      if (isPageLike) {
        await this.send('Page.enable', {}, sessionId);
        await this.send(
          'Page.addScriptToEvaluateOnNewDocument',
          { source: this.fingerprintScript },
          sessionId
        );
      }

      // Native Blink overrides (works on pages + workers!)
      await this.send(
        'Emulation.setUserAgentOverride',
        {
          userAgent: fp.userAgent,
          acceptLanguage: fp.languages.acceptLanguage || fp.languages.list.join(','),
          platform:
            fp.os === 'windows'
              ? 'Win32'
              : fp.os === 'macos'
                ? 'MacIntel'
                : fp.os === 'linux'
                  ? 'Linux x86_64'
                  : fp.os === 'android'
                    ? 'Linux armv8l'
                    : 'iPhone',
          userAgentMetadata: {
            brands: fp.clientHints.brands,
            fullVersionList: fp.clientHints.fullVersionList,
            platform: fp.clientHints.platform,
            platformVersion: fp.clientHints.platformVersion,
            architecture: fp.clientHints.architecture,
            model: fp.clientHints.model,
            mobile: fp.clientHints.mobile,
            bitness: fp.clientHints.bitness,
            wow64: fp.clientHints.wow64,
          },
        },
        sessionId
      );

      if (fp.timezone.mode !== 'real' && fp.timezone.value) {
        await this.send('Emulation.setTimezoneOverride', { timezoneId: fp.timezone.value }, sessionId).catch(() => {});
      }

      if (fp.languages.mode !== 'real' && fp.languages.list.length > 0) {
        await this.send('Emulation.setLocaleOverride', { locale: fp.languages.list[0] }, sessionId).catch(() => {});
      }

      if (isPageLike && fp.geolocation.mode === 'allow') {
        await this.send(
          'Emulation.setGeolocationOverride',
          {
            latitude: fp.geolocation.latitude,
            longitude: fp.geolocation.longitude,
            accuracy: fp.geolocation.accuracy,
          },
          sessionId
        ).catch(() => {});
      }

      if (isPageLike && fp.hardware.maxTouchPoints > 0) {
        await this.send(
          'Emulation.setTouchEmulationEnabled',
          { enabled: true, maxTouchPoints: fp.hardware.maxTouchPoints },
          sessionId
        ).catch(() => {});
      }

      if (isPageLike) {
        await this.send('Network.enable', {}, sessionId).catch(() => {});
        const headers: Record<string, string> = {};
        if (fp.languages.mode !== 'real' && fp.languages.acceptLanguage) {
          headers['Accept-Language'] = fp.languages.acceptLanguage;
        }
        if (fp.doNotTrack === '1' || fp.doNotTrack === '0') {
          headers['DNT'] = fp.doNotTrack;
        }
        if (Object.keys(headers).length > 0) {
          await this.send('Network.setExtraHTTPHeaders', { headers }, sessionId).catch(() => {});
        }
        await this.send(
          'Browser.setDownloadBehavior',
          { behavior: 'allow', downloadPath: this.downloadsDir },
          sessionId
        ).catch(() => {});
      }
    } finally {
      if (waitingForDebugger) {
        await this.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
      }
    }
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    if (!this.ws || this.closed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP not connected (cannot send ${method})`));
    }
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws!.send(JSON.stringify(payload), (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  async navigatePrimary(url: string): Promise<void> {
    let sessionId = this.primarySessionId;
    if (!sessionId) {
      const created = (await this.send('Target.createTarget', { url })) as { targetId?: string };
      if (created.targetId) {
        const attached = (await this.send('Target.attachToTarget', {
          targetId: created.targetId,
          flatten: true,
        })) as { sessionId?: string };
        sessionId = attached.sessionId || null;
        if (sessionId) {
          await this.sessionReady.get(sessionId);
        }
      }
      return;
    }
    await this.sessionReady.get(sessionId);
    await this.send('Page.navigate', { url }, sessionId);
  }

  async evaluateOnPrimary<T = unknown>(expression: string): Promise<T> {
    if (!this.primarySessionId) {
      throw new Error('No active page session');
    }
    const res = (await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      this.primarySessionId
    )) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'CDP Runtime.evaluate exception');
    }
    return res.result?.value as T;
  }

  async exportCookies(): Promise<CookieItem[]> {
    if (!this.primarySessionId) return [];
    try {
      const res = (await this.send('Network.getAllCookies', {}, this.primarySessionId)) as {
        cookies?: CookieItem[];
      };
      return res.cookies || [];
    } catch {
      return [];
    }
  }

  async close(): Promise<void> {
    if (this.ws && !this.closed) {
      try {
        await this.send('Browser.close').catch(() => {});
      } catch {}
      try {
        this.ws.close();
      } catch {}
    }
    this.closed = true;
  }
}
