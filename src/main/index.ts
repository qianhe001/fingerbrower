import path from 'node:path';
import { app, BrowserWindow, safeStorage } from 'electron';
import { LocalApiServer } from './api/local-api';
import { KernelManager } from './browser/kernel-manager';
import { BrowserLauncher } from './browser/launcher';
import { SqliteWasmDriver } from './db/driver';
import { PostgresDriver } from './db/postgres-driver';
import { EnterpriseRepository } from './db/repository';
import { initializeSchemaAndSeed } from './db/schema';
import { DiagnosticServer } from './diagnostic/test-server';
import { registerIpcHandlers } from './ipc/handlers';
import { CryptoService } from './security/crypto';

const isSmokeTest = process.argv.includes('--smoke-test');

let mainWindow: BrowserWindow | null = null;
let launcherRef: BrowserLauncher | null = null;
let apiServerRef: LocalApiServer | null = null;
let diagnosticRef: DiagnosticServer | null = null;
let dbRef: { close(): Promise<void> } | null = null;
let isQuitting = false;

async function bootstrap() {
  const dataDir = process.env.AEGIS_DATA_DIR || path.join(app.getPath('userData'), 'aegis-enterprise');

  const dbDriver =
    process.env.DB_DRIVER === 'postgres' && process.env.DATABASE_URL
      ? await PostgresDriver.open(process.env.DATABASE_URL)
      : await SqliteWasmDriver.open(path.join(dataDir, 'aegis.sqlite'));
  dbRef = dbDriver;

  await initializeSchemaAndSeed(dbDriver);
  const cryptoService = new CryptoService(dataDir, safeStorage);
  const repo = new EnterpriseRepository(dbDriver, cryptoService);

  const kernelManager = new KernelManager(repo);
  await kernelManager.syncSystemKernels();

  const diagnostic = new DiagnosticServer();
  diagnosticRef = diagnostic;
  const diagBaseUrl = await diagnostic.start(0);

  const launcher = new BrowserLauncher(dataDir, repo, kernelManager);
  launcherRef = launcher;
  launcher.setDiagnosticBaseUrl(diagBaseUrl);

  const settings = await repo.getSettingsInternal();
  const localApi = new LocalApiServer(repo, launcher);
  apiServerRef = localApi;
  if (settings.localApiEnabled) {
    try {
      await localApi.start(settings.localApiPort);
    } catch (err) {
      console.warn(`[AegisBrowser] Local API failed to bind port ${settings.localApiPort}:`, err);
    }
  }

  registerIpcHandlers({
    dataDir,
    repo,
    kernelManager,
    launcher,
    localApi,
    diagnostic,
  });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    show: !isSmokeTest,
    title: 'AegisBrowser Enterprise — 企业级多环境指纹隔离浏览器',
    backgroundColor: '#0F172A',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const indexHtml = path.join(__dirname, '..', 'dist', 'index.html');
    await mainWindow.loadFile(indexHtml);
  }

  if (isSmokeTest) {
    console.log(
      JSON.stringify({
        smokeTest: 'ok',
        localApiPort: localApi.listenPort,
        diagnosticUrl: diagBaseUrl,
        kernels: (await kernelManager.listKernels()).length,
      })
    );
    app.quit();
  }
}

app.whenReady().then(() => {
  bootstrap().catch((err) => {
    console.error('[AegisBrowser] Fatal startup error:', err);
    app.exit(1);
  });
});

app.on('before-quit', (event) => {
  if (isQuitting) return;
  isQuitting = true;
  event.preventDefault();
  (async () => {
    try {
      await launcherRef?.stopAll();
      await apiServerRef?.stop();
      await diagnosticRef?.stop();
      await dbRef?.close();
    } finally {
      app.exit(0);
    }
  })();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
