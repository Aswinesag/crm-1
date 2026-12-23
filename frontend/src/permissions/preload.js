// Independent requests share no failure path. The caller supplies the existing
// permission checks and a guard that becomes false on unmount or refresh.
export function preloadAuthorizedData({ can, isActive, requests, onData, onError, accessProfile = 'established' }) {
  const tasks = [
    ['leads', can('leads', 'view')],
    ['engineers', accessProfile === 'established' && can('leads', 'view')],
    ['reminders', accessProfile === 'established'],
    ['users', can('user_management', 'view')],
  ];
  return Promise.all(tasks.filter(([, allowed]) => allowed).map(async ([key]) => {
    try {
      const data = await requests[key]();
      if (isActive()) onData[key](data);
    } catch (error) {
      if (isActive()) onError(key, error);
    }
  }));
}
