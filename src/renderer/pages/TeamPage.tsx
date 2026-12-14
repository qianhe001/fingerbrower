import React, { useEffect, useState } from 'react';
import { Check, Shield, UserPlus } from 'lucide-react';
import { ALL_PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS, hasPermission } from '@shared/permissions';
import type { ProfileGroup, Role, TeamUser } from '@shared/types';

export const TeamPage: React.FC<{
  currentUser: TeamUser;
  groups: ProfileGroup[];
  onUserSwitched: (user: TeamUser) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ currentUser, groups, onUserSwitched, onNotify }) => {
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('operator');
  const [selectedGroups, setSelectedGroups] = useState<string[]>(['grp-default']);

  const canManageTeam = hasPermission(currentUser.role, 'team:manage');

  const loadUsers = async () => {
    if (!canManageTeam) {
      setUsers([]);
      return;
    }
    try {
      const list = await window.aegis.team.listUsers();
      setUsers(list);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  useEffect(() => {
    loadUsers();
  }, [currentUser.id, canManageTeam]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await window.aegis.team.createUser({
        username,
        displayName,
        password,
        role,
        groupIds: selectedGroups,
      });
      setUsername('');
      setDisplayName('');
      setPassword('');
      onNotify('团队成员已创建');
      await loadUsers();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUpdateRole = async (userId: string, nextRole: Role) => {
    try {
      await window.aegis.team.updateUserAccess(userId, { role: nextRole });
      onNotify('成员角色已更新');
      await loadUsers();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleToggleUserGroup = async (user: TeamUser, groupId: string) => {
    const next = user.groupIds.includes(groupId)
      ? user.groupIds.filter((g) => g !== groupId)
      : [...user.groupIds, groupId];
    try {
      await window.aegis.team.updateUserAccess(user.id, { groupIds: next });
      await loadUsers();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      {!canManageTeam ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          <div className="font-bold">当前身份（{ROLE_LABELS[currentUser.role].name}）无权管理团队成员</div>
          <p className="mt-1 text-xs">
            RBAC 权限拦截已生效。可在顶部导航栏切换回「超级管理员 (admin)」恢复全局管理权限。
          </p>
        </div>
      ) : (
        <>
          {/* Create Member */}
          <form onSubmit={handleCreateUser} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div>
              <h2 className="text-base font-bold text-slate-900">企业团队与 RBAC 权限管理</h2>
              <p className="text-xs text-slate-500">支持五级企业角色权限 + 部门分组级数据隔离，所有越权操作均自动拦截并写入审计日志</p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <input
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="登录账号 (如 alice)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="显示姓名 (如 Alice)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="初始密码"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as Role)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {(['admin', 'manager', 'operator', 'viewer'] as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r].name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-slate-600">授权分组：</span>
                {groups.map((g) => (
                  <label key={g.id} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
                    <input
                      type="checkbox"
                      checked={selectedGroups.includes(g.id)}
                      onChange={(e) =>
                        setSelectedGroups(
                          e.target.checked ? [...selectedGroups, g.id] : selectedGroups.filter((x) => x !== g.id)
                        )
                      }
                    />
                    <span>{g.name}</span>
                  </label>
                ))}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <UserPlus className="h-4 w-4" /> 添加团队成员
              </button>
            </div>
          </form>

          {/* Users Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-4 py-3 font-semibold">成员</th>
                  <th className="px-3 py-3 font-semibold">角色 (Role)</th>
                  <th className="px-3 py-3 font-semibold">可访问分组授权</th>
                  <th className="px-4 py-3 text-right font-semibold">快速切换体验</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{u.displayName}</div>
                      <div className="tabular-mono text-[11px] text-slate-500">@{u.username}</div>
                    </td>
                    <td className="px-3 py-3">
                      {u.role === 'owner' ? (
                        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${ROLE_LABELS.owner.badgeClass}`}>
                          {ROLE_LABELS.owner.name}
                        </span>
                      ) : (
                        <select
                          value={u.role}
                          onChange={(e) => handleUpdateRole(u.id, e.target.value as Role)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        >
                          {(['admin', 'manager', 'operator', 'viewer'] as Role[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r].name}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {u.role === 'owner' || u.role === 'admin' ? (
                        <span className="text-slate-500">全局所有分组</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {groups.map((g) => (
                            <label key={g.id} className="flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5">
                              <input
                                type="checkbox"
                                checked={u.groupIds.includes(g.id)}
                                onChange={() => handleToggleUserGroup(u, g.id)}
                              />
                              <span>{g.name}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {u.id === currentUser.id ? (
                        <span className="text-[11px] font-semibold text-emerald-600">当前活跃身份</span>
                      ) : (
                        <button
                          onClick={() => window.aegis.auth.switchUser(u.id).then(onUserSwitched).catch((e) => onNotify(e.message, 'error'))}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          切换为此成员
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Full RBAC Matrix */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <Shield className="h-4 w-4 text-indigo-600" />
          <h3 className="text-sm font-bold text-slate-900">企业 RBAC 权限矩阵总览</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-semibold">权限项</th>
                {(['owner', 'admin', 'manager', 'operator', 'viewer'] as Role[]).map((r) => (
                  <th key={r} className="px-3 py-2 text-center font-semibold uppercase">{r}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ALL_PERMISSIONS.map((perm) => (
                <tr key={perm.key}>
                  <td className="px-3 py-2 text-slate-700">{perm.label}</td>
                  {(['owner', 'admin', 'manager', 'operator', 'viewer'] as Role[]).map((r) => (
                    <td key={r} className="px-3 py-2 text-center">
                      {ROLE_PERMISSIONS[r].includes(perm.key) ? (
                        <Check className="mx-auto h-4 w-4 text-emerald-600" />
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
