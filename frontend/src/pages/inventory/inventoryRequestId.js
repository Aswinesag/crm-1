// Keep one key for an unchanged form; the component clears it on edits,
// account changes, or successful completion.
export function inventoryRequestId(current, accessProfile, mode, generate = globalThis.crypto?.randomUUID?.bind(globalThis.crypto)) {
  if (accessProfile !== 'personal' && mode !== 'transfer') return null;
  if (current) return current;
  if (typeof generate !== 'function') throw new Error('Secure request IDs are unavailable in this browser');
  return generate();
}
