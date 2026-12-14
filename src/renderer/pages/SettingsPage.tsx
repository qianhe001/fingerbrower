import React, { useEffect, useState } from 'react';
import { Database, Lock, Save } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { AppSettings, TeamUser } from '@shared/types';

export const SettingsPage: React.FC<{
  currentUser: TeamUser;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, onNotify }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const canManage = hasPermission(currentUser.role, 'settings:manage');

  useEffect(() => {
    window.aegis.settings.get().then(setSettings).catch((e) => onNotify(e.message, 'error'));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      const updated = await window.aegis.settings.update({
        localApiEnabled: settings.localApiEnabled,
        localApiPort: settings.localApiPort,
        requireApiKey: settings.requireApiKey,
        defaultPortScanProtection: settings.defaultPortScanProtection,
        defaultLaunchHeadless: settings.defaultLaunchHeadless,
        autoSyncGeoIpOnLaunch: settings.autoSyncGeoIpOnLaunch,
      });
      setSettings(updated);
      onNotify('企业系统配置已保存并生效');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  if (!settings) return null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Database className="h-4 w-4 text-indigo-600" /> 企业存储与数据库引擎
          </div>
          <div className="mt-3 space-y-2 text-xs text-slate-600">
            <div>
              当前驱动：<span className="tabular-mono font-semibold text-emerald-700">{settings.dbDriver || 'sqlite-wasm'}</span>
            </div>
            <div>
              数据目录：<span className="tabular-mono break-all text-slate-800">{settings.dataDir}</span>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-500">
              如需切换为企业集中式 PostgreSQL，可配置环境变量 <code className="text-slate-700">DB_DRIVER=postgres</code> 与{' '}
              <code className="text-slate-700">DATABASE_URL=postgres://...</code>。
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Lock className="h-4 w-4 text-emerald-600" /> 静态加密保险库 (AES-256-GCM)
          </div>
          <div className="mt-3 space-y-2 text-xs text-slate-600">
            <div>代理密码、Inline 代理凭据与 Cookie Vault 全部在主进程使用 AES-256-GCM + 独立主密钥加密落盘。</div>
            <div>
              内置指纹自检地址：<span className="tabular-mono text-indigo-700">{settings.diagnosticUrl}</span>
            </div>
          </div>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900">全局启动与 API 服务设置</h3>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Local API 监听端口</label>
            <input
              type="number"
              disabled={!canManage}
              value={settings.localApiPort}
              onChange={(e) => setSettings({ ...settings, localApiPort: Number(e.target.value) })}
              className="tabular-mono w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-col justify-end gap-2 text-xs text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={settings.localApiEnabled}
                onChange={(e) => setSettings({ ...settings, localApiEnabled: e.target.checked })}
              />
              <span>启用 Local REST API 服务</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={settings.requireApiKey}
                onChange={(e) => setSettings({ ...settings, requireApiKey: e.target.checked })}
              />
              <span>强制要求 Local API 携带 Bearer / X-API-Key 鉴权</span>
            </label>
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-700">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={settings.autoSyncGeoIpOnLaunch}
              onChange={(e) => setSettings({ ...settings, autoSyncGeoIpOnLaunch: e.target.checked })}
            />
            <span>启动环境时自动探测代理出口 GeoIP 并对齐时区/语言/坐标（会略微增加启动耗时）</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={settings.defaultLaunchHeadless}
              onChange={(e) => setSettings({ ...settings, defaultLaunchHeadless: e.target.checked })}
            />
            <span>默认以无头模式 (Headless) 启动环境</span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!canManage}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <Save className="h-4 w-4" /> 保存系统设置
          </button>
        </div>
      </form>
    </div>
  );
};
