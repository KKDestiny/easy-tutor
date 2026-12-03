/**
 * 租户上下文与最小隔离原语。
 *
 * 现阶段默认租户为 default；租户键已经写入会话、核心业务表和 Agent 平台表。
 * 路由通过 tenantOf(req) 取当前租户，再传给仓储/可见性判断。
 */
export const DEFAULT_TENANT_ID = 'default';

export function tenantOf(req) {
  return String(req?.tenantId || req?.session?.tenant_id || DEFAULT_TENANT_ID);
}

export function rowTenant(row) {
  return String(row?.tenant_id || DEFAULT_TENANT_ID);
}

export function visibleInTenant(row, tenantId = DEFAULT_TENANT_ID) {
  return Boolean(row) && rowTenant(row) === String(tenantId || DEFAULT_TENANT_ID);
}
