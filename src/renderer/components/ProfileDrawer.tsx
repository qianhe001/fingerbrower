import React, { useMemo, useState } from 'react';
import { RefreshCw, ShieldCheck, Wifi, X } from 'lucide-react';
import {
  buildClientHints,
  buildUserAgent,
  formatAcceptLanguage,
  generateFingerprint,
} from '@shared/fingerprint-generator';
import { CHROMIUM_VERSIONS, COUNTRY_GEO_PRESETS, OS_PRESETS } from '@shared/fingerprint-presets';
import type {
  BrowserProfile,
  CookieItem,
  ExtensionRecord,
  FingerprintConfig,
  FingerprintOS,
  KernelRecord,
  ProfileGroup,
  ProxyCheckResult,
  ProxyConfig,
} from '@shared/types';
import { FingerprintScoreCard } from './FingerprintInspector';

interface ProfileDrawerProps {
  initialProfile: BrowserProfile | null;
  groups: ProfileGroup[];
  proxies: (ProxyConfig & { profileCount: number })[];
  kernels: KernelRecord[];
  extensions: ExtensionRecord[];
  onClose: () => void;
  onSave: (payload: Partial<BrowserProfile> & { name: string }, existingId?: string) => Promise<void>;
}

export const ProfileDrawer: React.FC<ProfileDrawerProps> = ({
  initialProfile,
  groups,
  proxies,
  kernels,
  extensions,
  onClose,
  onSave,
}) => {
  const [activeTab, setActiveTab] = useState<'basic' | 'proxy' | 'fingerprint'>('basic');
  const [name, setName] = useState(initialProfile?.name || `跨境店铺-${Math.floor(100 + Math.random() * 900)}`);
  const [groupId, setGroupId] = useState(initialProfile?.groupId || groups[0]?.id || 'grp-default');
  const [platform, setPlatform] = useState(initialProfile?.platform || 'Amazon');
  const [usernameAccount, setUsernameAccount] = useState(initialProfile?.usernameAccount || '');
  const [notes, setNotes] = useState(initialProfile?.notes || '');
  const [startupUrlsText, setStartupUrlsText] = useState((initialProfile?.startupUrls || []).join('\n'));
  const [kernelId, setKernelId] = useState(initialProfile?.kernelId || '');
  const [extensionIds, setExtensionIds] = useState<string[]>(initialProfile?.extensionIds || []);
  const [cookiesText, setCookiesText] = useState(
    initialProfile?.cookies?.length ? JSON.stringify(initialProfile.cookies, null, 2) : ''
  );

  // Proxy state
  const [proxyMode, setProxyMode] = useState<'direct' | 'pool' | 'inline'>(
    initialProfile?.proxyId
      ? 'pool'
      : initialProfile?.inlineProxy && initialProfile.inlineProxy.protocol !== 'direct'
        ? 'inline'
        : 'direct'
  );
  const [proxyId, setProxyId] = useState(initialProfile?.proxyId || proxies[0]?.id || '');
  const [inlineProxy, setInlineProxy] = useState<ProxyConfig>(
    initialProfile?.inlineProxy || {
      protocol: 'socks5',
      host: '',
      port: 1080,
      username: '',
      password: '',
    }
  );
  const [proxyCheckResult, setProxyCheckResult] = useState<ProxyCheckResult | null>(null);
  const [checkingProxy, setCheckingProxy] = useState(false);

  // Fingerprint state
  const [fp, setFp] = useState<FingerprintConfig>(
    initialProfile?.fingerprint || generateFingerprint({ os: 'windows' })
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const resolvedProxyForAudit = useMemo<ProxyConfig | null>(() => {
    if (proxyMode === 'pool') return proxies.find((p) => p.id === proxyId) || null;
    if (proxyMode === 'inline' && inlineProxy.host) return inlineProxy;
    return null;
  }, [proxyMode, proxyId, proxies, inlineProxy]);

  const handleRandomizeAll = (osOverride?: FingerprintOS) => {
    const next = generateFingerprint({
      os: osOverride || fp.os,
      countryCode: 'US',
      proxyIp: proxyCheckResult?.ip || resolvedProxyForAudit?.lastCheckIp,
    });
    setFp(next);
  };

  const handleOsChange = (nextOs: FingerprintOS) => {
    const regenerated = generateFingerprint({
      os: nextOs,
      seed: fp.seed,
      browserVersion: fp.browserVersion,
      timezone: fp.timezone.value,
      languages: fp.languages.list,
      proxyIp: fp.webrtc.publicIp,
    });
    setFp(regenerated);
  };

  const handleBrowserVersionChange = (ver: string) => {
    const preset = OS_PRESETS[fp.os];
    const osVer = preset.osVersions.find((v) => v.label === fp.osVersion) || preset.osVersions[0];
    setFp({
      ...fp,
      browserVersion: ver,
      userAgent: buildUserAgent(fp.os, osVer.uaToken, ver),
      clientHints: buildClientHints(
        fp.os,
        osVer.platformVersion,
        fp.clientHints.architecture,
        fp.clientHints.bitness,
        fp.clientHints.mobile,
        ver,
        osVer.uaToken
      ),
    });
  };

  const handleCheckProxy = async () => {
    setCheckingProxy(true);
    setProxyCheckResult(null);
    try {
      const target = proxyMode === 'pool' ? proxyId : inlineProxy;
      const res = await window.aegis.proxies.check(target);
      setProxyCheckResult(res);
    } catch (err) {
      setProxyCheckResult({ ok: false, error: (err as Error).message });
    } finally {
      setCheckingProxy(false);
    }
  };

  const applyGeoIpToFingerprint = () => {
    if (!proxyCheckResult?.ok) return;
    const langs = proxyCheckResult.suggestedLanguages || fp.languages.list;
    setFp({
      ...fp,
      timezone: {
        mode: 'custom',
        value: proxyCheckResult.timezone || fp.timezone.value,
      },
      languages: {
        mode: 'custom',
        list: langs,
        acceptLanguage: formatAcceptLanguage(langs),
      },
      geolocation: {
        ...fp.geolocation,
        latitude: proxyCheckResult.latitude ?? fp.geolocation.latitude,
        longitude: proxyCheckResult.longitude ?? fp.geolocation.longitude,
      },
      webrtc: {
        ...fp.webrtc,
        mode: fp.webrtc.mode === 'real' ? 'replace' : fp.webrtc.mode,
        publicIp: proxyCheckResult.ip || fp.webrtc.publicIp,
      },
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      let parsedCookies: CookieItem[] | undefined = undefined;
      if (cookiesText.trim()) {
        const arr = JSON.parse(cookiesText);
        if (!Array.isArray(arr)) throw new Error('Cookie 必须为 JSON 数组');
        parsedCookies = arr as CookieItem[];
      } else if (initialProfile) {
        parsedCookies = [];
      }

      const startupUrls = startupUrlsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      await onSave(
        {
          name: name.trim(),
          groupId,
          platform: platform.trim() || 'General',
          usernameAccount: usernameAccount.trim(),
          notes: notes.trim(),
          startupUrls,
          kernelId: kernelId || null,
          extensionIds,
          proxyId: proxyMode === 'pool' && proxyId ? proxyId : null,
          inlineProxy: proxyMode === 'inline' && inlineProxy.host ? inlineProxy : null,
          fingerprint: fp,
          ...(parsedCookies !== undefined ? { cookies: parsedCookies } : {}),
        },
        initialProfile?.id
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {initialProfile ? `编辑环境 #${initialProfile.serialNumber} ${initialProfile.name}` : '新建隔离浏览器环境'}
            </h2>
            <p className="text-xs text-slate-500">支持全维度硬件/软件指纹隔离、代理桥接与加密 Cookie Vault</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-6">
          {[
            { id: 'basic', label: '1. 基础与 Cookie' },
            { id: 'proxy', label: '2. 代理与网络' },
            { id: 'fingerprint', label: '3. 全维度指纹 (22+ 项)' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`border-b-2 px-4 py-3 text-sm font-medium transition ${
                activeTab === tab.id
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-5 overflow-y-auto p-6">
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                {error}
              </div>
            )}

            {activeTab === 'basic' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">环境名称 *</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">所属分组</label>
                    <select
                      value={groupId}
                      onChange={(e) => setGroupId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">业务平台</label>
                    <input
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value)}
                      placeholder="Amazon / TikTok / Meta / PayPal..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">关联账号标识</label>
                    <input
                      value={usernameAccount}
                      onChange={(e) => setUsernameAccount(e.target.value)}
                      placeholder="选填：店铺邮箱或账号备注"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">浏览器内核</label>
                  <select
                    value={kernelId}
                    onChange={(e) => setKernelId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">自动选择系统默认内核</option>
                    {kernels.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name} (v{k.version}) {k.isDefault ? '[默认]' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">启动打开 URL（每行一个，留空则打开内置指纹自检台）</label>
                  <textarea
                    rows={2}
                    value={startupUrlsText}
                    onChange={(e) => setStartupUrlsText(e.target.value)}
                    placeholder="https://example.com"
                    className="tabular-mono w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                {extensions.length > 0 && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">绑定扩展插件</label>
                    <div className="flex flex-wrap gap-2">
                      {extensions.map((ext) => {
                        const checked = ext.enabledForAll || extensionIds.includes(ext.id);
                        return (
                          <label
                            key={ext.id}
                            className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                          >
                            <input
                              type="checkbox"
                              disabled={ext.enabledForAll}
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) setExtensionIds([...extensionIds, ext.id]);
                                else setExtensionIds(extensionIds.filter((id) => id !== ext.id));
                              }}
                            />
                            <span>{ext.name}</span>
                            {ext.enabledForAll && <span className="text-[10px] text-indigo-600">(全局)</span>}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Cookie JSON 导入 / 加密 Vault 编辑</label>
                  <textarea
                    rows={4}
                    value={cookiesText}
                    onChange={(e) => setCookiesText(e.target.value)}
                    placeholder='[{"name":"session","value":"...","domain":".example.com","path":"/"}]'
                    className="tabular-mono w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">备注说明</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {activeTab === 'proxy' && (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { id: 'direct', title: '直连 (Direct)', desc: '不使用代理，直接访问网络' },
                    { id: 'pool', title: '从代理池选择', desc: '复用团队共享代理资源' },
                    { id: 'inline', title: '环境独立代理', desc: '为此环境配置专属代理' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setProxyMode(opt.id as typeof proxyMode)}
                      className={`rounded-xl border p-3 text-left transition ${
                        proxyMode === opt.id
                          ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-sm font-semibold text-slate-900">{opt.title}</div>
                      <div className="mt-0.5 text-xs text-slate-500">{opt.desc}</div>
                    </button>
                  ))}
                </div>

                {proxyMode === 'pool' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">选择代理节点</label>
                    <select
                      value={proxyId}
                      onChange={(e) => setProxyId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="">-- 请选择代理 --</option>
                      {proxies.map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.protocol.toUpperCase()}] {p.host}:{p.port} {p.lastCheckCountry ? `(${p.lastCheckCountry})` : ''} — 绑定 {p.profileCount} 个环境
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {proxyMode === 'inline' && (
                  <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">代理协议</label>
                      <select
                        value={inlineProxy.protocol}
                        onChange={(e) =>
                          setInlineProxy({ ...inlineProxy, protocol: e.target.value as ProxyConfig['protocol'] })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="socks5">SOCKS5 (支持远端 DNS 解析)</option>
                        <option value="http">HTTP</option>
                        <option value="https">HTTPS</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2">
                        <label className="mb-1 block text-xs font-medium text-slate-700">主机 Host</label>
                        <input
                          value={inlineProxy.host}
                          onChange={(e) => setInlineProxy({ ...inlineProxy, host: e.target.value })}
                          placeholder="1.2.3.4"
                          className="tabular-mono w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">端口</label>
                        <input
                          type="number"
                          value={inlineProxy.port}
                          onChange={(e) => setInlineProxy({ ...inlineProxy, port: Number(e.target.value) })}
                          className="tabular-mono w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">代理用户名</label>
                      <input
                        value={inlineProxy.username || ''}
                        onChange={(e) => setInlineProxy({ ...inlineProxy, username: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">代理密码 (AES-256 加密存储)</label>
                      <input
                        type="password"
                        value={inlineProxy.password || ''}
                        onChange={(e) => setInlineProxy({ ...inlineProxy, password: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}

                {proxyMode !== 'direct' && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={checkingProxy}
                      onClick={handleCheckProxy}
                      className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                    >
                      <Wifi className="h-4 w-4" />
                      {checkingProxy ? '正在通过本地桥接检测代理...' : '检测代理连通性与 GeoIP'}
                    </button>

                    {proxyCheckResult?.ok && (
                      <button
                        type="button"
                        onClick={applyGeoIpToFingerprint}
                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        一键将出口 GeoIP 同步到时区/语言/坐标/WebRTC
                      </button>
                    )}
                  </div>
                )}

                {proxyCheckResult && (
                  <div
                    className={`rounded-xl border p-4 text-xs ${
                      proxyCheckResult.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {proxyCheckResult.ok ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div>出口 IP：<span className="tabular-mono font-semibold">{proxyCheckResult.ip}</span></div>
                        <div>延迟：<span className="tabular-mono font-semibold">{proxyCheckResult.latencyMs} ms</span></div>
                        <div>地区：{proxyCheckResult.country} {proxyCheckResult.region} {proxyCheckResult.city}</div>
                        <div>时区：<span className="tabular-mono">{proxyCheckResult.timezone}</span></div>
                        <div>运营商：{proxyCheckResult.isp}</div>
                        <div>推荐语言：{(proxyCheckResult.suggestedLanguages || []).join(', ')}</div>
                      </div>
                    ) : (
                      <div>代理检测失败：{proxyCheckResult.error}</div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'fingerprint' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-500">
                    Seed: <span className="tabular-mono font-semibold text-slate-800">{fp.seed}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRandomizeAll()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    一键随机生成完整自洽指纹
                  </button>
                </div>

                <FingerprintScoreCard fingerprint={fp} proxy={resolvedProxyForAudit} />

                {/* OS / Browser / UA */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">系统与浏览器内核标识</div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">操作系统 OS</label>
                      <select
                        value={fp.os}
                        onChange={(e) => handleOsChange(e.target.value as FingerprintOS)}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="windows">Windows</option>
                        <option value="macos">macOS</option>
                        <option value="linux">Linux</option>
                        <option value="android">Android</option>
                        <option value="ios">iOS</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Chromium 版本</label>
                      <select
                        value={fp.browserVersion}
                        onChange={(e) => handleBrowserVersionChange(e.target.value)}
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        {CHROMIUM_VERSIONS.map((v) => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">国家地理预设</label>
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const p = COUNTRY_GEO_PRESETS[e.target.value];
                          if (!p) return;
                          setFp({
                            ...fp,
                            timezone: { mode: 'custom', value: p.timezone },
                            languages: {
                              mode: 'custom',
                              list: p.languages,
                              acceptLanguage: formatAcceptLanguage(p.languages),
                            },
                            geolocation: { ...fp.geolocation, latitude: p.latitude, longitude: p.longitude },
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="">快速套用国家时区语言...</option>
                        {Object.values(COUNTRY_GEO_PRESETS).map((c) => (
                          <option key={c.countryCode} value={c.countryCode}>
                            {c.countryName} ({c.timezone})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">User-Agent</label>
                    <input
                      value={fp.userAgent}
                      onChange={(e) => setFp({ ...fp, userAgent: e.target.value })}
                      className="tabular-mono w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {/* Screen / Timezone / Language / Geolocation */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">屏幕、时区、语言与定位</div>
                  <div className="grid grid-cols-4 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">屏幕宽</label>
                      <input
                        type="number"
                        value={fp.screen.width}
                        onChange={(e) =>
                          setFp({
                            ...fp,
                            screen: { ...fp.screen, width: Number(e.target.value), availWidth: Number(e.target.value) },
                          })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">屏幕高</label>
                      <input
                        type="number"
                        value={fp.screen.height}
                        onChange={(e) =>
                          setFp({
                            ...fp,
                            screen: {
                              ...fp.screen,
                              height: Number(e.target.value),
                              availHeight: Math.max(480, Number(e.target.value) - 40),
                            },
                          })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">DPR 缩放</label>
                      <input
                        type="number"
                        step="0.25"
                        value={fp.screen.devicePixelRatio}
                        onChange={(e) =>
                          setFp({ ...fp, screen: { ...fp.screen, devicePixelRatio: Number(e.target.value) } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">时区模式</label>
                      <select
                        value={fp.timezone.mode}
                        onChange={(e) =>
                          setFp({
                            ...fp,
                            timezone: { ...fp.timezone, mode: e.target.value as FingerprintConfig['timezone']['mode'] },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                      >
                        <option value="custom">指定时区</option>
                        <option value="based_on_ip">基于代理 IP</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">IANA 时区</label>
                      <input
                        value={fp.timezone.value}
                        onChange={(e) => setFp({ ...fp, timezone: { ...fp.timezone, value: e.target.value } })}
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">语言列表 (逗号分隔)</label>
                      <input
                        value={fp.languages.list.join(',')}
                        onChange={(e) => {
                          const list = e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean);
                          setFp({
                            ...fp,
                            languages: { ...fp.languages, list, acceptLanguage: formatAcceptLanguage(list) },
                          });
                        }}
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Geolocation 权限</label>
                      <select
                        value={fp.geolocation.mode}
                        onChange={(e) =>
                          setFp({
                            ...fp,
                            geolocation: { ...fp.geolocation, mode: e.target.value as 'allow' | 'block' | 'prompt' },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="allow">允许 (自定义经纬度)</option>
                        <option value="prompt">询问</option>
                        <option value="block">禁止</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">纬度 Latitude</label>
                      <input
                        type="number"
                        step="0.0001"
                        value={fp.geolocation.latitude}
                        onChange={(e) =>
                          setFp({ ...fp, geolocation: { ...fp.geolocation, latitude: Number(e.target.value) } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">经度 Longitude</label>
                      <input
                        type="number"
                        step="0.0001"
                        value={fp.geolocation.longitude}
                        onChange={(e) =>
                          setFp({ ...fp, geolocation: { ...fp.geolocation, longitude: Number(e.target.value) } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* WebRTC / Canvas / WebGL / Audio / ClientRects */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">图形、音频与 WebRTC 防泄漏</div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">WebRTC</label>
                      <select
                        value={fp.webrtc.mode}
                        onChange={(e) =>
                          setFp({ ...fp, webrtc: { ...fp.webrtc, mode: e.target.value as 'disabled' | 'replace' | 'real' } })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="disabled">禁用 (最强防泄漏)</option>
                        <option value="replace">替换 (伪装代理 IP)</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Canvas 2D</label>
                      <select
                        value={fp.canvas.mode}
                        onChange={(e) =>
                          setFp({ ...fp, canvas: { mode: e.target.value as 'noise' | 'block' | 'real' } })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="noise">噪音 (确定性微扰)</option>
                        <option value="block">阻断 (空白)</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">WebGL 图像</label>
                      <select
                        value={fp.webgl.imageMode}
                        onChange={(e) =>
                          setFp({ ...fp, webgl: { ...fp.webgl, imageMode: e.target.value as 'noise' | 'real' } })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="noise">噪音</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">AudioContext</label>
                      <select
                        value={fp.audio.mode}
                        onChange={(e) =>
                          setFp({ ...fp, audio: { ...fp.audio, mode: e.target.value as 'noise' | 'real' } })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="noise">噪音</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">ClientRects</label>
                      <select
                        value={fp.clientRects.mode}
                        onChange={(e) =>
                          setFp({ ...fp, clientRects: { mode: e.target.value as 'noise' | 'real' } })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="noise">噪音</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Fonts 字体</label>
                      <select
                        value={fp.fonts.mode}
                        onChange={(e) =>
                          setFp({ ...fp, fonts: { ...fp.fonts, mode: e.target.value as 'custom' | 'real' } })
                        }
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="custom">自定义白名单 ({fp.fonts.list.length})</option>
                        <option value="real">真实</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">WebGL Unmasked Vendor</label>
                      <input
                        value={fp.webgl.unmaskedVendor}
                        onChange={(e) =>
                          setFp({ ...fp, webgl: { ...fp.webgl, unmaskedVendor: e.target.value, vendor: e.target.value } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">WebGL Unmasked Renderer</label>
                      <input
                        value={fp.webgl.unmaskedRenderer}
                        onChange={(e) =>
                          setFp({ ...fp, webgl: { ...fp.webgl, unmaskedRenderer: e.target.value, renderer: e.target.value } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Hardware, MediaDevices, Stealth, PortScan */}
                <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">硬件、设备信息与安全隐身</div>
                  <div className="grid grid-cols-4 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">CPU 核心数</label>
                      <select
                        value={fp.hardware.hardwareConcurrency}
                        onChange={(e) =>
                          setFp({ ...fp, hardware: { ...fp.hardware, hardwareConcurrency: Number(e.target.value) } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        {[2, 4, 6, 8, 10, 12, 16, 20, 24, 32].map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">内存 (GB)</label>
                      <select
                        value={fp.hardware.deviceMemory}
                        onChange={(e) =>
                          setFp({ ...fp, hardware: { ...fp.hardware, deviceMemory: Number(e.target.value) } })
                        }
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        {[2, 4, 8, 16, 32].map((n) => (
                          <option key={n} value={n}>{n} GB</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Do Not Track</label>
                      <select
                        value={fp.doNotTrack}
                        onChange={(e) => setFp({ ...fp, doNotTrack: e.target.value as '1' | '0' | 'unspecified' })}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                      >
                        <option value="unspecified">默认 (未指定)</option>
                        <option value="1">开启 (1)</option>
                        <option value="0">关闭 (0)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">MAC 地址</label>
                      <input
                        value={fp.macAddress}
                        onChange={(e) => setFp({ ...fp, macAddress: e.target.value })}
                        className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={fp.portScanProtection.enabled}
                        onChange={(e) =>
                          setFp({
                            ...fp,
                            portScanProtection: { ...fp.portScanProtection, enabled: e.target.checked },
                          })
                        }
                      />
                      <span>本地端口扫描防护</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={fp.stealth.hideWebdriver}
                        onChange={(e) => setFp({ ...fp, stealth: { ...fp.stealth, hideWebdriver: e.target.checked } })}
                      />
                      <span>隐藏 navigator.webdriver</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={fp.stealth.maskNativeFunctions}
                        onChange={(e) =>
                          setFp({ ...fp, stealth: { ...fp.stealth, maskNativeFunctions: e.target.checked } })
                        }
                      />
                      <span>Native Function toString 伪装</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={fp.stealth.protectIframes}
                        onChange={(e) => setFp({ ...fp, stealth: { ...fp.stealth, protectIframes: e.target.checked } })}
                      />
                      <span>Iframe 穿透保护</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? '保存中...' : initialProfile ? '保存修改' : '创建环境'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
