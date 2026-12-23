export { AuthzModule } from "./authz.module.js";
export {
  ensureCustomer,
  ensurePermission,
  ensureRecord,
  hasCustomerPermission,
  TenantAccessService,
  ForeignRecordException,
  scopeWhere,
  systemTenantContext,
  TenantDeniedException,
  type TenantContext,
} from "./tenant-access.service.js";
export { CurrentTenant } from "./tenant.decorators.js";
export { GLOBAL_PERMISSION, type TenantSubject } from "./tenant.ability.js";
