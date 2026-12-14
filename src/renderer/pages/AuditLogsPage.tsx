import React, { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { AuditLogRecord, TeamUser } from '@shared/types';

export const AuditLogsPage: React.FC<{
  currentUser: TeamUser;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, onNotify }) => {
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [filterResult, setFilterResult] = useState<'all' | 'success' | 'denied'>('all');
  const canRead = hasPermission(currentUser.role, 'audit:read');

  const load = async () => {
    if (!canRead) {
      setLogs([]);
      return;
    }
    try {
      const list = await window.aegis.audit.list(300);
      setLogs(list);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    load();
  }, [currentUser.id, canRead]);

  const filtered = logs.filter((l) => (filterResult === 'all' ? true : l.result === filterResult));

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aegis-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!canRead) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        当前角色无权查看企业安全审计日志。
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">企业安全审计日志 (Audit Trail)</h2>
          <p className="text-xs text-slate-500">记录环境启停、指纹修改、代理变动、加密导出与 RBAC 越权拦截明细</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={filterResult}
            onChange={(e) => setFilterResult(e.target.value as typeof filterResult)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          >
            <option value="all">全部结果 ({logs.length})</option>
            <option value="success">成功</option>
            <option value="denied">RBAC 拦截</option>
          </select>
          <button
            onClick={load}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </button>
          <button
            onClick={handleExportJson}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Download className="h-3.5 w-3.5" /> 导出 JSON
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="px-4 py-3 font-semibold">时间</th>
              <th className="px-3 py-3 font-semibold">操作人 / 角色</th>
              <th className="px-3 py-3 font-semibold">动作</th>
              <th className="px-3 py-3 font-semibold">结果</th>
              <th className="px-4 py-3 font-semibold">详情</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50/70">
                <td className="tabular-mono px-4 py-2.5 text-[11px] text-slate-500">
                  {new Date(l.timestamp).toLocaleString()}
                </td>
                <td className="px-3 py-2.5">
                  <span className="font-semibold text-slate-800">{l.actorUsername}</span>{' '}
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-600">
                    {l.actorRole}
                  </span>
                </td>
                <td className="tabular-mono px-3 py-2.5 font-medium text-indigo-700">{l.action}</td>
                <td className="px-3 py-2.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      l.result === 'success'
                        ? 'bg-emerald-100 text-emerald-700'
                        : l.result === 'denied'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {l.result}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-slate-600">{l.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
