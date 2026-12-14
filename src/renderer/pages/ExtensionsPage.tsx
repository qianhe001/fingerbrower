import React from 'react';
import { FolderOpen, Puzzle, Trash2 } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { ExtensionRecord, TeamUser } from '@shared/types';

export const ExtensionsPage: React.FC<{
  currentUser: TeamUser;
  extensions: ExtensionRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, extensions, onRefresh, onNotify }) => {
  const canManage = hasPermission(currentUser.role, 'extension:manage');

  const handlePickAndAdd = async () => {
    try {
      const dir = await window.aegis.system.selectDirectory('选择已解压的 Chrome 扩展目录 (包含 manifest.json)');
      if (!dir) return;
      await window.aegis.extensions.addFromDirectory(dir);
      onNotify('扩展插件已注册到企业扩展中心');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">企业扩展中心 (Extensions)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            集中管理已解压的浏览器扩展（如插件钱包、ERP 助手、Cookie 工具），支持全局启用或按环境独立绑定（需 Chromium/Custom/Edge 内核）。
          </p>
        </div>
        <button
          disabled={!canManage}
          onClick={handlePickAndAdd}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
        >
          <FolderOpen className="h-4 w-4" /> 选择本地扩展目录
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {extensions.length === 0 ? (
          <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white py-14 text-center text-sm text-slate-400">
            暂未添加扩展插件，点击右上角「选择本地扩展目录」导入包含 manifest.json 的目录。
          </div>
        ) : (
          extensions.map((ext) => (
            <div key={ext.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
                    <Puzzle className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-bold text-slate-900">
                      {ext.name} <span className="tabular-mono text-xs font-normal text-slate-500">v{ext.version}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{ext.description || '无描述'}</div>
                    <div className="tabular-mono mt-1.5 text-[11px] text-slate-400 break-all">{ext.path}</div>
                  </div>
                </div>
                <button
                  disabled={!canManage}
                  onClick={() => window.aegis.extensions.delete(ext.id).then(onRefresh).catch((e) => onNotify(e.message, 'error'))}
                  className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
                <label className="flex items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={ext.enabledForAll}
                    onChange={(e) =>
                      window.aegis.extensions.toggleGlobal(ext.id, e.target.checked).then(onRefresh).catch((err) => onNotify(err.message, 'error'))
                    }
                  />
                  <span>对所有环境默认开启</span>
                </label>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
