import type { Permission, Role } from './types';

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [
    'profile:read',
    'profile:create',
    'profile:update',
    'profile:delete',
    'profile:launch',
    'profile:cookies_export',
    'proxy:read',
    'proxy:manage',
    'proxy:secrets_read',
    'group:manage',
    'extension:manage',
    'kernel:manage',
    'team:manage',
    'audit:read',
    'api:manage',
    'settings:manage',
  ],
  admin: [
    'profile:read',
    'profile:create',
    'profile:update',
    'profile:delete',
    'profile:launch',
    'profile:cookies_export',
    'proxy:read',
    'proxy:manage',
    'proxy:secrets_read',
    'group:manage',
    'extension:manage',
    'kernel:manage',
    'team:manage',
    'audit:read',
    'api:manage',
    'settings:manage',
  ],
  manager: [
    'profile:read',
    'profile:create',
    'profile:update',
    'profile:delete',
    'profile:launch',
    'profile:cookies_export',
    'proxy:read',
    'proxy:manage',
    'extension:manage',
    'audit:read',
  ],
  operator: [
    'profile:read',
    'profile:launch',
    'proxy:read',
  ],
  viewer: [
    'profile:read',
    'proxy:read',
    'audit:read',
  ],
};

export const ROLE_LABELS: Record<Role, { name: string; description: string; badgeClass: string }> = {
  owner: {
    name: '超级管理员 (Owner)',
    description: '拥有全局环境、代理密钥、团队 RBAC、API 密钥与系统设置的全部权限',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  admin: {
    name: '企业管理员 (Admin)',
    description: '可管理全部环境分组、代理池、成员权限及审计日志',
    badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
  },
  manager: {
    name: '分组主管 (Manager)',
    description: '可增删改并启动所属授权分组内的浏览器环境与代理，不可管理团队或导出代理密码',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
  },
  operator: {
    name: '运营操作员 (Operator)',
    description: '仅可查看并启动/停止被授权分组的浏览器环境，禁止修改指纹、删除环境或导出 Cookie',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  viewer: {
    name: '安全审计员 (Viewer)',
    description: '只读查看授权环境配置与审计日志，禁止启动、修改或导出敏感凭证',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

export const ALL_PERMISSIONS: { key: Permission; label: string }[] = [
  { key: 'profile:read', label: '查看环境' },
  { key: 'profile:create', label: '创建环境' },
  { key: 'profile:update', label: '编辑环境' },
  { key: 'profile:delete', label: '删除环境' },
  { key: 'profile:launch', label: '启动/关闭环境' },
  { key: 'profile:cookies_export', label: '导出 Cookie/加密包' },
  { key: 'proxy:read', label: '查看代理' },
  { key: 'proxy:manage', label: '管理代理池' },
  { key: 'proxy:secrets_read', label: '查看代理明文密码' },
  { key: 'group:manage', label: '管理分组' },
  { key: 'extension:manage', label: '管理扩展插件' },
  { key: 'kernel:manage', label: '管理浏览器内核' },
  { key: 'team:manage', label: '管理团队与 RBAC' },
  { key: 'audit:read', label: '查看审计日志' },
  { key: 'api:manage', label: '管理 Local API 密钥' },
  { key: 'settings:manage', label: '修改系统设置' },
];

export function hasPermission(role: Role, permission: Permission): boolean {
  const perms = ROLE_PERMISSIONS[role];
  return Array.isArray(perms) && perms.includes(permission);
}

export function isGlobalScopeRole(role: Role): boolean {
  return role === 'owner' || role === 'admin';
}
