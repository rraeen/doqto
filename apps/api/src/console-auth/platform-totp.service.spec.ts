import { Types } from 'mongoose';
import type { PlatformUser } from './platform-auth.guard';
import { base32Decode, hashRecovery, totpCode } from './platform-totp';
import { PlatformTotpService } from './platform-totp.service';

const actorId = new Types.ObjectId().toHexString();
const otherId = new Types.ObjectId().toHexString();

function memory() {
  const accounts: Record<string, any>[] = [];
  const audits: Record<string, unknown>[] = [];
  const exec = <T>(value: T) => ({ exec: async () => value });
  const model = {
    findById: (id: unknown) => exec(accounts.find((a) => String(a._id) === String(id)) ?? null),
    updateOne: (filter: { _id: unknown }, update: { $set?: Record<string, unknown>; $unset?: Record<string, string> }) => {
      const row = accounts.find((a) => String(a._id) === String(filter._id));
      if (row && update.$set) Object.assign(row, update.$set);
      if (row && update.$unset) for (const key of Object.keys(update.$unset)) delete row[key];
      return exec({ modifiedCount: row ? 1 : 0 });
    },
    findOneAndUpdate: (filter: { _id: unknown; totpRecoveryHashes?: string }, update: { $pull?: { totpRecoveryHashes: string } }) => {
      const row = accounts.find((a) => String(a._id) === String(filter._id));
      const hashes = (row?.totpRecoveryHashes as string[]) ?? [];
      if (!row || !filter.totpRecoveryHashes || !hashes.includes(filter.totpRecoveryHashes)) return exec(null);
      row.totpRecoveryHashes = hashes.filter((h) => h !== update.$pull?.totpRecoveryHashes);
      return exec(row);
    },
  };
  const service = new PlatformTotpService(model as never, {
    record: async (row: Record<string, unknown>) => void audits.push(row),
  } as never);
  return { accounts, audits, service };
}

describe('authenticator (SC-01)', () => {
  it('matches the RFC 6238 SHA1 vector', () => {
    const secret = Buffer.from('12345678901234567890', 'ascii');
    expect(totpCode(secret, 59_000)).toBe('287082');
  });

  it('returns recovery codes once, and a used code cannot be reused', async () => {
    const t = memory();
    const account = {
      _id: new Types.ObjectId(actorId),
      name: 'Asha Rao',
      platformRoles: ['super_admin'],
    };
    t.accounts.push(account);
    const user: PlatformUser = { id: actorId, name: 'Asha Rao', roles: ['super_admin'] };
    const setup = await t.service.setup(user);
    expect(setup.recoveryCodes).toHaveLength(8);
    expect(setup.otpauthUrl).toContain(setup.secret);
    const code = totpCode(base32Decode(setup.secret), Date.now());
    await t.service.confirm(user, { code });
    await expect(t.service.setup(user)).rejects.toMatchObject({ status: 409 });
    await expect(t.service.assertForLogin(account, undefined)).rejects.toMatchObject({
      status: 401,
      code: 'TOTP_REQUIRED',
    });
    await t.service.assertForLogin(account, setup.recoveryCodes[0]);
    await expect(t.service.assertForLogin(account, setup.recoveryCodes[0])).rejects.toMatchObject({
      code: 'TOTP_REQUIRED',
    });
    expect(hashRecovery(setup.recoveryCodes[0]!)).not.toBe(hashRecovery(setup.recoveryCodes[1]!));
  });

  it('refuses a reset from anyone who is not a different super admin', async () => {
    const t = memory();
    t.accounts.push({ _id: new Types.ObjectId(otherId), name: 'Fiona', totpConfirmedAt: new Date() });
    const finance: PlatformUser = { id: actorId, name: 'Fiona', roles: ['finance'] };
    await expect(t.service.reset(finance, otherId)).rejects.toMatchObject({ status: 403 });
    const self: PlatformUser = { id: otherId, name: 'Asha', roles: ['super_admin'] };
    await expect(t.service.reset(self, otherId)).rejects.toMatchObject({ status: 409 });
    const other: PlatformUser = { id: actorId, name: 'Asha', roles: ['super_admin'] };
    await t.service.reset(other, otherId);
    expect(t.audits[0]).toMatchObject({ action: 'team.totp.reset' });
    expect(t.accounts[0]!.totpConfirmedAt).toBeUndefined();
  });
});
