import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

const isWin = process.platform === 'win32';
const npxCmd = isWin ? 'npm.cmd' : 'npm';

function waitForPort(port, host = '127.0.0.1', timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = new net.Socket();
      sock.setTimeout(1000);
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 300);
        }
      });
      sock.once('timeout', () => {
        sock.destroy();
        setTimeout(attempt, 300);
      });
      sock.connect(port, host);
    };
    attempt();
  });
}

async function run() {
  const viteProc = spawn(isWin ? 'npx.cmd' : 'npx', ['vite', '--port', '5173'], {
    stdio: 'inherit',
    shell: isWin,
  });

  await waitForPort(5173);

  const buildMain = spawn(npxCmd, ['run', 'build:main'], {
    stdio: 'inherit',
    shell: isWin,
  });
  await new Promise((res, rej) => {
    buildMain.on('exit', (code) => (code === 0 ? res() : rej(new Error(`build:main exited ${code}`))));
  });

  const electronBin = path.join(
    process.cwd(),
    'node_modules',
    '.bin',
    isWin ? 'electron.cmd' : 'electron'
  );
  const electronProc = spawn(electronBin, ['dist-electron/main.cjs'], {
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173',
    },
  });

  const cleanup = () => {
    try { viteProc.kill(); } catch {}
    try { electronProc.kill(); } catch {}
  };

  electronProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
