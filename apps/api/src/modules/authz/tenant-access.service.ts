import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { AuthzRepository } from "./authz.repository.js";
import {
  accessibleWhere,
  buildTenantAbility,
  canOnCustomer,
  GLOBAL_PERMISSION,
  type TenantAbility,
  type TenantSubject,
} from "./tenant.ability.js";

/** Request-scoped tenant view built once per authenticated request. */
export interface TenantContext {
  readonly actorId: string;
  readonly isGlobal: boolean;
  readonly customerIds: readonly string[];
  readonly permissions: readonly string[];
  readonly ability: TenantAbility;
  /** Request id, so rows written by services (not the interceptor) share the request's correlationId. */
  readonly correlationId: string | null;
}

/** 403 for a write or filter aimed at a customer outside the user's scope. */
export class TenantDeniedException extends ForbiddenException {
  constructor(requiredPermission: string, customerId: string) {
    super({ reason: "tenant", requiredPermission, customerId });
  }
}

/** 404 for a record that exists but belongs to another tenant. The body never reveals that. */
export class ForeignRecordException extends NotFoundException {
  constructor(requiredPermission: string) {
    super({ reason: "tenant", requiredPermission });
  }
}

@Injectable()
export class TenantAccessService {
  constructor(private readonly scopes: AuthzRepository) {}

  async contextFor(
    user: { readonly sub: string; readonly scopes: readonly string[] },
    correlationId: string | null = null,
  ): Promise<TenantContext> {
    const customerIds = await this.scopes.customerIdsFor(user.sub);
    return {
      actorId: user.sub,
      isGlobal: user.scopes.includes(GLOBAL_PERMISSION),
      customerIds,
      permissions: [...user.scopes],
      correlationId,
      ability: buildTenantAbility(user.scopes, customerIds),
    };
  }

  /** Gives the creator of a customer access to it (non-global users only). */
  grant(userId: string, customerId: string): Promise<void> {
    return this.scopes.grant(userId, customerId);
  }
}

/** `where` fragment from `@casl/prisma` `accessibleBy()`. Callers cast it to the model's WhereInput. */
export function scopeWhere(tenant: TenantContext, permission: string, model: TenantSubject): unknown {
  return accessibleWhere(tenant.ability, permission, model);
}

/** 403 when the user holds `permission` on no customer at all (gates flags such as `includeDeleted`). */
export function ensurePermission(tenant: TenantContext, permission: string, model: TenantSubject): void {
  if (!tenant.ability.can(permission, model)) throw new ForbiddenException({ reason: "permission", requiredPermission: permission });
}

/** Non-throwing check: true when the caller holds `permission` on `customerId`. */
export function hasCustomerPermission(tenant: TenantContext, permission: string, customerId: string): boolean {
  return canOnCustomer(tenant.ability, permission, customerId);
}

/** Throws a 403 (audited by the problem filter) when the customer is outside the tenant scope. */
export function ensureCustomer(
  tenant: TenantContext,
  permission: string,
  customerId: string,
): void {
  if (!canOnCustomer(tenant.ability, permission, customerId)) {
    throw new TenantDeniedException(permission, customerId);
  }
}

/** Throws a 404 (audited as `authz.access_denied`) when an existing record belongs to another tenant. */
export function ensureRecord(
  tenant: TenantContext,
  permission: string,
  customerId: string,
): void {
  if (!canOnCustomer(tenant.ability, permission, customerId)) {
    throw new ForeignRecordException(permission);
  }
}

/**
 * Tenant context for a background principal (for example `system:jira-intake`): never global, limited to
 * one customer and to the listed permissions, so every 014/015 tenant check still applies to it.
 */
export function systemTenantContext(principal: { actorId: string; customerId: string; permissions: readonly string[]; correlationId: string | null }): TenantContext {
  const customerIds = [principal.customerId];
  const permissions = principal.permissions.filter((permission) => permission !== GLOBAL_PERMISSION);
  return {
    actorId: principal.actorId,
    isGlobal: false,
    customerIds,
    permissions,
    correlationId: principal.correlationId,
    ability: buildTenantAbility(permissions, customerIds),
  };
}
