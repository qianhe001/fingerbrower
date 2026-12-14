import http from 'node:http';
import { URL } from 'node:url';
import { generateFingerprint } from '@shared/fingerprint-generator';
import type { BrowserProfile, ProxyConfig } from '@shared/types';
import type { BrowserLauncher } from '../browser/launcher';
import type { EnterpriseRepository } from '../db/repository';
import { checkProxy } from '../proxy/proxy-checker';

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
  });
  res.end(JSON.stringify(body));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * AdsPower-compatible Local REST API Server (default 127.0.0.1:50325).
 * Supports Playwright / Puppeteer / Selenium attachment via ws.puppeteer / debug_port.
 */
export class LocalApiServer {
  private server: http.Server | null = null;
  private port = 50325;

  constructor(
    private readonly repo: EnterpriseRepository,
    private readonly launcher: BrowserLauncher
  ) {}

  get listenPort(): number {
    return this.port;
  }

  get baseUrl(): string {
    return this.server ? `http://127.0.0.1:${this.port}` : '';
  }

  async start(port = 50325): Promise<number> {
    if (this.server) {
      if (this.port === port) return this.port;
      await this.stop();
    }

    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        sendJson(res, 500, { code: -1, msg: (err as Error).message || 'Internal error', data: null });
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(port, '127.0.0.1', () => {
        const addr = this.server!.address();
        if (addr && typeof addr !== 'string') {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return this.port;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  private async authenticate(req: http.IncomingMessage, url: URL): Promise<boolean> {
    const settings = await this.repo.getSettingsInternal();
    if (!settings.requireApiKey) return true;
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const xApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
    const queryKey = url.searchParams.get('api_key') || '';
    const rawKey = bearer || xApiKey || queryKey;
    return this.repo.verifyApiKey(rawKey);
  }

  private async resolveProfileId(userIdOrSerial: string): Promise<string> {
    const direct = await this.repo.getProfileInternal(userIdOrSerial);
    if (direct) return direct.id;
    const sn = Number(userIdOrSerial);
    if (!Number.isNaN(sn) && sn > 0) {
      const sys = await this.repo.getSystemActor();
      const all = await this.repo.listProfiles(sys);
      const found = all.find((p) => p.serialNumber === sn);
      if (found) return found.id;
    }
    throw new Error(`未找到环境 user_id: ${userIdOrSerial}`);
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    const pathname = url.pathname;

    if (pathname === '/status' && req.method === 'GET') {
      sendJson(res, 200, {
        code: 0,
        msg: 'success',
        data: {
          service: 'AegisBrowser Enterprise Local API',
          version: '1.0.0',
          port: this.port,
          activeSessions: this.launcher.getRunningSessions().length,
        },
      });
      return;
    }

    const authed = await this.authenticate(req, url);
    if (!authed) {
      sendJson(res, 401, { code: 401, msg: 'Unauthorized: invalid or missing API Key', data: null });
      return;
    }

    const actor = await this.repo.getSystemActor();

    // AdsPower-compatible Browser Lifecycle Endpoints
    if (pathname === '/api/v1/browser/start' && req.method === 'GET') {
      const rawUserId = url.searchParams.get('user_id') || url.searchParams.get('serial_number') || '';
      if (!rawUserId) {
        sendJson(res, 400, { code: -1, msg: 'Missing user_id parameter', data: null });
        return;
      }
      const profileId = await this.resolveProfileId(rawUserId);
      const headless = url.searchParams.get('headless') === '1' || url.searchParams.get('headless') === 'true';
      const openDiagnostic = url.searchParams.get('open_diagnostic') === '1';
      const session = await this.launcher.launchProfile(actor, profileId, {
        headless,
        openDiagnostic,
      });
      sendJson(res, 200, {
        code: 0,
        msg: 'success',
        data: {
          ws: {
            puppeteer: session.wsEndpoint,
            selenium: `127.0.0.1:${session.debugPort}`,
          },
          debug_port: String(session.debugPort),
          proxy_bridge_port: session.proxyBridgePort ?? null,
          profile_id: session.profileId,
          serial_number: session.serialNumber,
        },
      });
      return;
    }

    if (pathname === '/api/v1/browser/stop' && req.method === 'GET') {
      const rawUserId = url.searchParams.get('user_id') || url.searchParams.get('serial_number') || '';
      if (!rawUserId) {
        sendJson(res, 400, { code: -1, msg: 'Missing user_id parameter', data: null });
        return;
      }
      const profileId = await this.resolveProfileId(rawUserId);
      await this.launcher.stopProfile(actor, profileId);
      sendJson(res, 200, { code: 0, msg: 'success', data: {} });
      return;
    }

    if (pathname === '/api/v1/browser/active' && req.method === 'GET') {
      const rawUserId = url.searchParams.get('user_id') || url.searchParams.get('serial_number') || '';
      if (!rawUserId) {
        sendJson(res, 400, { code: -1, msg: 'Missing user_id parameter', data: null });
        return;
      }
      const profileId = await this.resolveProfileId(rawUserId);
      const session = this.launcher.getSession(profileId);
      sendJson(res, 200, {
        code: 0,
        msg: 'success',
        data: session
          ? {
              status: 'Active',
              ws: {
                puppeteer: session.wsEndpoint,
                selenium: `127.0.0.1:${session.debugPort}`,
              },
              debug_port: String(session.debugPort),
            }
          : { status: 'Inactive' },
      });
      return;
    }

    if (pathname === '/api/v1/browser/list-active' && req.method === 'GET') {
      sendJson(res, 200, { code: 0, msg: 'success', data: { list: this.launcher.getRunningSessions() } });
      return;
    }

    // Profiles CRUD
    if (pathname === '/api/v1/user/list' && req.method === 'GET') {
      const groupId = url.searchParams.get('group_id') || undefined;
      const list = await this.repo.listProfiles(actor, groupId);
      sendJson(res, 200, {
        code: 0,
        msg: 'success',
        data: {
          list: list.map((p) => ({
            user_id: p.id,
            serial_number: String(p.serialNumber),
            name: p.name,
            group_id: p.groupId,
            platform: p.platform,
            os: p.fingerprint.os,
            proxy_id: p.proxyId,
            created_time: p.createdAt,
          })),
        },
      });
      return;
    }

    if (pathname === '/api/v1/user/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const os = (body.os as BrowserProfile['fingerprint']['os']) || 'windows';
      const fingerprint = (body.fingerprint_config as BrowserProfile['fingerprint']) || generateFingerprint({ os });
      const created = await this.repo.createProfile(actor, {
        name: String(body.name || `Env-${Date.now()}`),
        groupId: body.group_id ? String(body.group_id) : 'grp-default',
        platform: body.platform ? String(body.platform) : 'General',
        notes: body.remark ? String(body.remark) : '',
        proxyId: body.proxy_id ? String(body.proxy_id) : null,
        inlineProxy: body.user_proxy_config as ProxyConfig | undefined,
        fingerprint,
      });
      sendJson(res, 200, {
        code: 0,
        msg: 'success',
        data: { id: created.id, serial_number: String(created.serialNumber) },
      });
      return;
    }

    if (pathname === '/api/v1/user/update' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const userId = String(body.user_id || '');
      if (!userId) {
        sendJson(res, 400, { code: -1, msg: 'Missing user_id', data: null });
        return;
      }
      const updated = await this.repo.updateProfile(actor, userId, {
        name: body.name ? String(body.name) : undefined,
        groupId: body.group_id ? String(body.group_id) : undefined,
        notes: body.remark !== undefined ? String(body.remark) : undefined,
        fingerprint: body.fingerprint_config as BrowserProfile['fingerprint'] | undefined,
      });
      sendJson(res, 200, { code: 0, msg: 'success', data: { id: updated.id } });
      return;
    }

    if (pathname === '/api/v1/user/delete' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.user_ids) ? (body.user_ids as string[]) : [];
      for (const id of ids) {
        await this.launcher.stopProfile(actor, id).catch(() => {});
        await this.repo.deleteProfile(actor, id);
      }
      sendJson(res, 200, { code: 0, msg: 'success', data: { deleted: ids.length } });
      return;
    }

    // Groups
    if (pathname === '/api/v1/group/list' && req.method === 'GET') {
      const list = await this.repo.listGroups(actor);
      sendJson(res, 200, { code: 0, msg: 'success', data: { list } });
      return;
    }

    if (pathname === '/api/v1/group/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const grp = await this.repo.createGroup(actor, {
        name: String(body.group_name || body.name || 'New Group'),
        description: body.remark ? String(body.remark) : '',
      });
      sendJson(res, 200, { code: 0, msg: 'success', data: grp });
      return;
    }

    // Proxies
    if (pathname === '/api/v1/proxy/list' && req.method === 'GET') {
      const list = await this.repo.listProxies(actor);
      sendJson(res, 200, { code: 0, msg: 'success', data: { list } });
      return;
    }

    if (pathname === '/api/v1/proxy/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const prx = await this.repo.createProxy(actor, {
        name: body.name ? String(body.name) : undefined,
        protocol: (body.protocol as ProxyConfig['protocol']) || 'socks5',
        host: String(body.host || ''),
        port: Number(body.port || 0),
        username: body.username ? String(body.username) : '',
        password: body.password ? String(body.password) : '',
      });
      sendJson(res, 200, { code: 0, msg: 'success', data: prx });
      return;
    }

    if (pathname === '/api/v1/proxy/check' && req.method === 'POST') {
      const body = await readJsonBody(req);
      let proxyCfg: ProxyConfig | null = null;
      if (body.proxy_id) {
        proxyCfg = await this.repo.getProxyInternal(String(body.proxy_id));
      } else {
        proxyCfg = {
          protocol: (body.protocol as ProxyConfig['protocol']) || 'socks5',
          host: String(body.host || ''),
          port: Number(body.port || 0),
          username: body.username ? String(body.username) : '',
          password: body.password ? String(body.password) : '',
        };
      }
      if (!proxyCfg) {
        sendJson(res, 404, { code: -1, msg: 'Proxy not found', data: null });
        return;
      }
      const checkRes = await checkProxy(proxyCfg);
      if (proxyCfg.id) {
        await this.repo.saveProxyCheckResult(proxyCfg.id, checkRes);
      }
      sendJson(res, 200, { code: 0, msg: 'success', data: checkRes });
      return;
    }

    // Audit
    if (pathname === '/api/v1/audit/list' && req.method === 'GET') {
      const limit = Number(url.searchParams.get('limit') || 100);
      const list = await this.repo.listAuditLogs(actor, limit);
      sendJson(res, 200, { code: 0, msg: 'success', data: { list } });
      return;
    }

    sendJson(res, 404, { code: 404, msg: `Unknown endpoint: ${pathname}`, data: null });
  }
}
