import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { COUNTRY_GEO_PRESETS } from '@shared/fingerprint-presets';
import type { ProxyCheckResult, ProxyConfig } from '@shared/types';
import { LocalProxyBridge } from './proxy-bridge';

function fetchJsonViaBridge(
  targetUrl: string,
  bridgePort: number | null,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const timer = setTimeout(() => {
      reject(new Error(`Proxy check timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const handleResponse = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        clearTimeout(timer);
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(JSON.parse(text) as Record<string, unknown>);
        } catch (err) {
          reject(err);
        }
      });
    };

    if (!bridgePort) {
      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.get(targetUrl, { timeout: timeoutMs }, handleResponse);
      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      return;
    }

    if (parsed.protocol === 'http:') {
      const req = http.get(
        {
          host: '127.0.0.1',
          port: bridgePort,
          path: targetUrl,
          headers: { Host: parsed.host },
          timeout: timeoutMs,
        },
        handleResponse
      );
      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      return;
    }

    // HTTPS over local bridge CONNECT tunnel
    const connectReq = http.request({
      host: '127.0.0.1',
      port: bridgePort,
      method: 'CONNECT',
      path: `${parsed.hostname}:${parsed.port || 443}`,
    });
    connectReq.on('connect', (_res, socket) => {
      const req = https.get(
        {
          host: parsed.hostname,
          port: Number(parsed.port || 443),
          path: `${parsed.pathname}${parsed.search}`,
          servername: parsed.hostname,
          createConnection: () => socket,
          timeout: timeoutMs,
        },
        handleResponse
      );
      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    connectReq.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    connectReq.end();
  });
}

function mapLanguages(countryCode?: string): string[] {
  if (!countryCode) return ['en-US', 'en'];
  const preset = COUNTRY_GEO_PRESETS[countryCode.toUpperCase()];
  if (preset) return preset.languages;
  return ['en-US', 'en'];
}

export async function checkProxy(
  proxy: ProxyConfig,
  options?: { timeoutMs?: number; testUrl?: string }
): Promise<ProxyCheckResult> {
  const timeoutMs = options?.timeoutMs ?? 10000;
  const started = Date.now();
  let bridge: LocalProxyBridge | null = null;

  try {
    let bridgePort: number | null = null;
    if (proxy.protocol !== 'direct' && proxy.host) {
      bridge = new LocalProxyBridge(proxy);
      bridgePort = await bridge.start();
    }

    const urls = options?.testUrl
      ? [options.testUrl]
      : [
          'http://ip-api.com/json/?fields=status,message,country,countryCode,regionName,city,lat,lon,timezone,isp,query',
          'https://ipwho.is/',
        ];

    let lastError: Error | null = null;
    for (const url of urls) {
      try {
        const data = await fetchJsonViaBridge(url, bridgePort, timeoutMs);
        const latencyMs = Date.now() - started;
        const countryCode = String(data.countryCode || data.country_code || '').toUpperCase() || undefined;
        const tz =
          typeof data.timezone === 'string'
            ? data.timezone
            : typeof (data.timezone as { id?: string } | undefined)?.id === 'string'
              ? (data.timezone as { id: string }).id
              : undefined;

        return {
          ok: true,
          ip: String(data.query || data.ip || ''),
          country: String(data.country || ''),
          countryCode,
          region: String(data.regionName || data.region || ''),
          city: String(data.city || ''),
          timezone: tz,
          latitude: typeof data.lat === 'number' ? data.lat : typeof data.latitude === 'number' ? data.latitude : undefined,
          longitude: typeof data.lon === 'number' ? data.lon : typeof data.longitude === 'number' ? data.longitude : undefined,
          isp: String(data.isp || (data.connection as { isp?: string } | undefined)?.isp || ''),
          latencyMs,
          suggestedLanguages: mapLanguages(countryCode),
        };
      } catch (err) {
        lastError = err as Error;
      }
    }

    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: lastError?.message || '代理连通性检测失败',
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: (err as Error).message,
    };
  } finally {
    if (bridge) {
      await bridge.stop();
    }
  }
}
