const { scopeForResource, scopedIdQuery } = require('./resourceScopeService');

// A role-specific ObjectId predicate is shared by lists, object operations
// and related resources. Unknown roles or malformed identities fail closed.
const scopeFor = (user, includeDeleted = false) => scopeForResource(user, 'lead', { includeDeleted });

const byIdWithinScope = (id, user, includeDeleted = false) => scopedIdQuery(user, 'lead', id, { includeDeleted });

module.exports = { scopeFor, byIdWithinScope };
