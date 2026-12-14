import fs from 'node:fs';
import path from 'node:path';

export function buildHelperExtension(extensionDir: string, injectionScript: string): string {
  fs.mkdirSync(extensionDir, { recursive: true });

  const manifest = {
    manifest_version: 3,
    name: 'AegisBrowser Fingerprint Helper',
    version: '1.0.0',
    description: 'Per-profile defense-in-depth fingerprint guard for Chromium/Custom kernels.',
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['inject.js'],
        run_at: 'document_start',
        all_frames: true,
        world: 'MAIN',
      },
    ],
  };

  fs.writeFileSync(path.join(extensionDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(extensionDir, 'inject.js'), injectionScript, 'utf8');
  return extensionDir;
}

export function readExtensionManifest(extensionDir: string): { name: string; version: string; description: string } {
  const manifestPath = path.join(extensionDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`选定目录缺少 manifest.json: ${extensionDir}`);
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    name?: string;
    version?: string;
    description?: string;
  };
  return {
    name: raw.name || path.basename(extensionDir),
    version: raw.version || '1.0.0',
    description: raw.description || '',
  };
}
