import type { FingerprintConfig } from '@shared/types';

export interface FingerprintScriptOptions {
  allowedLocalPorts?: number[];
}

export function buildFingerprintInjectionScript(
  profileId: string,
  fp: FingerprintConfig,
  options: FingerprintScriptOptions = {}
): string {
  const payload = {
    profileId,
    fp,
    allowedLocalPorts: options.allowedLocalPorts || [],
  };
  const serialized = JSON.stringify(payload);

  return `(() => {
  const CONFIG = ${serialized};
  const MARKER = Symbol.for('__aegis_fp_patched__');

  function applyToWindow(win) {
    if (!win || win[MARKER]) return;
    try {
      Object.defineProperty(win, MARKER, { value: true, configurable: false, enumerable: false });
    } catch {
      return;
    }

    const fp = CONFIG.fp;

    // Deterministic seeded PRNG (FNV-1a + Mulberry32)
    function hashSeed(str) {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return h >>> 0;
    }

    function createRng(seedStr) {
      let state = hashSeed(seedStr) || 1;
      return function () {
        state |= 0;
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const baseRng = createRng(fp.seed + ':' + CONFIG.profileId);

    // Function.prototype.toString native masking
    const nativeStrings = new WeakMap();
    const origToString = win.Function.prototype.toString;
    if (fp.stealth && fp.stealth.maskNativeFunctions) {
      const patchedToString = function toString() {
        if (typeof this === 'function' && nativeStrings.has(this)) {
          return nativeStrings.get(this);
        }
        return origToString.call(this);
      };
      nativeStrings.set(patchedToString, 'function toString() { [native code] }');
      try {
        Object.defineProperty(win.Function.prototype, 'toString', {
          value: patchedToString,
          writable: true,
          configurable: true,
        });
      } catch {}
    }

    function markNative(fn, name) {
      if (fp.stealth && fp.stealth.maskNativeFunctions && typeof fn === 'function') {
        nativeStrings.set(fn, 'function ' + (name || fn.name || '') + '() { [native code] }');
      }
      return fn;
    }

    function defineGetter(target, prop, getter) {
      if (!target) return;
      try {
        const fn = markNative(getter, 'get ' + prop);
        Object.defineProperty(target, prop, {
          get: fn,
          configurable: true,
          enumerable: true,
        });
      } catch {}
    }

    function defineMethod(target, prop, fn) {
      if (!target) return;
      try {
        markNative(fn, prop);
        Object.defineProperty(target, prop, {
          value: fn,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } catch {}
    }

    // 1. Stealth: navigator.webdriver & window.chrome
    if (fp.stealth && fp.stealth.hideWebdriver) {
      try {
        delete win.navigator.webdriver;
      } catch {}
      defineGetter(win.Navigator && win.Navigator.prototype, 'webdriver', function () {
        return false;
      });
    }

    if (fp.stealth && fp.stealth.spoofChromeRuntime) {
      if (!win.chrome) {
        try {
          Object.defineProperty(win, 'chrome', {
            value: {},
            writable: true,
            configurable: true,
            enumerable: true,
          });
        } catch {}
      }
      if (win.chrome) {
        if (!win.chrome.runtime) {
          win.chrome.runtime = {
            OnInstalledReason: {
              CHROME_UPDATE: 'chrome_update',
              INSTALL: 'install',
              SHARED_MODULE_UPDATE: 'shared_module_update',
              UPDATE: 'update',
            },
            OnRestartRequiredReason: {
              APP_UPDATE: 'app_update',
              OS_UPDATE: 'os_update',
              PERIODIC: 'periodic',
            },
            PlatformArch: { ARM: 'arm', ARM64: 'arm64', MIPS: 'mips', MIPS64: 'mips64', X86_32: 'x86-32', X86_64: 'x86-64' },
            PlatformOs: { ANDROID: 'android', CROS: 'cros', LINUX: 'linux', MAC: 'mac', OPENBSD: 'openbsd', WIN: 'win' },
            RequestUpdateCheckStatus: { NO_UPDATE: 'no_update', THROTTLED: 'throttled', UPDATE_AVAILABLE: 'update_available' },
          };
        }
        if (!win.chrome.loadTimes) {
          win.chrome.loadTimes = markNative(function loadTimes() {
            return {
              commitLoadTime: Date.now() / 1000 - 0.2,
              connectionInfo: 'h2',
              finishDocumentLoadTime: Date.now() / 1000 - 0.05,
              finishLoadTime: Date.now() / 1000,
              firstPaintAfterLoadTime: 0,
              firstPaintTime: Date.now() / 1000 - 0.1,
              navigationType: 'Other',
              npnNegotiatedProtocol: 'h2',
              requestTime: Date.now() / 1000 - 0.3,
              startLoadTime: Date.now() / 1000 - 0.25,
              wasAlternateProtocolAvailable: false,
              wasFetchedViaSpdy: true,
              wasNpnNegotiated: true,
            };
          }, 'loadTimes');
        }
        if (!win.chrome.csi) {
          win.chrome.csi = markNative(function csi() {
            return { onloadT: Date.now(), pageT: 180.4, startE: Date.now() - 200, tran: 15 };
          }, 'csi');
        }
      }
    }

    // 2. Navigator hardware, UA, languages, clientHints, doNotTrack
    const navProto = win.Navigator && win.Navigator.prototype;
    if (navProto) {
      if (fp.userAgent) {
        defineGetter(navProto, 'userAgent', function () { return fp.userAgent; });
        const appVer = fp.userAgent.startsWith('Mozilla/') ? fp.userAgent.slice(8) : fp.userAgent;
        defineGetter(navProto, 'appVersion', function () { return appVer; });
      }
      const platformMap = {
        windows: 'Win32',
        macos: 'MacIntel',
        linux: 'Linux x86_64',
        android: 'Linux armv8l',
        ios: 'iPhone',
      };
      defineGetter(navProto, 'platform', function () {
        return platformMap[fp.os] || 'Win32';
      });
      defineGetter(navProto, 'vendor', function () {
        return fp.os === 'ios' ? 'Apple Computer, Inc.' : 'Google Inc.';
      });

      if (fp.languages && fp.languages.mode !== 'real' && Array.isArray(fp.languages.list) && fp.languages.list.length) {
        const frozenLangs = Object.freeze([...fp.languages.list]);
        defineGetter(navProto, 'languages', function () { return frozenLangs; });
        defineGetter(navProto, 'language', function () { return frozenLangs[0]; });
      }

      if (fp.hardware) {
        defineGetter(navProto, 'hardwareConcurrency', function () { return fp.hardware.hardwareConcurrency; });
        defineGetter(navProto, 'deviceMemory', function () { return fp.hardware.deviceMemory; });
        defineGetter(navProto, 'maxTouchPoints', function () { return fp.hardware.maxTouchPoints; });
      }

      if (fp.doNotTrack !== undefined) {
        const dntVal = fp.doNotTrack === 'unspecified' ? null : fp.doNotTrack;
        defineGetter(navProto, 'doNotTrack', function () { return dntVal; });
      }

      if (fp.clientHints) {
        const ch = fp.clientHints;
        const uaDataObj = {
          brands: ch.brands,
          mobile: ch.mobile,
          platform: ch.platform,
          toJSON: markNative(function toJSON() {
            return { brands: ch.brands, mobile: ch.mobile, platform: ch.platform };
          }, 'toJSON'),
          getHighEntropyValues: markNative(async function getHighEntropyValues(hints) {
            const res = { brands: ch.brands, mobile: ch.mobile, platform: ch.platform };
            if (Array.isArray(hints)) {
              if (hints.includes('architecture')) res.architecture = ch.architecture;
              if (hints.includes('bitness')) res.bitness = ch.bitness;
              if (hints.includes('model')) res.model = ch.model;
              if (hints.includes('platformVersion')) res.platformVersion = ch.platformVersion;
              if (hints.includes('uaFullVersion')) res.uaFullVersion = fp.browserVersion;
              if (hints.includes('fullVersionList')) res.fullVersionList = ch.fullVersionList;
              if (hints.includes('wow64')) res.wow64 = ch.wow64;
            }
            return res;
          }, 'getHighEntropyValues'),
        };
        defineGetter(navProto, 'userAgentData', function () { return uaDataObj; });
      }
    }

    // 3. Screen & DevicePixelRatio
    if (fp.screen && fp.screen.mode === 'custom') {
      const scrProto = win.Screen && win.Screen.prototype;
      if (scrProto) {
        defineGetter(scrProto, 'width', function () { return fp.screen.width; });
        defineGetter(scrProto, 'height', function () { return fp.screen.height; });
        defineGetter(scrProto, 'availWidth', function () { return fp.screen.availWidth; });
        defineGetter(scrProto, 'availHeight', function () { return fp.screen.availHeight; });
        defineGetter(scrProto, 'colorDepth', function () { return fp.screen.colorDepth; });
        defineGetter(scrProto, 'pixelDepth', function () { return fp.screen.pixelDepth; });
      }
      defineGetter(win, 'devicePixelRatio', function () { return fp.screen.devicePixelRatio; });
    }

    // 4. Canvas 2D & OffscreenCanvas deterministic noise
    if (fp.canvas && fp.canvas.mode !== 'real') {
      const canvasProto = win.HTMLCanvasElement && win.HTMLCanvasElement.prototype;
      const ctx2dProto = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
      const offscreenProto = win.OffscreenCanvas && win.OffscreenCanvas.prototype;

      const origToDataURL = canvasProto && canvasProto.toDataURL;
      const origToBlob = canvasProto && canvasProto.toBlob;
      const origGetImageData = ctx2dProto && ctx2dProto.getImageData;
      const origConvertToBlob = offscreenProto && offscreenProto.convertToBlob;

      const canvasNoiseRng = createRng(fp.seed + ':canvas');
      const deltaR = (canvasNoiseRng() > 0.5 ? 1 : -1) * (1 + Math.floor(canvasNoiseRng() * 2));
      const deltaG = (canvasNoiseRng() > 0.5 ? 1 : -1) * (1 + Math.floor(canvasNoiseRng() * 2));
      const deltaB = (canvasNoiseRng() > 0.5 ? 1 : -1) * (1 + Math.floor(canvasNoiseRng() * 2));
      const stride = 17 + Math.floor(canvasNoiseRng() * 19);

      function perturbPixels(data, width, height) {
        if (fp.canvas.mode === 'block') {
          data.fill(0);
          return;
        }
        const total = width * height;
        if (total <= 0) return;
        let touched = 0;
        for (let p = 0; p < total && touched < 32; p += stride) {
          const i = p * 4;
          if (data[i + 3] > 0) {
            data[i] = Math.min(255, Math.max(0, data[i] + deltaR));
            data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + deltaG));
            data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + deltaB));
            touched++;
          }
        }
        if (touched === 0 && data.length >= 4) {
          data[0] = (data[0] + Math.abs(deltaR)) & 255;
        }
      }

      function cloneWithNoise(sourceCanvas) {
        const w = sourceCanvas.width || 1;
        const h = sourceCanvas.height || 1;
        const scratch = win.document.createElement('canvas');
        scratch.width = w;
        scratch.height = h;
        const sctx = scratch.getContext('2d');
        if (!sctx) return sourceCanvas;
        try {
          sctx.drawImage(sourceCanvas, 0, 0);
          const img = origGetImageData.call(sctx, 0, 0, w, h);
          perturbPixels(img.data, w, h);
          sctx.putImageData(img, 0, 0);
          return scratch;
        } catch {
          return sourceCanvas;
        }
      }

      if (origGetImageData && ctx2dProto) {
        defineMethod(ctx2dProto, 'getImageData', function getImageData(sx, sy, sw, sh) {
          const res = origGetImageData.apply(this, arguments);
          try {
            perturbPixels(res.data, res.width, res.height);
          } catch {}
          return res;
        });
      }

      if (origToDataURL && canvasProto) {
        defineMethod(canvasProto, 'toDataURL', function toDataURL() {
          const clone = cloneWithNoise(this);
          return origToDataURL.apply(clone, arguments);
        });
      }

      if (origToBlob && canvasProto) {
        defineMethod(canvasProto, 'toBlob', function toBlob() {
          const clone = cloneWithNoise(this);
          return origToBlob.apply(clone, arguments);
        });
      }

      if (origConvertToBlob && offscreenProto) {
        defineMethod(offscreenProto, 'convertToBlob', async function convertToBlob(opts) {
          const blob = await origConvertToBlob.apply(this, arguments);
          return blob;
        });
      }
    }

    // 5. WebGL & WebGL2 metadata + readPixels noise
    const glProtos = [
      win.WebGLRenderingContext && win.WebGLRenderingContext.prototype,
      win.WebGL2RenderingContext && win.WebGL2RenderingContext.prototype,
    ].filter(Boolean);

    for (const glProto of glProtos) {
      if (fp.webgl && fp.webgl.metadataMode === 'custom') {
        const origGetParameter = glProto.getParameter;
        const origGetExtension = glProto.getExtension;
        if (origGetParameter) {
          defineMethod(glProto, 'getParameter', function getParameter(pname) {
            if (pname === 37445) return fp.webgl.unmaskedVendor;
            if (pname === 37446) return fp.webgl.unmaskedRenderer;
            if (pname === 7936) return fp.webgl.vendor;
            if (pname === 7937) return fp.webgl.renderer;
            if (pname === 3379) return fp.webgl.maxTextureSize;
            if (pname === 34024) return fp.webgl.maxRenderbufferSize;
            return origGetParameter.apply(this, arguments);
          });
        }
        if (origGetExtension) {
          defineMethod(glProto, 'getExtension', function getExtension(name) {
            const ext = origGetExtension.apply(this, arguments);
            if (name === 'WEBGL_debug_renderer_info' && !ext) {
              return { UNMASKED_VENDOR_WEBGL: 37445, UNMASKED_RENDERER_WEBGL: 37446 };
            }
            return ext;
          });
        }
      }

      if (fp.webgl && fp.webgl.imageMode === 'noise') {
        const origReadPixels = glProto.readPixels;
        const glRng = createRng(fp.seed + ':webgl');
        const glDelta = glRng() > 0.5 ? 1 : -1;
        if (origReadPixels) {
          defineMethod(glProto, 'readPixels', function readPixels(x, y, width, height, format, type, pixels) {
            origReadPixels.apply(this, arguments);
            if (pixels && pixels.length >= 4 && typeof pixels[0] === 'number') {
              pixels[0] = Math.min(255, Math.max(0, pixels[0] + glDelta));
            }
          });
        }
      }
    }

    // 6. WebGPU Adapter Spoofing
    if (fp.webgpu && fp.webgpu.mode === 'custom' && win.navigator && win.navigator.gpu) {
      const gpuProto = Object.getPrototypeOf(win.navigator.gpu);
      const origRequestAdapter = gpuProto && gpuProto.requestAdapter;
      if (origRequestAdapter) {
        defineMethod(gpuProto, 'requestAdapter', async function requestAdapter() {
          const adapter = await origRequestAdapter.apply(this, arguments);
          if (!adapter) return adapter;
          try {
            Object.defineProperty(adapter, 'info', {
              get: markNative(function () {
                return {
                  vendor: fp.webgpu.vendor,
                  architecture: fp.webgpu.architecture,
                  device: fp.webgpu.device,
                  description: fp.webgpu.description,
                };
              }, 'get info'),
              configurable: true,
            });
          } catch {}
          return adapter;
        });
      }
    }

    // 7. AudioContext / OfflineAudioContext deterministic noise
    if (fp.audio && fp.audio.mode === 'noise') {
      const audioRng = createRng(fp.seed + ':audio');
      const audioDelta = (audioRng() - 0.5) * 1e-6;
      const perturbedBuffers = new WeakSet();

      const abProto = win.AudioBuffer && win.AudioBuffer.prototype;
      if (abProto && abProto.getChannelData) {
        const origGetChannelData = abProto.getChannelData;
        defineMethod(abProto, 'getChannelData', function getChannelData() {
          const arr = origGetChannelData.apply(this, arguments);
          if (arr && !perturbedBuffers.has(arr) && arr.length > 0) {
            perturbedBuffers.add(arr);
            const step = Math.max(1, Math.floor(arr.length / 64));
            for (let i = 0; i < arr.length; i += step) {
              arr[i] = arr[i] + audioDelta;
            }
          }
          return arr;
        });
      }

      const analyserProto = win.AnalyserNode && win.AnalyserNode.prototype;
      if (analyserProto && analyserProto.getFloatFrequencyData) {
        const origGetFloat = analyserProto.getFloatFrequencyData;
        defineMethod(analyserProto, 'getFloatFrequencyData', function getFloatFrequencyData(array) {
          origGetFloat.apply(this, arguments);
          if (array && array.length > 0) {
            array[0] = array[0] + audioDelta * 100;
          }
        });
      }

      const baseAudioProto = win.BaseAudioContext && win.BaseAudioContext.prototype;
      if (baseAudioProto && fp.audio.sampleRate) {
        defineGetter(baseAudioProto, 'sampleRate', function () {
          return fp.audio.sampleRate;
        });
      }
    }

    // 8. ClientRects subtle sub-pixel deterministic offset
    if (fp.clientRects && fp.clientRects.mode === 'noise') {
      const rectRng = createRng(fp.seed + ':rects');
      const dx = (rectRng() - 0.5) * 0.0008;
      const dy = (rectRng() - 0.5) * 0.0008;

      function shiftRect(rect) {
        if (!rect) return rect;
        const DOMRectCtor = win.DOMRect || Object;
        try {
          return new DOMRectCtor(rect.x + dx, rect.y + dy, rect.width, rect.height);
        } catch {
          return rect;
        }
      }

      for (const proto of [win.Element && win.Element.prototype, win.Range && win.Range.prototype]) {
        if (!proto) continue;
        if (proto.getBoundingClientRect) {
          const origRect = proto.getBoundingClientRect;
          defineMethod(proto, 'getBoundingClientRect', function getBoundingClientRect() {
            return shiftRect(origRect.apply(this, arguments));
          });
        }
        if (proto.getClientRects) {
          const origRects = proto.getClientRects;
          defineMethod(proto, 'getClientRects', function getClientRects() {
            const list = origRects.apply(this, arguments);
            const arr = Array.from(list, shiftRect);
            return arr;
          });
        }
      }
    }

    // 9. Fonts allowlist & measureText protection
    if (fp.fonts && fp.fonts.mode === 'custom' && Array.isArray(fp.fonts.list)) {
      const allowedSet = new Set(fp.fonts.list.map((f) => f.toLowerCase()));
      const fontRng = createRng(fp.seed + ':fonts');
      const unknownBias = 0.002 + fontRng() * 0.004;

      if (win.FontFaceSet && win.FontFaceSet.prototype && win.FontFaceSet.prototype.check) {
        const origCheck = win.FontFaceSet.prototype.check;
        defineMethod(win.FontFaceSet.prototype, 'check', function check(fontSpec) {
          const match = String(fontSpec || '').match(/(?:["']([^"']+)["']|([a-zA-Z0-9 _-]+))$/);
          const fontName = (match && (match[1] || match[2]) || '').trim().toLowerCase();
          if (fontName && !allowedSet.has(fontName)) {
            return false;
          }
          return origCheck.apply(this, arguments);
        });
      }

      const ctxProto = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
      if (ctxProto && ctxProto.measureText) {
        const origMeasure = ctxProto.measureText;
        defineMethod(ctxProto, 'measureText', function measureText(text) {
          const metrics = origMeasure.apply(this, arguments);
          const curFont = String(this.font || '').toLowerCase();
          const hasAllowed = fp.fonts.list.some((f) => curFont.includes(f.toLowerCase()));
          if (!hasAllowed && metrics && typeof metrics.width === 'number') {
            try {
              const adjWidth = metrics.width * (1 + unknownBias);
              return new Proxy(metrics, {
                get(target, prop) {
                  if (prop === 'width') return adjWidth;
                  const v = Reflect.get(target, prop);
                  return typeof v === 'function' ? v.bind(target) : v;
                },
              });
            } catch {}
          }
          return metrics;
        });
      }
    }

    // 10. WebRTC Leak Protection (disabled / replace)
    if (fp.webrtc && fp.webrtc.mode !== 'real' && win.RTCPeerConnection) {
      const origRtc = win.RTCPeerConnection;
      const mode = fp.webrtc.mode;
      const publicIp = fp.webrtc.publicIp || '0.0.0.0';
      const localIp = fp.webrtc.localIp || '192.168.1.50';

      function rewriteCandidateStr(cand) {
        if (!cand || mode === 'disabled') return '';
        let out = cand;
        // Replace IPv4 addresses in host / srflx candidates
        if (out.includes('typ host')) {
          out = out.replace(/(\\d{1,3}\\.){3}\\d{1,3}/, localIp);
        } else if (out.includes('typ srflx') && publicIp !== '0.0.0.0') {
          out = out.replace(/(\\d{1,3}\\.){3}\\d{1,3}/, publicIp);
        }
        return out;
      }

      const WrappedRtc = function RTCPeerConnection(rtcConfig, mediaConstraints) {
        const cfg = rtcConfig ? { ...rtcConfig } : {};
        if (mode === 'disabled') {
          cfg.iceServers = [];
        }
        const pc = new origRtc(cfg, mediaConstraints);
        const origAddListener = pc.addEventListener.bind(pc);

        pc.addEventListener = function (type, listener, opts) {
          if (type === 'icecandidate' && typeof listener === 'function') {
            const wrappedListener = function (ev) {
              if (mode === 'disabled') {
                return listener.call(this, new win.RTCPeerConnectionIceEvent('icecandidate', { candidate: null }));
              }
              if (ev && ev.candidate && ev.candidate.candidate) {
                const cloned = new win.RTCIceCandidate({
                  candidate: rewriteCandidateStr(ev.candidate.candidate),
                  sdpMid: ev.candidate.sdpMid,
                  sdpMLineIndex: ev.candidate.sdpMLineIndex,
                });
                return listener.call(this, new win.RTCPeerConnectionIceEvent('icecandidate', { candidate: cloned }));
              }
              return listener.call(this, ev);
            };
            return origAddListener(type, wrappedListener, opts);
          }
          return origAddListener(type, listener, opts);
        };

        let userOnIce = null;
        Object.defineProperty(pc, 'onicecandidate', {
          get() { return userOnIce; },
          set(fn) {
            userOnIce = fn;
            origAddListener('icecandidate', function (ev) {
              if (typeof userOnIce !== 'function') return;
              if (mode === 'disabled') {
                userOnIce.call(pc, new win.RTCPeerConnectionIceEvent('icecandidate', { candidate: null }));
                return;
              }
              if (ev && ev.candidate && ev.candidate.candidate) {
                const cloned = new win.RTCIceCandidate({
                  candidate: rewriteCandidateStr(ev.candidate.candidate),
                  sdpMid: ev.candidate.sdpMid,
                  sdpMLineIndex: ev.candidate.sdpMLineIndex,
                });
                userOnIce.call(pc, new win.RTCPeerConnectionIceEvent('icecandidate', { candidate: cloned }));
              } else {
                userOnIce.call(pc, ev);
              }
            });
          },
          configurable: true,
        });

        const origCreateOffer = pc.createOffer.bind(pc);
        pc.createOffer = async function () {
          const offer = await origCreateOffer.apply(this, arguments);
          if (mode === 'disabled' && offer && offer.sdp) {
            offer.sdp = offer.sdp.replace(/a=candidate:.*\\r?\\n/g, '');
          }
          return offer;
        };

        return pc;
      };
      WrappedRtc.prototype = origRtc.prototype;
      markNative(WrappedRtc, 'RTCPeerConnection');
      win.RTCPeerConnection = WrappedRtc;
      if (win.webkitRTCPeerConnection) {
        win.webkitRTCPeerConnection = WrappedRtc;
      }
    }

    // 11. MediaDevices
    if (fp.mediaDevices && fp.mediaDevices.mode === 'custom' && win.navigator && win.navigator.mediaDevices) {
      const mdProto = Object.getPrototypeOf(win.navigator.mediaDevices);
      const mdRng = createRng(fp.seed + ':media');
      const hex64 = () => {
        let s = '';
        const chars = '0123456789abcdef';
        for (let i = 0; i < 64; i++) s += chars[Math.floor(mdRng() * 16) % 16];
        return s;
      };
      const fakeDevices = [];
      const groupBase = hex64();
      for (let i = 0; i < (fp.mediaDevices.audioInputs || 0); i++) {
        fakeDevices.push({ deviceId: i === 0 ? 'default' : hex64(), kind: 'audioinput', label: '', groupId: groupBase });
      }
      for (let i = 0; i < (fp.mediaDevices.audioOutputs || 0); i++) {
        fakeDevices.push({ deviceId: i === 0 ? 'default' : hex64(), kind: 'audiooutput', label: '', groupId: groupBase });
      }
      for (let i = 0; i < (fp.mediaDevices.videoInputs || 0); i++) {
        fakeDevices.push({ deviceId: hex64(), kind: 'videoinput', label: '', groupId: hex64() });
      }

      defineMethod(mdProto, 'enumerateDevices', async function enumerateDevices() {
        return fakeDevices.map((d) => ({
          ...d,
          toJSON: () => ({ ...d }),
        }));
      });
    }

    // 12. SpeechSynthesis voices
    if (fp.speechVoices && fp.speechVoices.mode === 'custom' && win.speechSynthesis) {
      const ssProto = Object.getPrototypeOf(win.speechSynthesis);
      const primaryLang = (fp.languages && fp.languages.list && fp.languages.list[0]) || 'en-US';
      const osVoices =
        fp.os === 'macos'
          ? [
              { name: 'Samantha', lang: 'en-US', localService: true, default: primaryLang.startsWith('en'), voiceURI: 'Samantha' },
              { name: 'Kyoko', lang: 'ja-JP', localService: true, default: primaryLang === 'ja-JP', voiceURI: 'Kyoko' },
              { name: 'Tingting', lang: 'zh-CN', localService: true, default: primaryLang === 'zh-CN', voiceURI: 'Tingting' },
            ]
          : [
              { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, default: primaryLang.startsWith('en'), voiceURI: 'Microsoft David' },
              { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, default: false, voiceURI: 'Microsoft Zira' },
              { name: 'Microsoft Haruka - Japanese (Japan)', lang: 'ja-JP', localService: true, default: primaryLang === 'ja-JP', voiceURI: 'Microsoft Haruka' },
              { name: 'Microsoft Huihui - Chinese (Simplified, PRC)', lang: 'zh-CN', localService: true, default: primaryLang === 'zh-CN', voiceURI: 'Microsoft Huihui' },
            ];
      if (ssProto) {
        defineMethod(ssProto, 'getVoices', function getVoices() {
          return osVoices;
        });
      }
    }

    // 13. Battery & NetworkInformation
    if (fp.battery && fp.battery.mode === 'custom' && navProto && navProto.getBattery) {
      const bat = {
        charging: fp.battery.charging,
        chargingTime: fp.battery.charging ? 0 : Infinity,
        dischargingTime: fp.battery.charging ? Infinity : fp.battery.dischargingTime,
        level: fp.battery.level,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      defineMethod(navProto, 'getBattery', async function getBattery() {
        return bat;
      });
    }

    if (fp.networkInfo && navProto) {
      const conn = {
        effectiveType: fp.networkInfo.effectiveType,
        downlink: fp.networkInfo.downlink,
        rtt: fp.networkInfo.rtt,
        saveData: fp.networkInfo.saveData,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      defineGetter(navProto, 'connection', function () {
        return conn;
      });
    }

    // 14. Port Scan Protection
    if (fp.portScanProtection && fp.portScanProtection.enabled) {
      const allowedPorts = new Set(CONFIG.allowedLocalPorts || []);
      for (const p of fp.portScanProtection.allowedPorts || []) allowedPorts.add(p);

      function isBlockedLocalTarget(rawUrl) {
        try {
          const u = new win.URL(String(rawUrl), win.location.href);
          if (u.host === win.location.host) return false;
          const host = u.hostname.toLowerCase();
          const port = Number(u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? 443 : 80));
          const isLocalHost =
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host === '::1' ||
            host === '0.0.0.0' ||
            host.startsWith('192.168.') ||
            host.startsWith('10.');
          if (isLocalHost && !allowedPorts.has(port)) {
            return true;
          }
          return false;
        } catch {
          return false;
        }
      }

      if (win.fetch) {
        const origFetch = win.fetch;
        defineMethod(win, 'fetch', function fetch(input) {
          const url = typeof input === 'string' ? input : input && input.url;
          if (url && isBlockedLocalTarget(url)) {
            return Promise.reject(new TypeError('Blocked by AegisBrowser Port Scan Protection'));
          }
          return origFetch.apply(this, arguments);
        });
      }

      if (win.XMLHttpRequest && win.XMLHttpRequest.prototype) {
        const origOpen = win.XMLHttpRequest.prototype.open;
        defineMethod(win.XMLHttpRequest.prototype, 'open', function open(method, url) {
          if (url && isBlockedLocalTarget(url)) {
            throw new DOMException('Blocked by AegisBrowser Port Scan Protection', 'SecurityError');
          }
          return origOpen.apply(this, arguments);
        });
      }

      if (win.WebSocket) {
        const OrigWs = win.WebSocket;
        const WrappedWs = function WebSocket(url, protocols) {
          if (url && isBlockedLocalTarget(url)) {
            throw new DOMException('Blocked by AegisBrowser Port Scan Protection', 'SecurityError');
          }
          return protocols ? new OrigWs(url, protocols) : new OrigWs(url);
        };
        WrappedWs.prototype = OrigWs.prototype;
        markNative(WrappedWs, 'WebSocket');
        win.WebSocket = WrappedWs;
      }
    }

    // 15. Iframe Propagation Protection
    if (fp.stealth && fp.stealth.protectIframes && win.HTMLIFrameElement) {
      const iframeProto = win.HTMLIFrameElement.prototype;
      const origCwDesc = Object.getOwnPropertyDescriptor(iframeProto, 'contentWindow');
      const origCdDesc = Object.getOwnPropertyDescriptor(iframeProto, 'contentDocument');

      if (origCwDesc && origCwDesc.get) {
        defineGetter(iframeProto, 'contentWindow', function () {
          const child = origCwDesc.get.call(this);
          if (child) applyToWindow(child);
          return child;
        });
      }
      if (origCdDesc && origCdDesc.get) {
        defineGetter(iframeProto, 'contentDocument', function () {
          const doc = origCdDesc.get.call(this);
          if (doc && doc.defaultView) applyToWindow(doc.defaultView);
          return doc;
        });
      }
    }
  }

  applyToWindow(window);
})();`;
}
