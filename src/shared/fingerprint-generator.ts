import { CHROMIUM_VERSIONS, COUNTRY_GEO_PRESETS, OS_PRESETS } from './fingerprint-presets';
import type {
  FingerprintAuditIssue,
  FingerprintAuditResult,
  FingerprintConfig,
  FingerprintDiffItem,
  FingerprintOS,
  ProxyConfig,
} from './types';

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function createSeededRng(seed: string): () => number {
  let state = fnv1aHash(seed || 'aegis-default-seed') || 1;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateRandomSeed(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function pick<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

export function formatAcceptLanguage(langs: string[]): string {
  if (!langs.length) return 'en-US,en;q=0.9';
  return langs
    .map((lang, idx) => {
      if (idx === 0) return lang;
      const q = Math.max(0.1, Number((1 - idx * 0.1).toFixed(1)));
      return `${lang};q=${q}`;
    })
    .join(',');
}

export function buildUserAgent(os: FingerprintOS, uaToken: string, browserVersion: string): string {
  const major = browserVersion.split('.')[0] || '136';
  if (os === 'ios') {
    return `Mozilla/5.0 (${uaToken}) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/${browserVersion} Mobile/15E148 Safari/604.1`;
  }
  if (os === 'android') {
    return `Mozilla/5.0 (${uaToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Mobile Safari/537.36`;
  }
  return `Mozilla/5.0 (${uaToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

export function buildClientHints(
  os: FingerprintOS,
  platformVersion: string,
  architecture: string,
  bitness: string,
  mobile: boolean,
  browserVersion: string,
  uaToken: string
) {
  const major = browserVersion.split('.')[0] || '136';
  const preset = OS_PRESETS[os];
  const modelMatch = uaToken.match(/Android \d+;\s*([^)]+)/);
  const model = mobile && os === 'android' ? (modelMatch?.[1]?.trim() || 'Pixel 8 Pro') : '';

  const brands = [
    { brand: 'Chromium', version: major },
    { brand: 'Google Chrome', version: major },
    { brand: 'Not:A-Brand', version: '24' },
  ];
  const fullVersionList = [
    { brand: 'Chromium', version: browserVersion },
    { brand: 'Google Chrome', version: browserVersion },
    { brand: 'Not:A-Brand', version: '24.0.0.0' },
  ];

  return {
    platform: preset.clientHintsPlatform,
    platformVersion,
    architecture,
    bitness,
    model,
    mobile,
    wow64: false,
    brands,
    fullVersionList,
  };
}

export interface GenerateFingerprintOptions {
  os?: FingerprintOS;
  seed?: string;
  browserVersion?: string;
  countryCode?: string;
  timezone?: string;
  languages?: string[];
  latitude?: number;
  longitude?: number;
  proxyIp?: string;
}

export function generateFingerprint(options: GenerateFingerprintOptions = {}): FingerprintConfig {
  const seed = options.seed || generateRandomSeed();
  const rng = createSeededRng(seed);

  const osPool: FingerprintOS[] = ['windows', 'macos', 'linux'];
  const os: FingerprintOS = options.os || pick(rng, osPool);
  const preset = OS_PRESETS[os];
  const osVer = pick(rng, preset.osVersions);
  const browserVersion = options.browserVersion || pick(rng, CHROMIUM_VERSIONS);
  const arch = pick(rng, preset.architectures);
  const screenPreset = pick(rng, preset.screens);
  const gpu = pick(rng, preset.gpus);
  const cores = pick(rng, preset.hardwareConcurrency);
  const mem = pick(rng, preset.deviceMemory);
  const maxTouch = pick(rng, preset.maxTouchPoints);

  const geoPreset =
    (options.countryCode && COUNTRY_GEO_PRESETS[options.countryCode.toUpperCase()]) ||
    COUNTRY_GEO_PRESETS.US;

  const tzValue = options.timezone || geoPreset.timezone;
  const langList = options.languages?.length ? options.languages : geoPreset.languages;

  const latJitter = (rng() - 0.5) * 0.04;
  const lonJitter = (rng() - 0.5) * 0.04;
  const latitude = Number(((options.latitude ?? geoPreset.latitude) + latJitter).toFixed(5));
  const longitude = Number(((options.longitude ?? geoPreset.longitude) + lonJitter).toFixed(5));

  const hexUpper = (len: number) => {
    let out = '';
    const chars = '0123456789ABCDEF';
    for (let i = 0; i < len; i++) {
      out += chars[Math.floor(rng() * chars.length) % chars.length];
    }
    return out;
  };

  const macBytes = [
    '02',
    hexUpper(2),
    hexUpper(2),
    hexUpper(2),
    hexUpper(2),
    hexUpper(2),
  ];

  const userAgent = buildUserAgent(os, osVer.uaToken, browserVersion);
  const clientHints = buildClientHints(
    os,
    osVer.platformVersion,
    arch,
    preset.bitness,
    preset.mobile,
    browserVersion,
    osVer.uaToken
  );

  // Subtle realistic taskbar offset for desktop
  const taskbarOffset = os === 'windows' ? 40 : os === 'macos' ? 25 : 28;
  const availHeight = preset.mobile ? screenPreset.height : Math.max(480, screenPreset.height - taskbarOffset);

  // Subset of OS fonts (guaranteed realistic core + randomized optional fonts)
  const coreCount = Math.min(preset.fonts.length, Math.max(12, Math.floor(preset.fonts.length * 0.75)));
  const fonts = preset.fonts.filter((_, idx) => idx < coreCount || rng() > 0.3);

  const localOctet = Math.floor(rng() * 200) + 10;

  return {
    seed,
    os,
    osVersion: osVer.label,
    browserVersion,
    userAgent,
    clientHints,
    screen: {
      mode: 'custom',
      width: screenPreset.width,
      height: screenPreset.height,
      availWidth: screenPreset.width,
      availHeight,
      colorDepth: 24,
      pixelDepth: 24,
      devicePixelRatio: screenPreset.devicePixelRatio,
    },
    timezone: {
      mode: 'custom',
      value: tzValue,
    },
    languages: {
      mode: 'custom',
      list: [...langList],
      acceptLanguage: formatAcceptLanguage(langList),
    },
    geolocation: {
      mode: 'allow',
      basedOnIp: true,
      latitude,
      longitude,
      accuracy: Math.floor(rng() * 40) + 15,
    },
    webrtc: {
      mode: options.proxyIp ? 'replace' : 'disabled',
      publicIp: options.proxyIp || '',
      localIp: `192.168.1.${localOctet}`,
    },
    canvas: { mode: 'noise' },
    webgl: {
      imageMode: 'noise',
      metadataMode: 'custom',
      vendor: gpu.vendor,
      renderer: gpu.renderer,
      unmaskedVendor: gpu.unmaskedVendor,
      unmaskedRenderer: gpu.unmaskedRenderer,
      maxTextureSize: gpu.maxTextureSize,
      maxRenderbufferSize: gpu.maxRenderbufferSize,
    },
    webgpu: {
      mode: 'custom',
      ...gpu.webgpu,
    },
    audio: {
      mode: 'noise',
      sampleRate: os === 'macos' ? 48000 : pick(rng, [44100, 48000]),
      maxChannelCount: 2,
    },
    clientRects: { mode: 'noise' },
    fonts: {
      mode: 'custom',
      list: fonts,
    },
    hardware: {
      hardwareConcurrency: cores,
      deviceMemory: mem,
      maxTouchPoints: maxTouch,
    },
    mediaDevices: {
      mode: 'custom',
      audioInputs: 1,
      audioOutputs: 1,
      videoInputs: rng() > 0.25 ? 1 : 0,
    },
    speechVoices: { mode: 'custom' },
    battery: {
      mode: 'custom',
      charging: preset.mobile ? rng() > 0.5 : true,
      level: preset.mobile ? Number((0.45 + rng() * 0.5).toFixed(2)) : 1,
      chargingTime: 0,
      dischargingTime: preset.mobile ? 18000 : Infinity,
    },
    networkInfo: {
      effectiveType: '4g',
      downlink: Number((8 + rng() * 12).toFixed(1)),
      rtt: Math.floor(25 + rng() * 45),
      saveData: false,
    },
    doNotTrack: 'unspecified',
    portScanProtection: {
      enabled: true,
      allowedPorts: [],
    },
    deviceName: `${preset.devicePrefix}${hexUpper(6)}`,
    macAddress: macBytes.join(':'),
    stealth: {
      hideWebdriver: true,
      spoofChromeRuntime: true,
      maskNativeFunctions: true,
      protectIframes: true,
    },
  };
}

export function evaluateFingerprintConsistency(
  fp: FingerprintConfig,
  proxy?: ProxyConfig | null
): FingerprintAuditResult {
  const issues: FingerprintAuditIssue[] = [];
  let score = 100;

  const deduct = (issue: FingerprintAuditIssue, points: number) => {
    issues.push(issue);
    score -= points;
  };

  const ua = fp.userAgent.toLowerCase();
  const renderer = fp.webgl.unmaskedRenderer.toLowerCase();
  const vendor = fp.webgl.unmaskedVendor.toLowerCase();
  const chPlatform = fp.clientHints.platform.toLowerCase();

  // 1. OS vs UA check
  if (fp.os === 'windows' && !ua.includes('windows')) {
    deduct(
      {
        code: 'OS_UA_MISMATCH',
        severity: 'high',
        dimension: 'User-Agent / OS',
        message: '操作系统设为 Windows，但 User-Agent 不包含 Windows 标识',
        suggestion: '点击「随机生成指纹」或手动同步 Windows User-Agent',
      },
      25
    );
  }
  if (fp.os === 'macos' && !ua.includes('macintosh') && !ua.includes('mac os')) {
    deduct(
      {
        code: 'OS_UA_MISMATCH',
        severity: 'high',
        dimension: 'User-Agent / OS',
        message: '操作系统设为 macOS，但 User-Agent 不匹配 Mac 设备',
        suggestion: '点击「随机生成指纹」或选择 macOS User-Agent',
      },
      25
    );
  }
  if (fp.os === 'linux' && (!ua.includes('linux') || ua.includes('android'))) {
    deduct(
      {
        code: 'OS_UA_MISMATCH',
        severity: 'high',
        dimension: 'User-Agent / OS',
        message: '操作系统设为 Linux 桌面，但 User-Agent 不匹配 Linux x86_64',
        suggestion: '更新 User-Agent 为 X11; Linux x86_64',
      },
      25
    );
  }

  // 2. OS vs Client Hints check
  if (
    (fp.os === 'windows' && chPlatform !== 'windows') ||
    (fp.os === 'macos' && chPlatform !== 'macos') ||
    (fp.os === 'linux' && chPlatform !== 'linux')
  ) {
    deduct(
      {
        code: 'OS_CH_MISMATCH',
        severity: 'high',
        dimension: 'Client Hints',
        message: `OS (${fp.os}) 与 ClientHints platform (${fp.clientHints.platform}) 不一致`,
        suggestion: '同步 ClientHints.platform 与操作系统一致',
      },
      20
    );
  }

  // 3. OS vs GPU WebGL Renderer check
  if (fp.webgl.metadataMode === 'custom') {
    if (fp.os === 'windows' && (renderer.includes('apple') || vendor.includes('apple') || renderer.includes('mesa'))) {
      deduct(
        {
          code: 'WIN_GPU_MISMATCH',
          severity: 'high',
          dimension: 'WebGL GPU',
          message: 'Windows 环境使用了 Apple Metal 或 Linux Mesa 显卡特征，极易被风控识别为伪造环境',
          suggestion: '切换为 NVIDIA / AMD / Intel Direct3D11 ANGLE 显卡',
        },
        30
      );
    }
    if (fp.os === 'macos' && (renderer.includes('direct3d') || renderer.includes('d3d11') || renderer.includes('nvidia'))) {
      deduct(
        {
          code: 'MAC_GPU_MISMATCH',
          severity: 'high',
          dimension: 'WebGL GPU',
          message: 'macOS 环境不应出现 Direct3D11 / NVIDIA Windows 显卡渲染器',
          suggestion: '切换为 Apple M1/M2/M3/M4 ANGLE Metal Renderer',
        },
        30
      );
    }
    if (fp.os === 'linux' && (renderer.includes('direct3d') || renderer.includes('apple'))) {
      deduct(
        {
          code: 'LINUX_GPU_MISMATCH',
          severity: 'high',
          dimension: 'WebGL GPU',
          message: 'Linux 环境不应出现 Direct3D 或 Apple Metal 渲染器',
          suggestion: '切换为 Mesa OpenGL / Vulkan 渲染器',
        },
        25
      );
    }
  }

  // 4. Mobile touch vs Desktop check
  if ((fp.os === 'windows' || fp.os === 'macos' || fp.os === 'linux') && fp.clientHints.mobile) {
    deduct(
      {
        code: 'DESKTOP_MOBILE_FLAG',
        severity: 'medium',
        dimension: 'Client Hints',
        message: '桌面系统环境开启了 mobile=true 标记',
        suggestion: '将 ClientHints.mobile 设为 false',
      },
      15
    );
  }

  // 5. Proxy vs WebRTC / Timezone check
  const hasProxy = Boolean(proxy && proxy.protocol !== 'direct' && proxy.host);
  if (hasProxy && fp.webrtc.mode === 'real') {
    deduct(
      {
        code: 'WEBRTC_LEAK_RISK',
        severity: 'high',
        dimension: 'WebRTC',
        message: '已配置代理但 WebRTC 为「真实模式」，可能直接暴露本机真实公网/内网 IP',
        suggestion: '将 WebRTC 设为「替换」或「禁用」以防止 UDP 泄漏',
      },
      25
    );
  }

  if (
    hasProxy &&
    proxy?.lastCheckTimezone &&
    fp.timezone.mode === 'custom' &&
    fp.timezone.value !== proxy.lastCheckTimezone
  ) {
    deduct(
      {
        code: 'TZ_PROXY_MISMATCH',
        severity: 'medium',
        dimension: '时区 / 代理 GeoIP',
        message: `环境时区 (${fp.timezone.value}) 与代理出口 IP 时区 (${proxy.lastCheckTimezone}) 不一致`,
        suggestion: '开启「基于代理 IP 自动匹配时区」或手动对齐时区',
      },
      15
    );
  }

  // 6. Stealth checks
  if (!fp.stealth.hideWebdriver || !fp.stealth.maskNativeFunctions) {
    deduct(
      {
        code: 'STEALTH_DISABLED',
        severity: 'medium',
        dimension: '隐身保护',
        message: '未开启 webdriver 隐藏或原生函数 toString 伪装，自动化检测站点可识别注入痕迹',
        suggestion: '开启 hideWebdriver 与 maskNativeFunctions',
      },
      15
    );
  }

  if (fp.canvas.mode === 'real' && fp.webgl.imageMode === 'real' && fp.audio.mode === 'real') {
    deduct(
      {
        code: 'NO_NOISE_PROTECTION',
        severity: 'low',
        dimension: 'Canvas / WebGL / Audio',
        message: 'Canvas、WebGL 图像与 Audio 均处于真实模式，多开窗口硬件特征可能产生碰撞关联',
        suggestion: '建议全部开启确定性「噪音 (Noise)」模式',
      },
      10
    );
  }

  score = Math.max(0, Math.min(100, score));
  const level: FingerprintAuditResult['level'] =
    score >= 90 ? 'excellent' : score >= 75 ? 'good' : score >= 50 ? 'warning' : 'risk';

  return { score, level, issues };
}

export function diffFingerprints(a: FingerprintConfig, b: FingerprintConfig): FingerprintDiffItem[] {
  const rows: [string, string, string, string][] = [
    ['seed', '确定性种子 (Seed)', a.seed, b.seed],
    ['os', '操作系统', `${a.os} ${a.osVersion}`, `${b.os} ${b.osVersion}`],
    ['userAgent', 'User-Agent', a.userAgent, b.userAgent],
    ['clientHints', 'Client Hints Platform', `${a.clientHints.platform} ${a.clientHints.platformVersion} (${a.clientHints.architecture})`, `${b.clientHints.platform} ${b.clientHints.platformVersion} (${b.clientHints.architecture})`],
    ['screen', '屏幕分辨率 / DPR', `${a.screen.width}x${a.screen.height} @${a.screen.devicePixelRatio}x`, `${b.screen.width}x${b.screen.height} @${b.screen.devicePixelRatio}x`],
    ['timezone', '时区', `${a.timezone.mode}: ${a.timezone.value}`, `${b.timezone.mode}: ${b.timezone.value}`],
    ['languages', '语言 (Accept-Language)', a.languages.list.join(', '), b.languages.list.join(', ')],
    ['geolocation', '地理位置', `${a.geolocation.mode} (${a.geolocation.latitude}, ${a.geolocation.longitude})`, `${b.geolocation.mode} (${b.geolocation.latitude}, ${b.geolocation.longitude})`],
    ['webrtc', 'WebRTC', `${a.webrtc.mode} (${a.webrtc.publicIp || 'auto'} / ${a.webrtc.localIp})`, `${b.webrtc.mode} (${b.webrtc.publicIp || 'auto'} / ${b.webrtc.localIp})`],
    ['canvas', 'Canvas 2D', a.canvas.mode, b.canvas.mode],
    ['webgl', 'WebGL GPU', `${a.webgl.imageMode} | ${a.webgl.unmaskedRenderer}`, `${b.webgl.imageMode} | ${b.webgl.unmaskedRenderer}`],
    ['webgpu', 'WebGPU Adapter', `${a.webgpu.mode} | ${a.webgpu.description}`, `${b.webgpu.mode} | ${b.webgpu.description}`],
    ['audio', 'AudioContext', `${a.audio.mode} (${a.audio.sampleRate}Hz)`, `${b.audio.mode} (${b.audio.sampleRate}Hz)`],
    ['clientRects', 'ClientRects', a.clientRects.mode, b.clientRects.mode],
    ['fonts', '系统字体数量', `${a.fonts.mode} (${a.fonts.list.length} fonts)`, `${b.fonts.mode} (${b.fonts.list.length} fonts)`],
    ['hardware', 'CPU / 内存 / 触控', `${a.hardware.hardwareConcurrency} cores / ${a.hardware.deviceMemory}GB / touch:${a.hardware.maxTouchPoints}`, `${b.hardware.hardwareConcurrency} cores / ${b.hardware.deviceMemory}GB / touch:${b.hardware.maxTouchPoints}`],
    ['mediaDevices', '媒体设备数量', `mic:${a.mediaDevices.audioInputs} spk:${a.mediaDevices.audioOutputs} cam:${a.mediaDevices.videoInputs}`, `mic:${b.mediaDevices.audioInputs} spk:${b.mediaDevices.audioOutputs} cam:${b.mediaDevices.videoInputs}`],
    ['portScan', '端口扫描保护', a.portScanProtection.enabled ? 'Enabled' : 'Disabled', b.portScanProtection.enabled ? 'Enabled' : 'Disabled'],
    ['device', '设备名 / MAC', `${a.deviceName} (${a.macAddress})`, `${b.deviceName} (${b.macAddress})`],
  ];

  return rows.map(([dimension, label, valueA, valueB]) => ({
    dimension,
    label,
    valueA,
    valueB,
    isDifferent: valueA !== valueB,
  }));
}
