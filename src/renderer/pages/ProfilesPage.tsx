import React, { useMemo, useState } from 'react';
import {
  Copy,
  Download,
  GitCompare,
  Layers,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { hasPermission } from '@shared/permissions';
import { evaluateFingerprintConsistency } from '@shared/fingerprint-generator';
import type {
  BrowserProfile,
  ExtensionRecord,
  FingerprintOS,
  KernelRecord,
  ProfileGroup,
  ProxyConfig,
  RunningSessionInfo,
  TeamUser,
} from '@shared/types';
import { FingerprintDiffModal } from '../components/FingerprintInspector';
import { ProfileDrawer } from '../components/ProfileDrawer';

interface ProfilesPageProps {
  currentUser: TeamUser;
  profiles: BrowserProfile[];
  groups: ProfileGroup[];
  proxies: (ProxyConfig & { profileCount: number })[];
  kernels: KernelRecord[];
  extensions: ExtensionRecord[];
  runningSessions: RunningSessionInfo[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ProfilesPage: React.FC<ProfilesPageProps> = ({
  currentUser,
  profiles,
  groups,
  proxies,
  kernels,
  extensions,
  runningSessions,
  onRefresh,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'stopped'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<BrowserProfile | null>(null);
  const [diffPair, setDiffPair] = useState<[BrowserProfile, BrowserProfile] | null>(null);

  // Batch create modal
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchCount, setBatchCount] = useState(5);
  const [batchPrefix, setBatchPrefix] = useState('Shop');
  const [batchGroupId, setBatchGroupId] = useState(groups[0]?.id || 'grp-default');
  const [batchOs, setBatchOs] = useState<FingerprintOS>('windows');
  const [batchPlatform, setBatchPlatform] = useState('Amazon');

  // Encrypted bundle modal
  const [bundleModal, setBundleModal] = useState<'export' | 'import' | null>(null);
  const [bundlePassphrase, setBundlePassphrase] = useState('');
  const [bundleText, setBundleText] = useState('');

  const sessionMap = useMemo(() => new Map(runningSessions.map((s) => [s.profileId, s])), [runningSessions]);
  const proxyMap = useMemo(() => new Map(proxies.map((p) => [p.id!, p])), [proxies]);
  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  const filtered = useMemo(() => {
    return profiles.filter((p) => {
      if (groupFilter !== 'all' && p.groupId !== groupFilter) return false;
      const isRun = sessionMap.has(p.id);
      if (statusFilter === 'running' && !isRun) return false;
      if (statusFilter === 'stopped' && isRun) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hit =
          p.name.toLowerCase().includes(q) ||
          String(p.serialNumber).includes(q) ||
          p.platform.toLowerCase().includes(q) ||
          p.notes.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [profiles, groupFilter, statusFilter, search, sessionMap]);

  const canCreate = hasPermission(currentUser.role, 'profile:create');
  const canUpdate = hasPermission(currentUser.role, 'profile:update');
  const canDelete = hasPermission(currentUser.role, 'profile:delete');
  const canLaunch = hasPermission(currentUser.role, 'profile:launch');
  const canExport = hasPermission(currentUser.role, 'profile:cookies_export');

  const toggleAll = (checked: boolean) => {
    setSelectedIds(checked ? filtered.map((p) => p.id) : []);
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleEdit = async (p: BrowserProfile) => {
    try {
      const full = canExport ? await window.aegis.profiles.get(p.id, true) : p;
      setEditingProfile(full || p);
      setDrawerOpen(true);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSave = async (payload: Partial<BrowserProfile> & { name: string }, existingId?: string) => {
    if (existingId) {
      await window.aegis.profiles.update(existingId, payload);
      onNotify('环境配置已更新');
    } else {
      await window.aegis.profiles.create(payload);
      onNotify('新环境已创建');
    }
    await onRefresh();
  };

  const handleLaunch = async (id: string, openDiagnostic = false) => {
    try {
      await window.aegis.browser.launch(id, { openDiagnostic });
      onNotify(openDiagnostic ? '已启动环境并打开内置指纹自检台' : '浏览器环境启动成功');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleStop = async (id: string) => {
    try {
      await window.aegis.browser.stop(id);
      onNotify('已安全关闭环境并加密保存最新 Cookie');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleClone = async (id: string) => {
    try {
      await window.aegis.profiles.clone(id);
      onNotify('已克隆环境并生成全新隔离指纹');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleDelete = async (ids: string[]) => {
    try {
      await window.aegis.profiles.delete(ids);
      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      onNotify(`已删除 ${ids.length} 个环境及其隔离目录`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleBatchCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await window.aegis.profiles.batchCreate({
        count: batchCount,
        namePrefix: batchPrefix,
        groupId: batchGroupId,
        os: batchOs,
        platform: batchPlatform,
      });
      setBatchModalOpen(false);
      onNotify(`已批量生成 ${batchCount} 个独立指纹环境`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCompare = () => {
    if (selectedIds.length !== 2) {
      onNotify('请勾选恰好 2 个环境进行指纹隔离对比', 'error');
      return;
    }
    const a = profiles.find((p) => p.id === selectedIds[0]);
    const b = profiles.find((p) => p.id === selectedIds[1]);
    if (a && b) setDiffPair([a, b]);
  };

  const handleExportBundle = async () => {
    try {
      const blob = await window.aegis.profiles.exportEncrypted(selectedIds, bundlePassphrase);
      setBundleText(blob);
      onNotify('已生成 AES-256-GCM 加密环境导出包');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleImportBundle = async () => {
    try {
      const imported = await window.aegis.profiles.importEncrypted(bundleText, bundlePassphrase, groups[0]?.id);
      setBundleModal(null);
      setBundleText('');
      setBundlePassphrase('');
      onNotify(`成功导入 ${imported.length} 个加密环境`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索编号 / 名称 / 平台 / 备注..."
              className="w-64 rounded-lg border border-slate-300 py-1.5 pr-3 pl-9 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="all">全部分组 ({profiles.length})</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="all">全部状态</option>
            <option value="running">运行中 ({runningSessions.length})</option>
            <option value="stopped">未启动</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setBundleText('');
              setBundlePassphrase('');
              setBundleModal('import');
            }}
            disabled={!canCreate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Upload className="h-3.5 w-3.5" />
            导入加密包
          </button>

          <button
            onClick={() => setBatchModalOpen(true)}
            disabled={!canCreate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
          >
            <Layers className="h-3.5 w-3.5" />
            批量创建
          </button>

          <button
            onClick={() => {
              setEditingProfile(null);
              setDrawerOpen(true);
            }}
            disabled={!canCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            新建环境
          </button>
        </div>
      </div>

      {/* Batch Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2.5 text-xs">
          <div className="font-semibold text-indigo-900">已选中 {selectedIds.length} 个环境</div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={!canLaunch}
              onClick={() =>
                window.aegis.browser.launchBatch(selectedIds).then(onRefresh).catch((e) => onNotify(e.message, 'error'))
              }
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              <Play className="h-3 w-3" /> 批量启动
            </button>
            <button
              disabled={!canLaunch}
              onClick={() =>
                window.aegis.browser.stopBatch(selectedIds).then(onRefresh).catch((e) => onNotify(e.message, 'error'))
              }
              className="inline-flex items-center gap-1 rounded-md bg-slate-700 px-2.5 py-1 font-medium text-white hover:bg-slate-800 disabled:opacity-40"
            >
              <Square className="h-3 w-3" /> 批量关闭
            </button>
            <button
              onClick={handleCompare}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-50"
            >
              <GitCompare className="h-3 w-3" /> 指纹对比 (选2个)
            </button>
            <button
              disabled={!canExport}
              onClick={() => {
                setBundleText('');
                setBundlePassphrase('');
                setBundleModal('export');
              }}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <Download className="h-3 w-3" /> 加密导出
            </button>
            <button
              disabled={!canDelete}
              onClick={() => handleDelete(selectedIds)}
              className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-700 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" /> 批量删除
            </button>
          </div>
        </div>
      )}

      {/* Main Profiles Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-slate-600">
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && selectedIds.length === filtered.length}
                    onChange={(e) => toggleAll(e.target.checked)}
                  />
                </th>
                <th className="px-3 py-3 font-semibold">序号</th>
                <th className="px-3 py-3 font-semibold">环境名称 / 平台</th>
                <th className="px-3 py-3 font-semibold">分组</th>
                <th className="px-3 py-3 font-semibold">代理出口</th>
                <th className="px-3 py-3 font-semibold">指纹摘要 & 评分</th>
                <th className="px-3 py-3 font-semibold">运行状态 / 调试端口</th>
                <th className="px-4 py-3 text-right font-semibold">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-16 text-center text-sm text-slate-400">
                    暂无符合条件的浏览器环境，点击右上角「新建环境」或「批量创建」开始使用。
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const sess = sessionMap.get(p.id);
                  const grp = groupMap.get(p.groupId);
                  const proxy = p.proxyId ? proxyMap.get(p.proxyId) : p.inlineProxy;
                  const audit = evaluateFingerprintConsistency(p.fingerprint, proxy);

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(p.id)}
                          onChange={() => toggleOne(p.id)}
                        />
                      </td>
                      <td className="tabular-mono px-3 py-3 font-semibold text-slate-500">#{p.serialNumber}</td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-900">{p.name}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5">{p.platform}</span>
                          {p.cookieCount ? <span className="text-indigo-600">{p.cookieCount} Cookies</span> : null}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                          style={{
                            borderColor: `${grp?.color || '#4F46E5'}40`,
                            backgroundColor: `${grp?.color || '#4F46E5'}12`,
                            color: grp?.color || '#4F46E5',
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: grp?.color || '#4F46E5' }}
                          />
                          {grp?.name || p.groupId}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        {proxy && proxy.protocol !== 'direct' && proxy.host ? (
                          <div>
                            <div className="tabular-mono font-medium text-slate-800">
                              {proxy.protocol.toUpperCase()} {proxy.host}:{proxy.port}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {proxy.lastCheckCountry || proxy.lastCheckIp || '未测速'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">本地直连</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium uppercase text-slate-700">
                            {p.fingerprint.os}
                          </span>
                          <span className="tabular-mono text-slate-600">
                            {p.fingerprint.screen.width}x{p.fingerprint.screen.height}
                          </span>
                          <span
                            className={`tabular-mono rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                              audit.score >= 85
                                ? 'bg-emerald-50 text-emerald-700'
                                : audit.score >= 60
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {audit.score}分
                          </span>
                        </div>
                        <div className="mt-0.5 max-w-[240px] truncate text-[11px] text-slate-400">
                          {p.fingerprint.timezone.value} · {p.fingerprint.webgl.unmaskedRenderer}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        {sess ? (
                          <div>
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                              运行中
                            </span>
                            <div className="tabular-mono mt-1 text-[11px] text-slate-500">
                              CDP :{sess.debugPort}
                              {sess.proxyBridgePort ? ` · Bridge :${sess.proxyBridgePort}` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-500">
                            已停止
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {sess ? (
                            <button
                              disabled={!canLaunch}
                              onClick={() => handleStop(p.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1.5 font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                            >
                              <Square className="h-3 w-3" /> 关闭
                            </button>
                          ) : (
                            <button
                              disabled={!canLaunch}
                              onClick={() => handleLaunch(p.id, false)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                            >
                              <Play className="h-3 w-3" /> 启动
                            </button>
                          )}

                          {!sess && (
                            <button
                              disabled={!canLaunch}
                              onClick={() => handleLaunch(p.id, true)}
                              title="启动并打开内置指纹自检台"
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1.5 font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" /> 自检
                            </button>
                          )}

                          <button
                            disabled={!canUpdate}
                            onClick={() => handleEdit(p)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                          >
                            编辑
                          </button>

                          <button
                            disabled={!canCreate}
                            onClick={() => handleClone(p.id)}
                            title="克隆环境"
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>

                          <button
                            disabled={!canDelete}
                            onClick={() => handleDelete([p.id])}
                            title="删除环境"
                            className="rounded-lg border border-slate-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Drawers & Modals */}
      {drawerOpen && (
        <ProfileDrawer
          initialProfile={editingProfile}
          groups={groups}
          proxies={proxies}
          kernels={kernels}
          extensions={extensions}
          onClose={() => setDrawerOpen(false)}
          onSave={handleSave}
        />
      )}

      {diffPair && (
        <FingerprintDiffModal profileA={diffPair[0]} profileB={diffPair[1]} onClose={() => setDiffPair(null)} />
      )}

      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleBatchCreate} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">批量生成隔离浏览器环境</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">创建数量 (1-50)</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={batchCount}
                  onChange={(e) => setBatchCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">名称前缀</label>
                <input
                  required
                  value={batchPrefix}
                  onChange={(e) => setBatchPrefix(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">操作系统预设</label>
                <select
                  value={batchOs}
                  onChange={(e) => setBatchOs(e.target.value as FingerprintOS)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="windows">Windows</option>
                  <option value="macos">macOS</option>
                  <option value="linux">Linux</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">所属分组</label>
                <select
                  value={batchGroupId}
                  onChange={(e) => setBatchGroupId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">业务平台</label>
              <input
                value={batchPlatform}
                onChange={(e) => setBatchPlatform(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
              >
                取消
              </button>
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">
                立即生成
              </button>
            </div>
          </form>
        </div>
      )}

      {bundleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              {bundleModal === 'export' ? 'AES-256-GCM 加密导出环境包' : '导入加密环境包'}
            </h3>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">加密口令 (Passphrase，至少 4 位)</label>
              <input
                type="password"
                value={bundlePassphrase}
                onChange={(e) => setBundlePassphrase(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {bundleModal === 'export' ? '加密密文结果 (可复制发送给团队成员)' : '粘贴加密数据包 JSON'}
              </label>
              <textarea
                rows={6}
                value={bundleText}
                readOnly={bundleModal === 'export'}
                onChange={(e) => setBundleText(e.target.value)}
                className="tabular-mono w-full rounded-lg border border-slate-300 p-2.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setBundleModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium"
              >
                关闭
              </button>
              {bundleModal === 'export' ? (
                <button
                  onClick={handleExportBundle}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
                >
                  生成加密包
                </button>
              ) : (
                <button
                  onClick={handleImportBundle}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
                >
                  解密并导入
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
