import React, { useState } from 'react';
import { Plus, RefreshCw, Trash2, Upload, Wifi } from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import type { ProxyConfig, TeamUser } from '@shared/types';

interface ProxiesPageProps {
  currentUser: TeamUser;
  proxies: (ProxyConfig & { profileCount: number })[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ProxiesPage: React.FC<ProxiesPageProps> = ({ currentUser, proxies, onRefresh, onNotify }) => {
  const [showCreate, setShowCreate] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const [form, setForm] = useState<ProxyConfig>({
    name: '',
    protocol: 'socks5',
    host: '',
    port: 1080,
    username: '',
    password: '',
  });
  const [batchText, setBatchText] = useState('');
  const [batchProtocol, setBatchProtocol] = useState<ProxyConfig['protocol']>('socks5');

  const canManage = hasPermission(currentUser.role, 'proxy:manage');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await window.aegis.proxies.create(form);
      setShowCreate(false);
      setForm({ name: '', protocol: 'socks5', host: '', port: 1080, username: '', password: '' });
      onNotify('代理节点已添加并加密保存凭证');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleBatchImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await window.aegis.proxies.batchImport(batchText, batchProtocol);
      setShowBatch(false);
      setBatchText('');
      onNotify(`已成功批量导入 ${created.length} 个代理节点`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCheck = async (id: string) => {
    setCheckingId(id);
    try {
      const res = await window.aegis.proxies.check(id);
      if (res.ok) {
        onNotify(`代理可用：${res.ip} (${res.country || ''} ${res.latencyMs}ms)`);
      } else {
        onNotify(`代理检测失败：${res.error}`, 'error');
      }
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setCheckingId(null);
    }
  };

  const handleCheckAll = async () => {
    for (const p of proxies) {
      if (p.id) await handleCheck(p.id);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">企业代理池管理</h2>
          <p className="text-xs text-slate-500">支持 HTTP / HTTPS / SOCKS5 鉴权代理、防 DNS 泄漏本地桥接与 GeoIP 自动校验</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCheckAll}
            disabled={proxies.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 全部测速
          </button>
          <button
            disabled={!canManage}
            onClick={() => setShowBatch(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
          >
            <Upload className="h-3.5 w-3.5" /> 批量导入
          </button>
          <button
            disabled={!canManage}
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" /> 添加代理
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="px-4 py-3 font-semibold">名称 / 协议</th>
              <th className="px-3 py-3 font-semibold">服务器地址</th>
              <th className="px-3 py-3 font-semibold">认证账号</th>
              <th className="px-3 py-3 font-semibold">出口 IP & GeoIP</th>
              <th className="px-3 py-3 font-semibold">延迟</th>
              <th className="px-3 py-3 font-semibold">绑定环境数</th>
              <th className="px-4 py-3 text-right font-semibold">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {proxies.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-14 text-center text-sm text-slate-400">
                  暂无代理节点，可点击「添加代理」或「批量导入」。
                </td>
              </tr>
            ) : (
              proxies.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{p.name}</div>
                    <span className="mt-0.5 inline-block rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-indigo-700">
                      {p.protocol}
                    </span>
                  </td>
                  <td className="tabular-mono px-3 py-3 text-slate-700">
                    {p.host}:{p.port}
                  </td>
                  <td className="tabular-mono px-3 py-3 text-slate-600">
                    {p.username ? `${p.username} / ${p.password ? '••••••' : '-'}` : '无认证'}
                  </td>
                  <td className="px-3 py-3">
                    {p.lastCheckStatus === 'ok' ? (
                      <div>
                        <div className="tabular-mono font-medium text-emerald-700">{p.lastCheckIp}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.lastCheckCountry} {p.lastCheckCity} · {p.lastCheckTimezone}
                        </div>
                      </div>
                    ) : p.lastCheckStatus === 'error' ? (
                      <span className="text-rose-600">检测异常</span>
                    ) : (
                      <span className="text-slate-400">未检测</span>
                    )}
                  </td>
                  <td className="tabular-mono px-3 py-3 text-slate-700">
                    {p.lastCheckLatencyMs ? `${p.lastCheckLatencyMs} ms` : '-'}
                  </td>
                  <td className="tabular-mono px-3 py-3 text-slate-700">{p.profileCount}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        disabled={checkingId === p.id}
                        onClick={() => p.id && handleCheck(p.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 font-medium text-indigo-700 hover:bg-indigo-100"
                      >
                        <Wifi className="h-3.5 w-3.5" />
                        {checkingId === p.id ? '检测中...' : '测速'}
                      </button>
                      <button
                        disabled={!canManage}
                        onClick={() => p.id && window.aegis.proxies.delete(p.id).then(onRefresh).catch((e) => onNotify(e.message, 'error'))}
                        className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreate} className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">新增代理节点</h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">备注名称</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="例如：美国住宅节点-01"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">协议</label>
                <select
                  value={form.protocol}
                  onChange={(e) => setForm({ ...form, protocol: e.target.value as ProxyConfig['protocol'] })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                >
                  <option value="socks5">SOCKS5</option>
                  <option value="http">HTTP</option>
                  <option value="https">HTTPS</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Host *</label>
                <input
                  required
                  value={form.host}
                  onChange={(e) => setForm({ ...form, host: e.target.value })}
                  className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">端口 *</label>
                <input
                  required
                  type="number"
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                  className="tabular-mono w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">用户名</label>
                <input
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">密码 (加密存储)</label>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs">
                取消
              </button>
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">
                保存代理
              </button>
            </div>
          </form>
        </div>
      )}

      {showBatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleBatchImport} className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">批量导入代理</h3>
            <p className="text-xs text-slate-500">
              每行一条，支持 <code className="rounded bg-slate-100 px-1">socks5://user:pass@host:port</code> 或{' '}
              <code className="rounded bg-slate-100 px-1">host:port:user:pass</code>
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">无协议前缀时的默认协议</label>
              <select
                value={batchProtocol}
                onChange={(e) => setBatchProtocol(e.target.value as ProxyConfig['protocol'])}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="socks5">SOCKS5</option>
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
              </select>
            </div>
            <textarea
              required
              rows={6}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder={'socks5://user:pass@1.2.3.4:1080\n5.6.7.8:8080:myuser:mypass'}
              className="tabular-mono w-full rounded-lg border border-slate-300 p-3 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowBatch(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs">
                取消
              </button>
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">
                导入
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
