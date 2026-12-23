// Presentation only. Assignment options are supplied by the backend snapshot;
// this mapping is never an authorization or availability decision.
const legacy = Object.freeze({ 'Super Admin': 'super_admin', Admin: 'admin', Coordinator: 'coordinator', Engineer: 'engineer' });
export const roleIdentity = (value) => typeof value === 'string' ? (Object.hasOwn(legacy, value) ? legacy[value] : value) : '';
export const roleLabel = (value, roles = []) => {
  if (!value) return '';
  if (Object.hasOwn(legacy, value)) return value;
  const name = roles.find((role) => role.key === value)?.displayName || String(value).replaceAll('_', ' ');
  return name.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
};



