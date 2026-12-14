import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalProxyBridge } from '../src/main/proxy/proxy-bridge';

const closeables: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closeables.length > 0) {
    const fn = closeables.pop()!;
    await fn().catch(() => {});
  }
});

function startMockTargetServer(): Promise<number> {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: req.url, host: req.headers.host }));
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      closeables.push(() => new Promise((r) => srv.close(() => r())));
      resolve(addr.port);
    });
  });
}

function startMockAuthHttpProxy(expectedUser: string, expectedPass: string): Promise<{ port: number; hits: number[] }> {
  const hits: number[] = [];
  const expectedAuth = `Basic ${Buffer.from(`${expectedUser}:${expectedPass}`).toString('base64')}`;

  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.headers['proxy-authorization'] !== expectedAuth) {
        res.writeHead(407);
        res.end('Proxy Auth Required');
        return;
      }
      hits.push(1);
      const u = new URL(req.url!);
      const upstream = http.request(
        { host: u.hostname, port: Number(u.port || 80), path: u.pathname + u.search, method: req.method },
        (upRes) => {
          res.writeHead(upRes.statusCode || 200, upRes.headers);
          upRes.pipe(res);
        }
      );
      req.pipe(upstream);
    });

    srv.on('connect', (req, clientSock) => {
      if (req.headers['proxy-authorization'] !== expectedAuth) {
        clientSock.write('HTTP/1.1 407 Proxy Auth Required\r\n\r\n');
        clientSock.destroy();
        return;
      }
      hits.push(1);
      const [host, portStr] = (req.url || '').split(':');
      const remote = net.createConnection({ host, port: Number(portStr) }, () => {
        clientSock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        clientSock.pipe(remote);
        remote.pipe(clientSock);
      });
    });

    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      closeables.push(() => new Promise((r) => srv.close(() => r())));
      resolve({ port: addr.port, hits });
    });
  });
}

function startMockAuthSocks5Server(expectedUser: string, expectedPass: string): Promise<{ port: number; hits: number[] }> {
  const hits: number[] = [];
  return new Promise((resolve) => {
    const srv = net.createServer((sock) => {
      let stage: 'greeting' | 'auth' | 'request' | 'tunnel' = 'greeting';
      let buf = Buffer.alloc(0);

      const onData = (chunk: Buffer) => {
        if (stage === 'tunnel') return;
        buf = Buffer.concat([buf, chunk]);

        if (stage === 'greeting' && buf.length >= 2) {
          const nmethods = buf[1];
          if (buf.length < 2 + nmethods) return;
          buf = buf.subarray(2 + nmethods);
          sock.write(Buffer.from([0x05, 0x02])); // Require username/password auth
          stage = 'auth';
        }

        if (stage === 'auth' && buf.length >= 2) {
          const uLen = buf[1];
          if (buf.length < 3 + uLen) return;
          const pLen = buf[2 + uLen];
          if (buf.length < 3 + uLen + pLen) return;
          const user = buf.subarray(2, 2 + uLen).toString('utf8');
          const pass = buf.subarray(3 + uLen, 3 + uLen + pLen).toString('utf8');
          buf = buf.subarray(3 + uLen + pLen);
          if (user !== expectedUser || pass !== expectedPass) {
            sock.write(Buffer.from([0x01, 0x01]));
            sock.destroy();
            return;
          }
          sock.write(Buffer.from([0x01, 0x00]));
          stage = 'request';
        }

        if (stage === 'request' && buf.length >= 4) {
          const atyp = buf[3];
          let targetHost = '';
          let headerLen = 0;
          if (atyp === 0x01 && buf.length >= 10) {
            targetHost = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
            headerLen = 10;
          } else if (atyp === 0x03 && buf.length >= 5) {
            const dLen = buf[4];
            if (buf.length < 5 + dLen + 2) return;
            targetHost = buf.subarray(5, 5 + dLen).toString('utf8');
            headerLen = 5 + dLen + 2;
          } else {
            return;
          }
          const targetPort = buf.readUInt16BE(headerLen - 2);
          const excess = buf.subarray(headerLen);
          buf = Buffer.alloc(0);
          stage = 'tunnel';
          sock.off('data', onData);
          hits.push(1);

          const remote = net.createConnection({ host: targetHost, port: targetPort }, () => {
            sock.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            if (excess.length > 0) remote.write(excess);
            sock.pipe(remote);
            remote.pipe(sock);
          });
          remote.on('error', () => sock.destroy());
        }
      };

      sock.on('data', onData);
    });

    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      closeables.push(() => new Promise((r) => srv.close(() => r())));
      resolve({ port: addr.port, hits });
    });
  });
}

function httpGetViaLocalProxy(proxyPort: number, targetUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port: proxyPort,
        path: targetUrl,
        headers: { Host: new URL(targetUrl).host },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('error', reject);
  });
}

function connectTunnelViaLocalProxy(proxyPort: number, targetHost: string, targetPort: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
    });
    req.on('connect', (res, sock) => {
      if (res.statusCode !== 200) {
        reject(new Error(`CONNECT failed: ${res.statusCode}`));
        return;
      }
      sock.write(`GET /tunnel-ok HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\nConnection: close\r\n\r\n`);
      const chunks: Buffer[] = [];
      sock.on('data', (c: Buffer) => chunks.push(c));
      sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('LocalProxyBridge (HTTP & SOCKS5 with Auth)', () => {
  it('bridges HTTP GET and CONNECT tunnels through authenticated HTTP upstream proxy', async () => {
    const targetPort = await startMockTargetServer();
    const httpProxy = await startMockAuthHttpProxy('alice', 's3cr3t');

    const bridge = new LocalProxyBridge({
      protocol: 'http',
      host: '127.0.0.1',
      port: httpProxy.port,
      username: 'alice',
      password: 's3cr3t',
    });
    const bridgePort = await bridge.start();
    closeables.push(() => bridge.stop());

    const getBody = await httpGetViaLocalProxy(bridgePort, `http://127.0.0.1:${targetPort}/hello`);
    expect(JSON.parse(getBody)).toMatchObject({ ok: true, path: '/hello' });

    const tunnelResp = await connectTunnelViaLocalProxy(bridgePort, '127.0.0.1', targetPort);
    expect(tunnelResp).toContain('"path":"/tunnel-ok"');
    expect(httpProxy.hits.length).toBe(2);
  });

  it('bridges HTTP GET and CONNECT tunnels through authenticated RFC 1928/1929 SOCKS5 upstream proxy', async () => {
    const targetPort = await startMockTargetServer();
    const socksProxy = await startMockAuthSocks5Server('bob', 'p@ssw0rd');

    const bridge = new LocalProxyBridge({
      protocol: 'socks5',
      host: '127.0.0.1',
      port: socksProxy.port,
      username: 'bob',
      password: 'p@ssw0rd',
    });
    const bridgePort = await bridge.start();
    closeables.push(() => bridge.stop());

    const getBody = await httpGetViaLocalProxy(bridgePort, `http://127.0.0.1:${targetPort}/socks-http`);
    expect(JSON.parse(getBody)).toMatchObject({ ok: true, path: '/socks-http' });

    const tunnelResp = await connectTunnelViaLocalProxy(bridgePort, '127.0.0.1', targetPort);
    expect(tunnelResp).toContain('"path":"/tunnel-ok"');
    expect(socksProxy.hits.length).toBe(2);
  });
});
