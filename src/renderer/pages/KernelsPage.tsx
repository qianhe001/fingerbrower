import React, { useState } from 'react';
import { CheckCircle2, Cpu, FolderSearch, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { KernelRecord, TeamUser } from '@shared/types';

export const KernelsPage: React.FC<{
  currentUser: TeamUser;
  kernels: KernelRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, kernels, onRefresh, onNotify }) => {
  const [name, setName] = useState('');
  const [version, setVersion] = useState('136.0.7103.93');
  const [executablePath, setExecutablePath] = useState('');
  const [customFlags, setCustomFlags] = useState('');
  const canManage = hasPermission(currentUser.role, 'kernel:manage');

  const handleRescan = async () => {
    try {
      await window.aegis.kernels.rescan();
      onNotify('已完成本地浏览器内核自动扫描');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleBrowseExe = async () => {
    const file = await window.aegis.system.selectFile('选择自定义 Chromium / Chrome 内核可执行文件');
    if (file) setExecutablePath(file);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await window.aegis.kernels.registerCustom({
        name: name.trim(),
        type: 'custom-chromium',
        version: version.trim(),
        executablePath: executablePath.trim(),
        customFlagsTemplate: customFlags.trim(),
      });
      setName('');
      setExecutablePath('');
      setCustomFlags('');
      onNotify('自定义补丁内核注册成功');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">多浏览器内核管理 (Kernel Engine)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            自动识别本机 Chrome / Edge / Chromium，支持挂载自行编译的 C++ 补丁内核（如 TLS JA3/JA4、HTTP/2、Skia 底层修改版）。
          </p>
        </div>
        <button
          onClick={handleRescan}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> 重新扫描系统内核
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {kernels.map((k) => (
          <div key={k.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-start justify-between">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-slate-900 p-2.5 text-white">
                  <Cpu className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{k.name}</span>
                    {k.isDefault && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" /> 默认
                      </span>
                    )}
                  </div>
                  <div className="tabular-mono mt-1 text-xs text-slate-600">
                    版本 v{k.version} · 类型 <span className="uppercase">{k.type}</span>
                  </div>
                  <div className="tabular-mono mt-1 break-all text-[11px] text-slate-400">{k.executablePath}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {!k.isDefault && (
                  <button
                    disabled={!canManage}
                    onClick={() => window.aegis.kernels.setDefault(k.id).then(onRefresh).catch((e) => onNotify(e.message, 'error'))}
                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
                  >
                    设为默认
                  </button>
                )}
                {k.type === 'custom-chromium' && (
                  <button
                    disabled={!canManage}
                    onClick={() => window.aegis.kernels.delete(k.id).then(onRefresh).catch((e) => onNotify(e.message, 'error'))}
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Register Custom Patched Kernel */}
      <form onSubmit={handleRegister} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">挂载自定义 C++ 指纹内核 (Custom Patched Chromium)</h3>
            <p className="text-xs text-slate-500">
              例如 Fingerprint-Chromium 或自编译 Chromium 内核，可在下方配置自定义 CLI 启动参数模板（详见 docs/CUSTOM_KERNEL_GUIDE.md）。
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">内核显示名称 *</label>
            <input
              required
              disabled={!canManage}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Aegis-Chromium-136-Patched"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">版本号</label>
            <input
              required
              disabled={!canManage}
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="tabular-mono w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">附加 CLI 启动参数模板</label>
            <input
              disabled={!canManage}
              value={customFlags}
              onChange={(e) => setCustomFlags(e.target.value)}
              placeholder="--fingerprint-brand=Chrome"
              className="tabular-mono w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="flex gap-2">
          <input
            required
            disabled={!canManage}
            value={executablePath}
            onChange={(e) => setExecutablePath(e.target.value)}
            placeholder="C:\kernels\chromium-136\chrome.exe"
            className="tabular-mono flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={!canManage}
            onClick={handleBrowseExe}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <FolderSearch className="h-4 w-4" /> 浏览文件
          </button>
          <button
            type="submit"
            disabled={!canManage}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" /> 注册内核
          </button>
        </div>
      </form>
    </div>
  );
};
