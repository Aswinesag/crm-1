import { createContext, useContext } from 'react';

export const PermissionContext = createContext(null);
export const usePermissions = () => {
  const value = useContext(PermissionContext);
  if (!value) throw new Error('PermissionProvider is required');
  return value;
};
