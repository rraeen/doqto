import {
  CONSOLE_ACCESS_COOKIE,
  CONSOLE_AUDIENCE,
  normalizePlatformRoles,
  platformPermissionsFor,
  type PlatformPermission,
} from '@doqto/shared';
import { CanActivate, ExecutionContext, Injectable, Optional, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import type { Request } from 'express';
import { Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { PharmacyPlatformConfig } from '../pharmacy/pharmacy-platform-config.schema';
import { Account } from './account.schema';
import { PLATFORM_ANY_ROLE_KEY, PLATFORM_PERMISSION_KEY, PLATFORM_SKIP_TOTP_KEY } from './platform-permission';
import { needsAuthenticator } from './platform-totp';

export interface PlatformUser {
  id: string;
  name: string;
  roles?: string[];
  permissions?: string[];
  /** Set by the guard. Super admin is always `all`. A role with nothing assigned is an empty scope. */
  scope?: { mode: 'all' | 'scoped'; zoneIds: string[]; shopUnitIds: string[] };
}

type PlatformRequest = Request & { platformUser?: PlatformUser };

function token(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim() || undefined;
  const cookie = (req.cookies as Record<string, unknown> | undefined)?.[CONSOLE_ACCESS_COOKIE];
  return typeof cookie === 'string' && cookie ? cookie : undefined;
}

/**
 * Guards the Doqto team's routes. The team signs in to the same console as everyone else, so the
 * token is an ordinary console token; what makes the difference is the account's `admin` role,
 * which is checked in the database on every request. Removing the role takes effect at once rather
 * than when the token expires, and a provider's token never passes.
 */
@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @Optional()
    @InjectModel(PharmacyPlatformConfig.name)
    private readonly config?: Model<PharmacyPlatformConfig>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PlatformRequest>();
    const presented = token(req);
    if (!presented) throw AppException.unauthenticated();
    let sub: string;
    try {
      const claims = await this.jwt.verifyAsync<{ sub?: unknown }>(presented, {
        algorithms: ['HS256'],
        audience: CONSOLE_AUDIENCE,
      });
      if (typeof claims.sub !== 'string' || !Types.ObjectId.isValid(claims.sub))
        throw new Error('sub');
      sub = claims.sub;
    } catch {
      throw AppException.unauthenticated('Your session has expired. Please sign in again.');
    }
    const account = await this.accounts
      .findById(sub, {
        name: 1,
        status: 1,
        platformRole: 1,
        platformRoles: 1,
        platformScope: 1,
        totpConfirmedAt: 1,
        lastPlatformRequestAt: 1,
      })
      .exec();
    if (!account || account.status !== 'active') throw AppException.unauthenticated();
    const last = account.lastPlatformRequestAt ? new Date(account.lastPlatformRequestAt).getTime() : null;
    if (last != null && Date.now() - last > (await this.idleMs())) {
      throw AppException.unauthenticated('Your session has expired.');
    }
    // A signed-in provider is not an admin: say so plainly rather than pretend nobody is signed in.
    const roles = normalizePlatformRoles([
      ...(account.platformRole ? [account.platformRole] : []),
      ...(account.platformRoles ?? []),
    ]);
    const required = this.reflector.getAllAndOverride<PlatformPermission[] | undefined>(
      PLATFORM_PERMISSION_KEY,
      [ctx.getHandler(), ctx.getClass()],
    );
    const anyRole = this.reflector.getAllAndOverride<boolean | undefined>(PLATFORM_ANY_ROLE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (roles.length === 0) throw AppException.forbidden('This is for the Doqto team');
    const permissions = platformPermissionsFor(roles);
    if (required?.length) {
      if (!required.every((p) => permissions.includes(p)))
        throw AppException.forbidden('Not allowed for your role');
    } else if (!anyRole && !roles.includes('super_admin')) {
      throw AppException.forbidden('This is for the Doqto team');
    }
    const stored = account.platformScope;
    const scope = roles.includes('super_admin')
      ? { mode: 'all' as const, zoneIds: [] as string[], shopUnitIds: [] as string[] }
      : stored
        ? {
            mode: stored.mode,
            zoneIds: [...(stored.zoneIds ?? [])],
            shopUnitIds: [...(stored.shopUnitIds ?? [])],
          }
        : { mode: 'scoped' as const, zoneIds: [] as string[], shopUnitIds: [] as string[] };
    const skipTotp = this.reflector.getAllAndOverride<boolean | undefined>(PLATFORM_SKIP_TOTP_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (needsAuthenticator(roles) && !account.totpConfirmedAt && !skipTotp) {
      throw AppException.forbidden('Set up your authenticator to continue.');
    }
    req.platformUser = { id: sub, name: account.name, roles, permissions, scope };
    if (typeof this.accounts.updateOne === 'function') {
      const pending = this.accounts.updateOne(
        { _id: account._id },
        { $set: { lastPlatformRequestAt: new Date() } },
      );
      if (pending && typeof pending.exec === 'function') await pending.exec();
    }
    return true;
  }

  private async idleMs(): Promise<number> {
    const doc = this.config ? await this.config.findOne({ key: 'admin_security' }).exec() : null;
    const minutes = doc?.idleMinutes;
    const n = typeof minutes === 'number' && minutes >= 5 && minutes <= 240 ? minutes : 30;
    return n * 60_000;
  }
}

/** The signed-in team member on a route behind `PlatformAuthGuard`. */
export const CurrentPlatformUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): PlatformUser => {
    const user = ctx.switchToHttp().getRequest<PlatformRequest>().platformUser;
    if (!user) throw new Error('CurrentPlatformUser used without PlatformAuthGuard');
    return user;
  },
);
