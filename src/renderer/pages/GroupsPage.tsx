import React, { useState } from 'react';
import { FolderPlus, Trash2 } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { ProfileGroup, TeamUser } from '@shared/types';

export const GroupsPage: React.FC<{
  currentUser: TeamUser;
  groups: ProfileGroup[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, groups, onRefresh, onNotify }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#4F46E5');
  const canManage = hasPermission(currentUser.role, 'group:manage');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await window.aegis.groups.create({ name, description, color });
      setName('');
      setDescription('');
      onNotify('分组创建成功');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="text-base font-bold text-slate-900">部门与环境分组管理</h2>
        <p className="mt-0.5 text-xs text-slate-500">按业务线、国家站点或运营小组划分环境，配合 RBAC 实现分组级数据权限隔离</p>

        <form onSubmit={handleCreate} className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">分组名称</label>
            <input
              required
              disabled={!canManage}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：北美 TikTok 矩阵组"
              className="w-56 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">描述</label>
            <input
              disabled={!canManage}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="备注职责或负责人"
              className="w-64 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">标识色</label>
            <input
              type="color"
              disabled={!canManage}
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-9 w-12 cursor-pointer rounded-lg border border-slate-300 p-0.5"
            />
          </div>
          <button
            type="submit"
            disabled={!canManage}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <FolderPlus className="h-4 w-4" /> 新建分组
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {groups.map((g) => (
          <div key={g.id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: g.color }} />
                  <h3 className="font-bold text-slate-900">{g.name}</h3>
                </div>
                <span className="tabular-mono rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  {g.profileCount ?? 0} 个环境
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-500">{g.description || '暂无分组备注'}</p>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] text-slate-400">
              <span className="tabular-mono">{g.id}</span>
              {g.id !== 'grp-default' && (
                <button
                  disabled={!canManage}
                  onClick={() => window.aegis.groups.delete(g.id).then(onRefresh).catch((e) => onNotify(e.message, 'error'))}
                  className="inline-flex items-center gap-1 text-rose-600 hover:underline disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 删除
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
