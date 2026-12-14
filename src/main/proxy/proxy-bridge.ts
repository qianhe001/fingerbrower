import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { URL } from 'node:url';
import type { ProxyConfig } from '@shared/types';
import { connectSocks5 } from './socks5-client';

export interface ProxyBridgeStats {
  bytesIn: number;
  bytesOut: number;
  requestCount: number;
}

/**
 * Per-profile local HTTP proxy bridge bound to 127.0.0.1:<ephemeral>.
 * Translates Chrome's local HTTP proxy traffic (HTTP + CONNECT tunnels) into
 * upstream HTTP / HTTPS / SOCKS5 proxies with username/password authentication.
 */
export class LocalProxyBridge {
  private server: http.Server | null = null;
  private activeSockets = new Set<net.Socket>();
  private port = 0;
  private stats: ProxyBridgeStats = { bytesIn: 0, bytesOut: 0, requestCount: 0 };

  constructor(private readonly upstream: ProxyConfig) {}

  get listenPort(): number {
    return this.port;
  }

  getStats(): ProxyBridgeStats {
    return { ...this.stats };
  }

  async start(): Promise<number> {
    if (this.server) return this.port;

    this.server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
        }
        res.end(`Proxy Bridge Error: ${(err as Error).message}`);
      });
    });

    this.server.on('connect', (req, clientSocket, head) => {
      this.handleConnect(req, clientSocket as net.Socket, head).catch(() => {
        try {
          clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          clientSocket.destroy();
        } catch {
          // ignore
        }
      });
    });

    this.server.on('connection', (sock) => {
      this.trackSocket(sock);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => {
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
    for (const sock of this.activeSockets) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    this.activeSockets.clear();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  private trackSocket(sock: net.Socket): void {
    this.activeSockets.add(sock);
    sock.once('close', () => {
      this.activeSockets.delete(sock);
    });
  }

  private getAuthHeader(): string | null {
    if (!this.upstream.username && !this.upstream.password) return null;
    const token = Buffer.from(`${this.upstream.username || ''}:${this.upstream.password || ''}`).toString('base64');
    return `Basic ${token}`;
  }

  private async openUpstreamTunnel(targetHost: string, targetPort: number): Promise<net.Socket> {
    if (this.upstream.protocol === 'socks5') {
      const sock = await connectSocks5({
        proxyHost: this.upstream.host,
        proxyPort: this.upstream.port,
        targetHost,
        targetPort,
        username: this.upstream.username,
        password: this.upstream.password,
      });
      this.trackSocket(sock);
      return sock;
    }

    if (this.upstream.protocol === 'http' || this.upstream.protocol === 'https') {
      const sock = await this.connectHttpTunnel(targetHost, targetPort);
      this.trackSocket(sock);
      return sock;
    }

    const direct = net.createConnection({ host: targetHost, port: targetPort });
    this.trackSocket(direct);
    await new Promise<void>((resolve, reject) => {
      direct.once('connect', resolve);
      direct.once('error', reject);
    });
    return direct;
  }

  private connectHttpTunnel(targetHost: string, targetPort: number): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const isTlsProxy = this.upstream.protocol === 'https';
      const sock: net.Socket = isTlsProxy
        ? tls.connect({ host: this.upstream.host, port: this.upstream.port, servername: this.upstream.host })
        : net.createConnection({ host: this.upstream.host, port: this.upstream.port });

      const timeout = setTimeout(() => {
        sock.destroy(new Error('HTTP upstream proxy CONNECT timeout'));
      }, 15000);

      const authHeader = this.getAuthHeader();
      const connectLines = [
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
        `Host: ${targetHost}:${targetPort}`,
        ...(authHeader ? [`Proxy-Authorization: ${authHeader}`] : []),
        'Proxy-Connection: Keep-Alive',
        '',
        '',
      ];

      let responseBuf = Buffer.alloc(0);
      const onData = (chunk: Buffer) => {
        responseBuf = Buffer.concat([responseBuf, chunk]);
        const headerEnd = responseBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;

        sock.off('data', onData);
        sock.off('error', onErr);
        clearTimeout(timeout);

        const headerText = responseBuf.subarray(0, headerEnd).toString('utf8');
        const statusLine = headerText.split('\r\n')[0] || '';
        const match = statusLine.match(/HTTP\/\d\.\d\s+(\d+)/);
        const statusCode = match ? Number(match[1]) : 0;
        if (statusCode < 200 || statusCode >= 300) {
          sock.destroy();
          reject(new Error(`Upstream HTTP proxy rejected CONNECT: ${statusLine}`));
          return;
        }
        const excess = responseBuf.subarray(headerEnd + 4);
        if (excess.length > 0) {
          sock.unshift(excess);
        }
        resolve(sock);
      };

      const onErr = (err: Error) => {
        clearTimeout(timeout);
        sock.off('data', onData);
        reject(err);
      };

      sock.on('data', onData);
      sock.once('error', onErr);
      sock.once(isTlsProxy ? 'secureConnect' : 'connect', () => {
        sock.write(connectLines.join('\r\n'));
      });
    });
  }

  private async handleConnect(req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): Promise<void> {
    this.stats.requestCount += 1;
    const rawTarget = req.url || '';
    const lastColon = rawTarget.lastIndexOf(':');
    const targetHost = lastColon > 0 ? rawTarget.slice(0, lastColon) : rawTarget;
    const targetPort = lastColon > 0 ? Number(rawTarget.slice(lastColon + 1)) : 443;

    const upstreamSocket = await this.openUpstreamTunnel(targetHost, targetPort);

    clientSocket.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: AegisBrowser-Bridge\r\n\r\n');
    if (head && head.length > 0) {
      this.stats.bytesOut += head.length;
      upstreamSocket.write(head);
    }

    clientSocket.on('data', (c) => {
      this.stats.bytesOut += c.length;
    });
    upstreamSocket.on('data', (c) => {
      this.stats.bytesIn += c.length;
    });

    clientSocket.pipe(upstreamSocket);
    upstreamSocket.pipe(clientSocket);

    const cleanup = () => {
      clientSocket.destroy();
      upstreamSocket.destroy();
    };
    clientSocket.once('error', cleanup);
    upstreamSocket.once('error', cleanup);
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.stats.requestCount += 1;
    const targetUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    // If upstream is HTTP/HTTPS proxy, forward standard proxy request directly
    if (this.upstream.protocol === 'http' || this.upstream.protocol === 'https') {
      const headers: Record<string, string | string[] | undefined> = { ...req.headers };
      delete headers['proxy-connection'];
      const authHeader = this.getAuthHeader();
      if (authHeader) {
        headers['proxy-authorization'] = authHeader;
      }

      const proxyReq = http.request({
        host: this.upstream.host,
        port: this.upstream.port,
        method: req.method,
        path: targetUrl.toString(),
        headers,
      });

      proxyReq.on('response', (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.on('data', (chunk: Buffer) => {
          this.stats.bytesIn += chunk.length;
        });
        proxyRes.pipe(res);
      });

      proxyReq.on('error', (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
        }
        res.end(`Upstream HTTP proxy error: ${err.message}`);
      });

      req.on('data', (chunk: Buffer) => {
        this.stats.bytesOut += chunk.length;
      });
      req.pipe(proxyReq);
      return;
    }

    // For SOCKS5 or direct, open tunnel socket and issue HTTP/1.1 request via custom agent connection
    const targetHost = targetUrl.hostname;
    const targetPort = Number(targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80));
    const tunnelSocket = await this.openUpstreamTunnel(targetHost, targetPort);

    const reqHeaders = { ...req.headers };
    delete reqHeaders['proxy-connection'];
    delete reqHeaders['proxy-authorization'];
    reqHeaders['host'] = targetUrl.host;
    reqHeaders['connection'] = 'close';

    const agent = new http.Agent({ keepAlive: false });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (agent as any).createConnection = () => tunnelSocket;

    const outbound = http.request(
      {
        host: targetHost,
        port: targetPort,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: req.method,
        headers: reqHeaders,
        agent,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 200, upstreamRes.headers);
        upstreamRes.on('data', (chunk: Buffer) => {
          this.stats.bytesIn += chunk.length;
        });
        upstreamRes.pipe(res);
      }
    );

    outbound.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
      }
      res.end(`SOCKS5 HTTP error: ${err.message}`);
    });

    req.on('data', (chunk: Buffer) => {
      this.stats.bytesOut += chunk.length;
    });
    req.pipe(outbound);
  }
}
