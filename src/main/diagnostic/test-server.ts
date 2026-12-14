import http from 'node:http';

const DIAGNOSTIC_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AegisBrowser 指纹自检与隔离验证台</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    .container { max-width: 1120px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #1e293b; }
    .title { font-size: 22px; font-weight: 700; color: #f8fafc; margin: 0; }
    .badge { padding: 6px 12px; border-radius: 9999px; font-size: 12px; font-weight: 600; background: #10b98122; color: #34d399; border: 1px solid #10b98144; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 14px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px; }
    .card h3 { margin: 0 0 10px 0; font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8; }
    .row { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; border-bottom: 1px dashed #334155; font-size: 13px; }
    .row:last-child { border-bottom: none; }
    .key { color: #94a3b8; flex-shrink: 0; }
    .val { color: #f1f5f9; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; text-align: right; }
    .ok { color: #34d399; }
    .warn { color: #fbbf24; }
    .err { color: #f87171; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div>
        <h1 class="title">AegisBrowser Enterprise — 环境指纹与隔离检测</h1>
        <p id="subtitle" style="margin: 4px 0 0; font-size: 13px; color: #94a3b8;">正在执行全维度浏览器指纹探测...</p>
      </div>
      <span id="status-badge" class="badge">DETECTING...</span>
    </div>
    <div id="grid" class="grid"></div>
  </div>

  <script>
  (async function () {
    async function sha256Hex(input) {
      const str = typeof input === 'string' ? input : JSON.stringify(input);
      if (window.crypto && window.crypto.subtle) {
        const buf = new TextEncoder().encode(str);
        const digest = await window.crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
      }
      let h = 2166136261 >>> 0;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(16).padStart(8, '0');
    }

    // 1. Stealth & Native function check
    const webdriver = navigator.webdriver;
    let nativeToStringOk = false;
    try {
      const s = Function.prototype.toString.call(Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver').get);
      nativeToStringOk = s.includes('[native code]');
    } catch {
      nativeToStringOk = false;
    }

    // 2. ClientHints
    let highEntropy = {};
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        highEntropy = await navigator.userAgentData.getHighEntropyValues([
          'architecture', 'bitness', 'model', 'platformVersion', 'uaFullVersion', 'fullVersionList', 'wow64'
        ]);
      }
    } catch {}

    // 3. Canvas 2D hash
    let canvasHash = '';
    try {
      const c = document.createElement('canvas');
      c.width = 280;
      c.height = 60;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#f60';
      ctx.fillRect(10, 10, 120, 40);
      ctx.fillStyle = '#069';
      ctx.font = '16px Arial';
      ctx.fillText('AegisBrowser-FP-Check-2026', 14, 34);
      ctx.strokeStyle = 'rgba(102, 204, 0, 0.7)';
      ctx.arc(80, 30, 18, 0, Math.PI * 2);
      ctx.stroke();
      canvasHash = await sha256Hex(c.toDataURL());
    } catch (e) {
      canvasHash = 'error:' + e.message;
    }

    // 4. WebGL metadata & image hash
    let webgl = { vendor: '', renderer: '', unmaskedVendor: '', unmaskedRenderer: '', hash: '' };
    try {
      const glCanvas = document.createElement('canvas');
      glCanvas.width = 128;
      glCanvas.height = 128;
      const gl = glCanvas.getContext('webgl') || glCanvas.getContext('experimental-webgl');
      if (gl) {
        webgl.vendor = gl.getParameter(gl.VENDOR);
        webgl.renderer = gl.getParameter(gl.RENDERER);
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) {
          webgl.unmaskedVendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
          webgl.unmaskedRenderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        }
        gl.clearColor(0.2, 0.5, 0.8, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const pixels = new Uint8Array(64);
        gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        webgl.hash = await sha256Hex(Array.from(pixels).join(','));
      }
    } catch {}

    // 5. WebGPU
    let webgpuInfo = null;
    try {
      if (navigator.gpu) {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter && adapter.info) {
          webgpuInfo = {
            vendor: adapter.info.vendor,
            architecture: adapter.info.architecture,
            device: adapter.info.device,
            description: adapter.info.description,
          };
        }
      }
    } catch {}

    // 6. AudioContext hash
    let audioHash = '';
    let sampleRate = 0;
    try {
      const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (OfflineCtx) {
        const ctx = new OfflineCtx(1, 4096, 44100);
        sampleRate = ctx.sampleRate;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = 1000;
        const comp = ctx.createDynamicsCompressor();
        osc.connect(comp);
        comp.connect(ctx.destination);
        osc.start(0);
        const buf = await ctx.startRendering();
        const data = buf.getChannelData(0);
        let slice = [];
        for (let i = 0; i < 64; i++) slice.push(data[i].toFixed(9));
        audioHash = await sha256Hex(slice.join('|'));
      }
    } catch {}

    // 7. ClientRects hash
    let clientRectsHash = '';
    try {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;left:-9999px;font-size:15.3px;padding:3.7px;';
      probe.textContent = 'AegisBrowser ClientRects Probe';
      document.body.appendChild(probe);
      const r = probe.getBoundingClientRect();
      clientRectsHash = await sha256Hex([r.x, r.y, r.width, r.height].map(n => n.toFixed(6)).join(':'));
      probe.remove();
    } catch {}

    // 8. MediaDevices & SpeechVoices
    let mediaDevices = [];
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        mediaDevices = await navigator.mediaDevices.enumerateDevices();
      }
    } catch {}

    let voicesCount = 0;
    try {
      if (window.speechSynthesis) {
        voicesCount = window.speechSynthesis.getVoices().length;
      }
    } catch {}

    // 9. Port scan protection check (attempt blocked local port 22)
    let portScanBlocked = false;
    try {
      await fetch('http://127.0.0.1:22/probe', { mode: 'no-cors' });
    } catch (e) {
      if (String(e && e.message).includes('Port Scan Protection')) {
        portScanBlocked = true;
      }
    }

    // 10. Storage isolation helpers (LocalStorage, Cookie, IndexedDB)
    async function idbGet(key) {
      return new Promise((resolve) => {
        const req = indexedDB.open('aegis_isolation_db', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('kv');
        };
        req.onsuccess = () => {
          const tx = req.result.transaction('kv', 'readonly');
          const getReq = tx.objectStore('kv').get(key);
          getReq.onsuccess = () => resolve(getReq.result || null);
          getReq.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      });
    }

    async function idbSet(key, val) {
      return new Promise((resolve) => {
        const req = indexedDB.open('aegis_isolation_db', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('kv');
        };
        req.onsuccess = () => {
          const tx = req.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(val, key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
      });
    }

    const params = new URLSearchParams(window.location.search);
    const tokenToWrite = params.get('setToken');
    if (tokenToWrite) {
      localStorage.setItem('aegis_profile_token', tokenToWrite);
      document.cookie = 'aegis_cookie_token=' + encodeURIComponent(tokenToWrite) + '; path=/; max-age=86400';
      await idbSet('token', tokenToWrite);
    }

    const cookieMatch = document.cookie.match(/(?:^|;\\s*)aegis_cookie_token=([^;]+)/);
    const storageState = {
      localStorageToken: localStorage.getItem('aegis_profile_token'),
      cookieToken: cookieMatch ? decodeURIComponent(cookieMatch[1]) : null,
      indexedDbToken: await idbGet('token'),
    };

    const result = {
      profileIdParam: params.get('profileId') || '',
      stealth: {
        webdriver,
        nativeToStringOk,
        hasChromeObject: Boolean(window.chrome && window.chrome.runtime),
        portScanBlocked,
      },
      navigator: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        languages: navigator.languages,
        hardwareConcurrency: navigator.hardwareConcurrency,
        deviceMemory: navigator.deviceMemory,
        maxTouchPoints: navigator.maxTouchPoints,
        doNotTrack: navigator.doNotTrack,
        clientHints: highEntropy,
      },
      screen: {
        width: screen.width,
        height: screen.height,
        availWidth: screen.availWidth,
        availHeight: screen.availHeight,
        colorDepth: screen.colorDepth,
        devicePixelRatio: window.devicePixelRatio,
      },
      timezone: {
        iana: Intl.DateTimeFormat().resolvedOptions().timeZone,
        offsetMinutes: new Date().getTimezoneOffset(),
      },
      hashes: {
        canvasHash,
        webglHash: webgl.hash,
        audioHash,
        clientRectsHash,
      },
      webgl,
      webgpu: webgpuInfo,
      audioSampleRate: sampleRate,
      mediaDevices: mediaDevices.map(d => ({ kind: d.kind, deviceId: d.deviceId, groupId: d.groupId })),
      voicesCount,
      storage: storageState,
    };

    window.__AEGIS_DIAGNOSTIC__ = result;

    // Render visual UI cards
    document.getElementById('status-badge').textContent = webdriver === false && nativeToStringOk ? 'STEALTH PASS' : 'CHECK WARNING';
    document.getElementById('subtitle').textContent = '已完成 20+ 维度浏览器指纹采集与环境隔离验证';

    const sections = [
      {
        title: '隐身与反检测 (Stealth)',
        rows: [
          ['navigator.webdriver', String(webdriver)],
          ['toString() Native Mask', nativeToStringOk ? 'PASS (Native)' : 'WARN'],
          ['window.chrome.runtime', result.stealth.hasChromeObject ? 'Present' : 'Missing'],
          ['Port Scan Protection', portScanBlocked ? 'BLOCKED (127.0.0.1:22)' : 'Bypassed'],
        ],
      },
      {
        title: 'User-Agent & Client Hints',
        rows: [
          ['User-Agent', result.navigator.userAgent],
          ['Platform', result.navigator.platform],
          ['CH Platform', (highEntropy.platform || '-') + ' ' + (highEntropy.platformVersion || '')],
          ['CH Arch / Mobile', (highEntropy.architecture || '-') + ' / ' + String(highEntropy.mobile)],
        ],
      },
      {
        title: '硬件图形与媒体哈希 (Hashes)',
        rows: [
          ['Canvas 2D SHA-256', canvasHash],
          ['WebGL Image Hash', webgl.hash || '-'],
          ['AudioContext Hash', audioHash],
          ['ClientRects Hash', clientRectsHash],
        ],
      },
      {
        title: 'WebGL / WebGPU 显卡信息',
        rows: [
          ['Unmasked Vendor', webgl.unmaskedVendor || '-'],
          ['Unmasked Renderer', webgl.unmaskedRenderer || '-'],
          ['WebGPU Description', webgpuInfo ? webgpuInfo.description : 'N/A'],
        ],
      },
      {
        title: '时区 / 语言 / 屏幕',
        rows: [
          ['IANA 时区', result.timezone.iana + ' (UTC offset ' + result.timezone.offsetMinutes + 'm)'],
          ['Languages', (result.navigator.languages || []).join(', ')],
          ['Screen / DPR', result.screen.width + 'x' + result.screen.height + ' @' + result.screen.devicePixelRatio + 'x'],
        ],
      },
      {
        title: '硬件设备与存储隔离',
        rows: [
          ['CPU / Memory / Touch', result.navigator.hardwareConcurrency + ' cores / ' + result.navigator.deviceMemory + 'GB / ' + result.navigator.maxTouchPoints],
          ['MediaDevices / Voices', mediaDevices.length + ' devices / ' + voicesCount + ' voices'],
          ['LocalStorage Token', storageState.localStorageToken || '(empty)'],
          ['Cookie / IDB Token', (storageState.cookieToken || '-') + ' / ' + (storageState.indexedDbToken || '-')],
        ],
      },
    ];

    const grid = document.getElementById('grid');
    for (const sec of sections) {
      const card = document.createElement('div');
      card.className = 'card';
      const h = document.createElement('h3');
      h.textContent = sec.title;
      card.appendChild(h);
      for (const [k, v] of sec.rows) {
        const row = document.createElement('div');
        row.className = 'row';
        const ke = document.createElement('span');
        ke.className = 'key';
        ke.textContent = k;
        const ve = document.createElement('span');
        ve.className = 'val';
        ve.textContent = v;
        row.appendChild(ke);
        row.appendChild(ve);
        card.appendChild(row);
      }
      grid.appendChild(card);
    }
  })();
  </script>
</body>
</html>`;

export class DiagnosticServer {
  private server: http.Server | null = null;
  private port = 0;

  get baseUrl(): string {
    return this.port ? `http://127.0.0.1:${this.port}` : '';
  }

  async start(preferredPort = 0): Promise<string> {
    if (this.server) return this.baseUrl;

    this.server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/fingerprint-check' || url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(DIAGNOSTIC_HTML);
        return;
      }
      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end('Not Found');
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(preferredPort, '127.0.0.1', () => {
        const addr = this.server!.address();
        if (addr && typeof addr !== 'string') {
          this.port = addr.port;
        }
        resolve();
      });
    });

    return this.baseUrl;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}
