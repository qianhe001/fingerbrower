import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { KernelRecord } from '@shared/types';
import type { EnterpriseRepository } from '../db/repository';

interface CandidateKernel {
  id: string;
  name: string;
  type: KernelRecord['type'];
  paths: string[];
  isDefault?: boolean;
}

function getWindowsCandidates(): CandidateKernel[] {
  const localApp = process.env.LOCALAPPDATA || '';
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  return [
    {
      id: 'krn-chrome',
      name: 'Google Chrome (System)',
      type: 'chrome',
      isDefault: true,
      paths: [
        path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(progFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(progFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ],
    },
    {
      id: 'krn-edge',
      name: 'Microsoft Edge (System)',
      type: 'edge',
      paths: [
        path.join(progFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(progFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ],
    },
    {
      id: 'krn-chromium',
      name: 'Chromium',
      type: 'chromium',
      paths: [
        path.join(localApp, 'Chromium', 'Application', 'chrome.exe'),
        path.join(progFiles, 'Chromium', 'Application', 'chrome.exe'),
      ],
    },
  ];
}

function getPosixCandidates(): CandidateKernel[] {
  if (process.platform === 'darwin') {
    return [
      {
        id: 'krn-chrome',
        name: 'Google Chrome (macOS)',
        type: 'chrome',
        isDefault: true,
        paths: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
      },
      {
        id: 'krn-edge',
        name: 'Microsoft Edge (macOS)',
        type: 'edge',
        paths: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
      },
      {
        id: 'krn-chromium',
        name: 'Chromium (macOS)',
        type: 'chromium',
        paths: ['/Applications/Chromium.app/Contents/MacOS/Chromium'],
      },
    ];
  }

  return [
    {
      id: 'krn-chrome',
      name: 'Google Chrome (Linux)',
      type: 'chrome',
      isDefault: true,
      paths: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
    },
    {
      id: 'krn-chromium',
      name: 'Chromium (Linux)',
      type: 'chromium',
      paths: ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
    },
  ];
}

function readExecutableVersion(exePath: string): string {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exePath.replace(/'/g, "''")}').VersionInfo.ProductVersion`],
        { timeout: 4000, encoding: 'utf8' }
      ).trim();
      if (out) return out;
    } else {
      const out = execFileSync(exePath, ['--version'], { timeout: 4000, encoding: 'utf8' }).trim();
      const match = out.match(/(\d+\.\d+\.\d+\.\d+)/);
      if (match) return match[1];
    }
  } catch {
    // ignore version query failure
  }
  return 'unknown';
}

export class KernelManager {
  constructor(private readonly repo: EnterpriseRepository) {}

  async syncSystemKernels(): Promise<KernelRecord[]> {
    const candidates = process.platform === 'win32' ? getWindowsCandidates() : getPosixCandidates();
    for (const c of candidates) {
      const found = c.paths.find((p) => fs.existsSync(p));
      if (found) {
        const version = readExecutableVersion(found);
        await this.repo.upsertDetectedKernelInternal({
          id: c.id,
          name: c.name,
          type: c.type,
          version,
          executablePath: found,
          isDefault: c.isDefault,
        });
      }
    }
    return this.listKernels();
  }

  async listKernels(): Promise<KernelRecord[]> {
    const kernels = await this.repo.listKernelsInternal();
    return kernels.map((k) => ({
      ...k,
      isAvailable: fs.existsSync(k.executablePath),
    }));
  }

  async resolveKernel(preferredKernelId?: string | null): Promise<KernelRecord> {
    const kernels = await this.listKernels();
    if (preferredKernelId) {
      const exact = kernels.find((k) => k.id === preferredKernelId && k.isAvailable);
      if (exact) return exact;
    }
    const def = kernels.find((k) => k.isDefault && k.isAvailable);
    if (def) return def;
    const anyAvailable = kernels.find((k) => k.isAvailable);
    if (anyAvailable) return anyAvailable;

    // Last-ditch re-scan
    const rescanned = await this.syncSystemKernels();
    const available = rescanned.find((k) => k.isAvailable);
    if (available) return available;
    throw new Error('未检测到可用的 Chrome / Edge / Chromium 浏览器内核，请在「内核管理」中注册自定义内核路径');
  }
}
