import { normalizePlatformRoles, TotpConfirmRequestSchema, type TotpSetup } from '@doqto/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { Account, type AccountDocument } from './account.schema';
import type { PlatformUser } from './platform-auth.guard';
import {
  base32Decode,
  hashRecovery,
  needsAuthenticator,
  newRecoveryCode,
  newTotpSecret,
  otpauthUrl,
  totpMatches,
} from './platform-totp';

function totpRequired(): AppException {
  return new AppException(
    HttpStatus.UNAUTHORIZED,
    'TOTP_REQUIRED',
    'Enter the code from your authenticator.',
  );
}

interface TotpAccount {
  _id: Types.ObjectId;
  platformRole?: string;
  platformRoles?: string[];
  totpConfirmedAt?: Date;
  totpSecret?: string;
  totpRecoveryHashes?: string[];
}

function rolesOf(account: { platformRole?: string; platformRoles?: string[] }): string[] {
  return normalizePlatformRoles([
    ...(account.platformRole ? [account.platformRole] : []),
    ...(account.platformRoles ?? []),
  ]);
}

/** Authenticator codes for super admin and finance. Recovery codes are stored hashed. */
@Injectable()
export class PlatformTotpService {
  constructor(
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    private readonly audit: AuditService,
  ) {}

  private assertEnrols(user: PlatformUser): void {
    if (!needsAuthenticator(user.roles ?? [])) {
      throw AppException.forbidden('Only super admin and finance use an authenticator');
    }
  }

  /** Starts setup. Codes are returned once; calling again before confirm replaces them. */
  async setup(user: PlatformUser): Promise<TotpSetup> {
    this.assertEnrols(user);
    const account = await this.accounts.findById(user.id).exec();
    if (!account) throw AppException.unauthenticated();
    if (account.totpConfirmedAt) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'An authenticator is already set up. Another super admin can reset it.',
      );
    }
    const secret = newTotpSecret();
    const recoveryCodes = Array.from({ length: 8 }, () => newRecoveryCode());
    await this.accounts
      .updateOne(
        { _id: account._id },
        {
          $set: { totpSecret: secret, totpRecoveryHashes: recoveryCodes.map(hashRecovery) },
          $unset: { totpConfirmedAt: '' },
        },
      )
      .exec();
    return { otpauthUrl: otpauthUrl(account.name, secret), secret, recoveryCodes };
  }

  async confirm(user: PlatformUser, body: unknown): Promise<{ totpEnabled: true }> {
    this.assertEnrols(user);
    const req = zodCheck(TotpConfirmRequestSchema, body);
    const account = await this.accounts.findById(user.id).exec();
    if (!account?.totpSecret) throw totpRequired();
    if (account.totpConfirmedAt) return { totpEnabled: true };
    if (!totpMatches(base32Decode(account.totpSecret), req.code, Date.now())) throw totpRequired();
    await this.accounts.updateOne({ _id: account._id }, { $set: { totpConfirmedAt: new Date() } }).exec();
    return { totpEnabled: true };
  }

  /**
   * After the password check. Accounts that have not finished setup may still sign in, so they
   * can open the setup page. A confirmed authenticator with no matching code is refused.
   */
  async assertForLogin(account: AccountDocument | TotpAccount, code: string | undefined): Promise<void> {
    if (!needsAuthenticator(rolesOf(account)) || !account.totpConfirmedAt || !account.totpSecret) return;
    const presented = code?.trim() ?? '';
    if (!presented) throw totpRequired();
    const hash = hashRecovery(presented);
    if ((account.totpRecoveryHashes ?? []).includes(hash)) {
      const spent = await this.accounts
        .findOneAndUpdate({ _id: account._id, totpRecoveryHashes: hash }, { $pull: { totpRecoveryHashes: hash } })
        .exec();
      if (!spent) throw totpRequired();
      return;
    }
    if (!totpMatches(base32Decode(account.totpSecret), presented, Date.now())) throw totpRequired();
  }

  /** Another super admin clears the authenticator. The person sets it up again at the next sign-in. */
  async reset(actor: PlatformUser, targetId: string): Promise<{ reset: true }> {
    if (!actor.roles?.includes('super_admin')) throw AppException.forbidden('Not allowed for your role');
    if (!Types.ObjectId.isValid(targetId)) throw AppException.notFound('Team member not found');
    if (actor.id === targetId) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'Another super admin has to reset your authenticator.',
      );
    }
    const target = await this.accounts.findById(targetId).exec();
    if (!target) throw AppException.notFound('Team member not found');
    await this.accounts
      .updateOne(
        { _id: target._id },
        { $unset: { totpSecret: '', totpRecoveryHashes: '', totpConfirmedAt: '' } },
      )
      .exec();
    await this.audit.record({
      actorUserId: actor.id,
      action: 'team.totp.reset',
      entity: 'account',
      entityId: target._id,
      before: { totpEnabled: Boolean(target.totpConfirmedAt) },
      after: { totpEnabled: false },
    });
    return { reset: true };
  }
}
