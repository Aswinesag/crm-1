# Phase 3.3.2 Review Corrections

## Concurrent active Super Admin protection

Removing, deactivating, or reassigning an active Super Admin is handled in a MongoDB transaction. Each such transaction increments the singleton `SuperAdminGuard` record before counting active Super Admin users. This deliberate write contention prevents two transactions from independently accepting the same active-admin count: MongoDB retries the losing transaction, which then re-reads the count and rejects removal when only one active Super Admin remains.

The existing `sessionVersion` increment remains part of the same transaction and occurs exactly once for a committed role change, deactivation, or deletion. The deployment database must support MongoDB transactions (replica set or sharded cluster), consistent with the existing finance transaction workflows. The implementation fails closed if that coordination cannot complete.

## `/api/users/self-or-subordinates`

The endpoint has no frontend consumer in this repository. `User` has no reporting-line, manager, or subordinate field, and the RBAC role hierarchy explicitly does not define resource or reporting scope. The existing endpoint therefore intentionally retains its established response: an array containing only the authenticated current user. No subordinate lookup or hierarchy inference was added.
