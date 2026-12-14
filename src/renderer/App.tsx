import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  FolderKanban,
  Globe,
  KeyRound,
  LayoutGrid,
  Puzzle,
  Settings,
  Shield,
  Users,
} from 'lucide-react';
import type { SwitchableUserOption } from '@shared/ipc-types';
import { ROLE_LABELS } from '@shared/permissions';
import type {
  BrowserProfile,
  ExtensionRecord,
  KernelRecord,
  ProfileGroup,
  ProxyConfig,
  RunningSessionInfo,
  TeamUser,
} from '@shared/types';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { ExtensionsPage } from './pages/ExtensionsPage';
import { GroupsPage } from './pages/GroupsPage';
import { KernelsPage } from './pages/KernelsPage';
import { LocalApiPage } from './pages/LocalApiPage';
import { ProfilesPage } from './pages/ProfilesPage';
import { ProxiesPage } from './pages/ProxiesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TeamPage } from './pages/TeamPage';

type NavTab =
  | 'profiles'
  | 'groups'
  | 'proxies'
  | 'extensions'
  | 'kernels'
  | 'team'
  | 'audit'
  | 'api'
  | 'settings';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('profiles');
  const [currentUser, setCurrentUser] = useState<TeamUser | null>(null);
  const [switchableUsers, setSwitchableUsers] = useState<SwitchableUserOption[]>([]);
  const [profiles, setProfiles] = useState<BrowserProfile[]>([]);
  const [groups, setGroups] = useState<ProfileGroup[]>([]);
  const [proxies, setProxies] = useState<(ProxyConfig & { profileCount: number })[]>([]);
  const [kernels, setKernels] = useState<KernelRecord[]>([]);
  const [extensions, setExtensions] = useState<ExtensionRecord[]>([]);
  const [runningSessions, setRunningSessions] = useState<RunningSessionInfo[]>([]);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3800);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [user, switchUsers, prfList, grpList, prxList, krnList, extList, runList] = await Promise.all([
        window.aegis.auth.getCurrent(),
        window.aegis.auth.listSwitchableUsers(),
        window.aegis.profiles.list(),
        window.aegis.groups.list(),
        window.aegis.proxies.list(),
        window.aegis.kernels.list(),
        window.aegis.extensions.list(),
        window.aegis.browser.listRunning(),
      ]);
      setCurrentUser(user);
      setSwitchableUsers(switchUsers);
      setProfiles(prfList);
      setGroups(grpList);
      setProxies(prxList);
      setKernels(krnList);
      setExtensions(extList);
      setRunningSessions(runList);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }, [notify]);

  useEffect(() => {
    refreshAll();
    const unsub = window.aegis.browser.onStatusChanged((sessions) => {
      setRunningSessions(sessions);
    });
    return unsub;
  }, [refreshAll]);

  const navItems: { id: NavTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'profiles', label: '环境管理', icon: <LayoutGrid className="h-4 w-4" />, badge: profiles.length },
    { id: 'groups', label: '部门分组', icon: <FolderKanban className="h-4 w-4" />, badge: groups.length },
    { id: 'proxies', label: '代理池管理', icon: <Globe className="h-4 w-4" />, badge: proxies.length },
    { id: 'extensions', label: '扩展中心', icon: <Puzzle className="h-4 w-4" /> },
    { id: 'kernels', label: '内核管理', icon: <Cpu className="h-4 w-4" /> },
    { id: 'team', label: '团队 RBAC', icon: <Users className="h-4 w-4" /> },
    { id: 'audit', label: '审计日志', icon: <Activity className="h-4 w-4" /> },
    { id: 'api', label: 'Local API', icon: <KeyRound className="h-4 w-4" /> },
    { id: 'settings', label: '系统设置', icon: <Settings className="h-4 w-4" /> },
  ];

  return (
    <div className="flex h-screen overflow-hidden bg-slate-100 text-slate-900">
      {/* Left Enterprise Rail */}
      <aside className="flex w-60 shrink-0 flex-col bg-slate-900 text-slate-200">
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">AegisBrowser</div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-400">Enterprise Edition</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                activeTab === item.id
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                {item.label}
              </span>
              {item.badge !== undefined && (
                <span
                  className={`tabular-mono rounded-full px-2 py-0.5 text-[10px] ${
                    activeTab === item.id ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="border-t border-slate-800 p-4 text-[11px] text-slate-400">
          <div className="flex items-center justify-between">
            <span>运行中环境</span>
            <span className="tabular-mono font-bold text-emerald-400">{runningSessions.length}</span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span>可用内核</span>
            <span className="tabular-mono font-semibold text-slate-200">{kernels.filter((k) => k.isAvailable).length}</span>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-6">
          <div className="flex items-center gap-3">
            <h1 className="text-sm font-bold text-slate-800">
              {navItems.find((n) => n.id === activeTab)?.label}
            </h1>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
              AES-256-GCM 静态加密 · 进程级 UserDataDir 隔离
            </span>
          </div>

          {currentUser && (
            <div className="flex items-center gap-3 text-xs">
              <span className="text-slate-500">当前身份：</span>
              <select
                value={currentUser.id}
                onChange={(e) =>
                  window.aegis.auth
                    .switchUser(e.target.value)
                    .then(async (u) => {
                      setCurrentUser(u);
                      notify(`已切换操作身份为 ${u.displayName} (${u.role})`);
                      await refreshAll();
                    })
                    .catch((err) => notify((err as Error).message, 'error'))
                }
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800"
              >
                {switchableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.role})
                  </option>
                ))}
              </select>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  ROLE_LABELS[currentUser.role].badgeClass
                }`}
              >
                {currentUser.role.toUpperCase()}
              </span>
            </div>
          )}
        </header>

        {/* Scrollable Content */}
        <main className="flex-1 overflow-y-auto p-6">
          {!currentUser ? (
            <div className="py-20 text-center text-sm text-slate-400">正在初始化企业控制台...</div>
          ) : (
            <>
              {activeTab === 'profiles' && (
                <ProfilesPage
                  currentUser={currentUser}
                  profiles={profiles}
                  groups={groups}
                  proxies={proxies}
                  kernels={kernels}
                  extensions={extensions}
                  runningSessions={runningSessions}
                  onRefresh={refreshAll}
                  onNotify={notify}
                />
              )}
              {activeTab === 'groups' && (
                <GroupsPage currentUser={currentUser} groups={groups} onRefresh={refreshAll} onNotify={notify} />
              )}
              {activeTab === 'proxies' && (
                <ProxiesPage currentUser={currentUser} proxies={proxies} onRefresh={refreshAll} onNotify={notify} />
              )}
              {activeTab === 'extensions' && (
                <ExtensionsPage
                  currentUser={currentUser}
                  extensions={extensions}
                  onRefresh={refreshAll}
                  onNotify={notify}
                />
              )}
              {activeTab === 'kernels' && (
                <KernelsPage currentUser={currentUser} kernels={kernels} onRefresh={refreshAll} onNotify={notify} />
              )}
              {activeTab === 'team' && (
                <TeamPage
                  currentUser={currentUser}
                  groups={groups}
                  onUserSwitched={async (u) => {
                    setCurrentUser(u);
                    await refreshAll();
                  }}
                  onNotify={notify}
                />
              )}
              {activeTab === 'audit' && <AuditLogsPage currentUser={currentUser} onNotify={notify} />}
              {activeTab === 'api' && (
                <LocalApiPage currentUser={currentUser} profiles={profiles} onNotify={notify} />
              )}
              {activeTab === 'settings' && <SettingsPage currentUser={currentUser} onNotify={notify} />}
            </>
          )}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed right-5 bottom-5 z-50 rounded-xl px-4 py-3 text-xs font-semibold text-white shadow-lg ${
            toast.type === 'error' ? 'bg-rose-600' : 'bg-slate-900'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
};
