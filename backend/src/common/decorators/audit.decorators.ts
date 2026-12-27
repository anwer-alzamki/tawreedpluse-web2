import { SetMetadata } from '@nestjs/common';

export const AUDIT_ENTITY_KEY = 'shely:auditEntity';
export const AUDIT_ACTION_KEY = 'shely:auditAction';
export const SKIP_AUDIT_KEY = 'shely:skipAudit';

/** Entity name recorded in audit logs for this controller's mutations. */
export const AuditEntity = (entity: string) => SetMetadata(AUDIT_ENTITY_KEY, entity);
/** Override the default action derived from the HTTP method (e.g. STATUS_CHANGE, APPROVE). */
export const AuditAction = (action: string) => SetMetadata(AUDIT_ACTION_KEY, action);
export const SkipAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
