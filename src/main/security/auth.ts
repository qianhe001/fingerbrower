import { hasPermission, isGlobalScopeRole } from '@shared/permissions';
import type { Permission, Role } from '@shared/types';

export interface AuthActor {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  groupIds: string[];
}

export class AuthorizationError extends Error {
  readonly code = 'PERMISSION_DENIED';
  readonly permission: Permission;
  readonly actor: AuthActor;
  readonly groupId?: string;

  constructor(actor: AuthActor, permission: Permission, message: string, groupId?: string) {
    super(message);
    this.name = 'AuthorizationError';
    this.actor = actor;
    this.permission = permission;
    this.groupId = groupId;
  }
}

export function canAccessGroup(actor: AuthActor, groupId?: string | null): boolean {
  if (!groupId) return true;
  if (isGlobalScopeRole(actor.role)) return true;
  return actor.groupIds.includes(groupId);
}

export function assertPermission(actor: AuthActor, permission: Permission, groupId?: string | null): void {
  if (!hasPermission(actor.role, permission)) {
    throw new AuthorizationError(
      actor,
      permission,
      `当前角色 (${actor.role}) 无权限执行操作: ${permission}`,
      groupId ?? undefined
    );
  }
  if (groupId && !canAccessGroup(actor, groupId)) {
    throw new AuthorizationError(
      actor,
      permission,
      `当前成员 (${actor.username}) 未获得目标分组 (${groupId}) 的访问授权`,
      groupId
    );
  }
}
