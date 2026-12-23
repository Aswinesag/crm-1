import { parseMatrix } from './permissionModel.js';

// Generation guards prevent an older retry, or an unmounted page, from winning.
export function createMatrixLoader(request, onChange) {
  let generation = 0;
  return {
    async load() {
      const current = ++generation;
      onChange({ status: 'loading' });
      try {
        const { data } = await request();
        const matrix = parseMatrix(data);
        if (current === generation) onChange({ status: 'ready', matrix });
      } catch (error) {
        if (current === generation) onChange({ status: error.response?.status === 403 ? 'denied' : 'unavailable' });
      }
    },
    dispose() { generation += 1; },
  };
}
