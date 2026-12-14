import os from 'node:os';
import path from 'node:path';
import { LocalApiServer } from './api/local-api';
import { KernelManager } from './browser/kernel-manager';
import { BrowserLauncher } from './browser/launcher';
import { SqliteWasmDriver } from './db/driver';
import { PostgresDriver } from './db/postgres-driver';
import { EnterpriseRepository } from './db/repository';
import { initializeSchemaAndSeed } from './db/schema';
import { DiagnosticServer } from './diagnostic/test-server';
import { CryptoService } from './security/crypto';

async function main() {
  const dataDir = process.env.AEGIS_DATA_DIR || path.join(os.homedir(), '.aegis-browser-enterprise');
  const dbDriver =
    process.env.DB_DRIVER === 'postgres' && process.env.DATABASE_URL
      ? await PostgresDriver.open(process.env.DATABASE_URL)
      : await SqliteWasmDriver.open(path.join(dataDir, 'aegis.sqlite'));

  const seeded = await initializeSchemaAndSeed(dbDriver);
  const cryptoService = new CryptoService(dataDir);
  const repo = new EnterpriseRepository(dbDriver, cryptoService);
  const kernelManager = new KernelManager(repo);
  await kernelManager.syncSystemKernels();

  const diagnostic = new DiagnosticServer();
  const diagUrl = await diagnostic.start(0);

  const launcher = new BrowserLauncher(dataDir, repo, kernelManager);
  launcher.setDiagnosticBaseUrl(diagUrl);

  const settings = await repo.getSettingsInternal();
  const apiPort = Number(process.env.AEGIS_API_PORT || settings.localApiPort || 50325);
  const api = new LocalApiServer(repo, launcher);
  await api.start(apiPort);

  console.log(`[AegisBrowser CLI] DataDir: ${dataDir}`);
  console.log(`[AegisBrowser CLI] Diagnostic: ${diagUrl}/fingerprint-check`);
  console.log(`[AegisBrowser CLI] Local API:  http://127.0.0.1:${api.listenPort}`);
  if (seeded.defaultApiKey) {
    console.log(`[AegisBrowser CLI] Initial API Key: ${seeded.defaultApiKey}`);
  }

  const shutdown = async () => {
    await launcher.stopAll();
    await api.stop();
    await diagnostic.stop();
    await dbDriver.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[AegisBrowser CLI] Failed to start:', err);
  process.exit(1);
});
