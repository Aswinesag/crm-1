const idOf = (value) => String(value?._id || value || '');
const validId = (value) => /^[a-f\d]{24}$/i.test(value);

export function mayReview(userId, creator, submitter, { requireSubmitter = true } = {}) {
  const actor = idOf(userId), owner = idOf(creator), submitted = idOf(submitter);
  if (!validId(actor) || !validId(owner) || (requireSubmitter && !validId(submitted)) || (submitted && !validId(submitted))) return false;
  return actor !== owner && (!submitted || actor !== submitted);
}
