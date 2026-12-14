import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LocalApiServer } from '../src/main/api/local-api';
import { KernelManager } from '../src/main/browser/kernel-manager';
import { BrowserLauncher } from '../src/main/browser/launcher';
import { SqliteWasmDriver } from '../src/main/db/driver';
import { EnterpriseRepository } from '../src/main/db/repository';
import { initializeSchemaAndSeed } from '../src/main/db/schema';
import { DiagnosticServer } from '../src/main/diagnostic/test-server';
import { CryptoService } from '../src/main/security/crypto';
import { generateFingerprint } from '../src/shared/fingerprint-generator';

interface DiagnosticReport {
  stealth: {
    webdriver: boolean;
    nativeToStringOk: boolean;
    hasChromeObject: boolean;
    portScanBlocked: boolean;
  };
  navigator: {
    userAgent: string;
    platform: string;
    languages: string[];
    hardwareConcurrency: number;
    deviceMemory: number;
    clientHints: {
      platform?: string;
      architecture?: string;
      mobile?: boolean;
    };
  };
  screen: {
    width: number;
    height: number;
    devicePixelRatio: number;
  };
  timezone: {
    iana: string;
  };
  hashes: {
    canvasHash: string;
    webglHash: string;
    audioHash: string;
    clientRectsHash: string;
  };
  webgl: {
    unmaskedVendor: string;
    unmaskedRenderer: string;
  };
  mediaDevices: Array<{ kind: string; deviceId: string }>;
  storage: {
    localStorageToken: string | null;
    cookieToken: string | null;
    indexedDbToken: string | null;
  };
}

function httpGetJson<T = Record<string, unknown>>(url: string): Promise<T> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T));
      })
      .on('error', reject);
  });
}

async function waitForDiagnostic(launcher: BrowserLauncher, profileId: string, timeoutMs = 15000): Promise<DiagnosticReport> {
  const cdp = launcher.getCdpSession(profileId);
  if (!cdp) throw new Error(`No CDP session for ${profileId}`);

  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const report = await cdp.evaluateOnPrimary<DiagnosticReport | undefined>('window.__AEGIS_DIAGNOSTIC__');
      if (report && report.hashes && report.hashes.canvasHash) {
        return report;
      }
    } catch {
      // page still loading
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for __AEGIS_DIAGNOSTIC__ on ${profileId}`);
}

describe('E2E Real Chrome Fingerprint Spoofing, Storage Isolation & Local API', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-e2e-'));
  let db: SqliteWasmDriver | null = null;
  let launcher: BrowserLauncher | null = null;
  let apiServer: LocalApiServer | null = null;
  let diagServer: DiagnosticServer | null = null;

  afterAll(async () => {
    await launcher?.stopAll().catch(() => {});
    await apiServer?.stop().catch(() => {});
    await diagServer?.stop().catch(() => {});
    await db?.close().catch(() => {});
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('launches two isolated Chrome profiles concurrently with distinct fingerprints and isolated persistent storage', async () => {
    db = await SqliteWasmDriver.open(path.join(tempDir, 'e2e.sqlite'));
    await initializeSchemaAndSeed(db);
    const repo = new EnterpriseRepository(db, new CryptoService(tempDir));
    const kernelManager = new KernelManager(repo);
    const kernels = await kernelManager.syncSystemKernels();
    expect(kernels.some((k) => k.isAvailable)).toBe(true);

    diagServer = new DiagnosticServer();
    const diagUrl = await diagServer.start(0);

    launcher = new BrowserLauncher(tempDir, repo, kernelManager);
    launcher.setDiagnosticBaseUrl(diagUrl);

    apiServer = new LocalApiServer(repo, launcher);
    const apiPort = await apiServer.start(0);

    const statusRes = await httpGetJson<{ code: number; data: { port: number } }>(
      `http://127.0.0.1:${apiPort}/status`
    );
    expect(statusRes.code).toBe(0);
    expect(statusRes.data.port).toBe(apiPort);

    const owner = await repo.getSystemActor();

    const fpA = generateFingerprint({
      os: 'windows',
      seed: 'e2e-profile-A-seed',
      countryCode: 'US',
    });
    fpA.screen = { ...fpA.screen, width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, devicePixelRatio: 1 };
    fpA.hardware.hardwareConcurrency = 12;

    const fpB = generateFingerprint({
      os: 'macos',
      seed: 'e2e-profile-B-seed',
      countryCode: 'JP',
    });
    fpB.screen = { ...fpB.screen, width: 1440, height: 900, availWidth: 1440, availHeight: 875, devicePixelRatio: 2 };
    fpB.hardware.hardwareConcurrency = 8;

    const profileA = await repo.createProfile(owner, {
      name: 'E2E Profile A (Win-US)',
      fingerprint: fpA,
      startupUrls: [`${diagUrl}/fingerprint-check?profileId=A&setToken=SECRET_TOKEN_A_2026`],
    });

    const profileB = await repo.createProfile(owner, {
      name: 'E2E Profile B (Mac-JP)',
      fingerprint: fpB,
      startupUrls: [`${diagUrl}/fingerprint-check?profileId=B`],
    });

    // Launch Profile A via Local API (headless)
    const startA = await httpGetJson<{
      code: number;
      data: { ws: { puppeteer: string }; debug_port: string };
    }>(`http://127.0.0.1:${apiPort}/api/v1/browser/start?user_id=${profileA.id}&headless=1`);
    expect(startA.code).toBe(0);
    expect(startA.data.ws.puppeteer).toContain('ws://127.0.0.1:');

    // Launch Profile B concurrently via Local API (headless)
    const startB = await httpGetJson<{
      code: number;
      data: { ws: { puppeteer: string }; debug_port: string };
    }>(`http://127.0.0.1:${apiPort}/api/v1/browser/start?user_id=${profileB.id}&headless=1`);
    expect(startB.code).toBe(0);
    expect(startB.data.debug_port).not.toBe(startA.data.debug_port);

    const [diagA, diagB] = await Promise.all([
      waitForDiagnostic(launcher, profileA.id),
      waitForDiagnostic(launcher, profileB.id),
    ]);

    // 1. Stealth & anti-detection checks
    expect(diagA.stealth.webdriver).toBe(false);
    expect(diagB.stealth.webdriver).toBe(false);
    expect(diagA.stealth.nativeToStringOk).toBe(true);
    expect(diagB.stealth.nativeToStringOk).toBe(true);
    expect(diagA.stealth.portScanBlocked).toBe(true);
    expect(diagB.stealth.portScanBlocked).toBe(true);

    // 2. Full fingerprint isolation between Profile A & Profile B
    expect(diagA.navigator.userAgent).toContain('Windows NT');
    expect(diagB.navigator.userAgent).toContain('Macintosh');
    expect(diagA.navigator.platform).toBe('Win32');
    expect(diagB.navigator.platform).toBe('MacIntel');
    expect(diagA.navigator.clientHints.platform).toBe('Windows');
    expect(diagB.navigator.clientHints.platform).toBe('macOS');

    expect(diagA.timezone.iana).toBe('America/New_York');
    expect(diagB.timezone.iana).toBe('Asia/Tokyo');
    expect(diagA.navigator.languages[0]).toBe('en-US');
    expect(diagB.navigator.languages[0]).toBe('ja-JP');

    expect(diagA.screen.width).toBe(1920);
    expect(diagB.screen.width).toBe(1440);
    expect(diagA.screen.devicePixelRatio).toBe(1);
    expect(diagB.screen.devicePixelRatio).toBe(2);

    expect(diagA.navigator.hardwareConcurrency).toBe(12);
    expect(diagB.navigator.hardwareConcurrency).toBe(8);

    expect(diagA.webgl.unmaskedRenderer).not.toBe(diagB.webgl.unmaskedRenderer);
    expect(diagA.hashes.canvasHash).not.toBe(diagB.hashes.canvasHash);
    expect(diagA.hashes.audioHash).not.toBe(diagB.hashes.audioHash);
    expect(diagA.hashes.clientRectsHash).not.toBe(diagB.hashes.clientRectsHash);

    // 3. Storage isolation: Profile A wrote SECRET_TOKEN_A_2026; Profile B MUST NOT see it!
    expect(diagA.storage.localStorageToken).toBe('SECRET_TOKEN_A_2026');
    expect(diagA.storage.cookieToken).toBe('SECRET_TOKEN_A_2026');
    expect(diagA.storage.indexedDbToken).toBe('SECRET_TOKEN_A_2026');

    expect(diagB.storage.localStorageToken).toBeNull();
    expect(diagB.storage.cookieToken).toBeNull();
    expect(diagB.storage.indexedDbToken).toBeNull();

    // 4. Stop both via Local API & verify persistence of Profile A's storage on relaunch
    const stopA = await httpGetJson<{ code: number }>(
      `http://127.0.0.1:${apiPort}/api/v1/browser/stop?user_id=${profileA.id}`
    );
    expect(stopA.code).toBe(0);
    await httpGetJson(`http://127.0.0.1:${apiPort}/api/v1/browser/stop?user_id=${profileB.id}`);

    const activeAfterStop = await httpGetJson<{ data: { status: string } }>(
      `http://127.0.0.1:${apiPort}/api/v1/browser/active?user_id=${profileA.id}`
    );
    expect(activeAfterStop.data.status).toBe('Inactive');

    // Relaunch Profile A WITHOUT ?setToken and verify its isolated storage persisted!
    await launcher.launchProfile(owner, profileA.id, {
      headless: true,
      startupUrls: [`${diagUrl}/fingerprint-check?profileId=A`],
    });
    const diagAReloaded = await waitForDiagnostic(launcher, profileA.id);
    expect(diagAReloaded.storage.localStorageToken).toBe('SECRET_TOKEN_A_2026');
    expect(diagAReloaded.storage.cookieToken).toBe('SECRET_TOKEN_A_2026');
    expect(diagAReloaded.storage.indexedDbToken).toBe('SECRET_TOKEN_A_2026');
    // And deterministic Canvas hash stays identical across restarts for the same profile!
    expect(diagAReloaded.hashes.canvasHash).toBe(diagA.hashes.canvasHash);

    await launcher.stopProfile(owner, profileA.id);
  }, 60000);
});
