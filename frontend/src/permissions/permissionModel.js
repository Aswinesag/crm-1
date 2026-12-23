export const ACTIONS = Object.freeze(['view', 'create', 'edit', 'delete', 'approve', 'submit', 'assign', 'export']);

export function parseSnapshot(response) {
  const data = response?.success === true ? response.data : null;
  if (!data || data.version !== 'rbac-workbook-v1' || !data.role?.key || !Array.isArray(data.roles) || data.roles.length !== 14 || data.roles.some((role) => typeof role?.key !== 'string' || typeof role.displayName !== 'string' || !role.displayName.trim()) || !Array.isArray(data.modules) || data.modules.length !== 30 || !Array.isArray(data.actions) || data.actions.length !== 8 || !Array.isArray(data.permissions) || data.permissions.length !== 30) throw new Error('Invalid permission snapshot');
  if (!['established', 'personal'].includes(data.accessProfile)) throw new Error('Invalid resource access profile');
  if (data.inventoryScope !== undefined && !['company_wide', 'warehouse_membership', 'unavailable'].includes(data.inventoryScope)) throw new Error('Invalid inventory scope');
  if ((data.accessProfile === 'personal' && data.inventoryScope === 'company_wide') || (data.accessProfile === 'established' && data.inventoryScope === 'warehouse_membership')) throw new Error('Invalid inventory scope');
  if (!Number.isSafeInteger(data.configurationVersion) || data.configurationVersion < 0) throw new Error('Invalid permission configuration version');
  const roles = new Set(data.roles.map((role) => role?.key));
  const modules = new Set(data.modules.map((item) => item?.key));
  const actions = new Set(data.actions.map((item) => item?.key));
  if (roles.size !== 14 || roles.has(undefined) || !roles.has(data.role.key) || modules.size !== 30 || modules.has(undefined) || actions.size !== 8 || ACTIONS.some((key) => !actions.has(key))) throw new Error('Invalid permission registry');
  const decisions = new Map();
  for (const entry of data.permissions) {
    if (!modules.has(entry?.moduleKey) || decisions.has(entry.moduleKey) || !entry.decisions || Object.keys(entry.decisions).length !== 8 || ACTIONS.some((action) => typeof entry.decisions[action] !== 'boolean')) throw new Error('Invalid permission decisions');
    decisions.set(entry.moduleKey, { ...entry.decisions });
  }
  if (data.assignableRoles !== undefined && (!Array.isArray(data.assignableRoles) || data.assignableRoles.some((role) => typeof role !== 'string' || !role))) throw new Error('Invalid role availability');
  const assignableRoles = decisions.get('role_permission_settings')?.assign === true ? [...new Set(data.assignableRoles || [])] : [];
  return { role: data.role, version: data.version, configurationVersion: data.configurationVersion, roles: data.roles, modules: data.modules, actions: data.actions, decisions, assignableRoles, accessProfile: data.accessProfile, inventoryScope: data.inventoryScope || 'unavailable' };
}

export const hasPermission = (snapshot, moduleKey, actionKey) => Boolean(snapshot && ACTIONS.includes(actionKey) && snapshot.decisions.get(moduleKey)?.[actionKey] === true);

export function parseMatrix(response) {
  const data = response?.success === true ? response.data : null;
  if (!data || data.version !== 'rbac-workbook-v1' || !Array.isArray(data.roles) || data.roles.length !== 14 || !Array.isArray(data.modules) || data.modules.length !== 30 || !Array.isArray(data.actions) || data.actions.length !== 8 || !Array.isArray(data.permissions) || data.permissions.length !== 420) throw new Error('Invalid permission matrix');
  if (!Number.isSafeInteger(data.configurationVersion) || data.configurationVersion < 0 || !Array.isArray(data.overrides) || data.overrides.length > 3360) throw new Error('Invalid permission configuration');
  const validText = (value) => typeof value === 'string' && value.trim().length > 0;
  const validEntries = (entries) => entries.every((entry) => entry && validText(entry.key) && !entry.key.includes(':') && entry.key === entry.key.trim() && validText(entry.displayName));
  if (!validEntries(data.roles) || !validEntries(data.modules) || !validEntries(data.actions) || data.roles.some((role) => role.parentRoleKey != null && !validText(role.parentRoleKey))) throw new Error('Invalid permission matrix metadata');
  const roles = new Set(data.roles.map((role) => role?.key));
  const modules = new Set(data.modules.map((module) => module?.key));
  const actions = new Set(data.actions.map((action) => action?.key));
  if (roles.size !== 14 || modules.size !== 30 || actions.size !== 8 || ACTIONS.some((action) => !actions.has(action)) || data.roles.some((role) => role.parentRoleKey != null && !roles.has(role.parentRoleKey))) throw new Error('Invalid permission matrix');
  const decisions = new Map();
  const overrideKeys = new Set();
  for (const item of data.overrides) {
    const key = `${item?.roleKey}:${item?.moduleKey}:${item?.actionKey}`;
    if (!item || Object.keys(item).length !== 4 || !roles.has(item.roleKey) || !modules.has(item.moduleKey) || !actions.has(item.actionKey) || typeof item.value !== 'boolean' || overrideKeys.has(key)) throw new Error('Invalid permission overrides');
    overrideKeys.add(key);
  }
  for (const entry of data.permissions) {
    const key = `${entry?.roleKey}:${entry?.moduleKey}`;
    if (!roles.has(entry?.roleKey) || !modules.has(entry?.moduleKey) || decisions.has(key) || !entry.decisions || Object.keys(entry.decisions).length !== 8 || ACTIONS.some((action) => typeof entry.decisions[action] !== 'boolean')) throw new Error('Invalid permission matrix');
    decisions.set(key, entry.decisions);
  }
  for (const role of roles) for (const module of modules) if (!decisions.has(`${role}:${module}`)) throw new Error('Invalid permission matrix');
  for (const item of data.overrides) if (decisions.get(`${item.roleKey}:${item.moduleKey}`)?.[item.actionKey] !== item.value) throw new Error('Invalid permission overrides');
  return { ...data, decisions };
}
