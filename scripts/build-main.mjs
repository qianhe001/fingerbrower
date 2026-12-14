import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-electron');
fs.mkdirSync(outDir, { recursive: true });

const commonOptions = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'pg', 'pg-native'],
  alias: {
    '@shared': path.join(root, 'src', 'shared'),
  },
};

await esbuild.build({
  ...commonOptions,
  entryPoints: [path.join(root, 'src', 'main', 'index.ts')],
  outfile: path.join(outDir, 'main.cjs'),
});

await esbuild.build({
  ...commonOptions,
  entryPoints: [path.join(root, 'src', 'main', 'preload.ts')],
  outfile: path.join(outDir, 'preload.cjs'),
});

await esbuild.build({
  ...commonOptions,
  entryPoints: [path.join(root, 'src', 'main', 'cli-server.ts')],
  outfile: path.join(outDir, 'cli-server.cjs'),
});

const wasmSrc = path.join(root, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
const wasmDest = path.join(outDir, 'sql-wasm.wasm');
if (fs.existsSync(wasmSrc)) {
  fs.copyFileSync(wasmSrc, wasmDest);
}

console.log('[build-main] Bundled main.cjs, preload.cjs, cli-server.cjs and copied sql-wasm.wasm');
