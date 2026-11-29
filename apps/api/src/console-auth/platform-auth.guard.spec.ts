import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { PlatformAuthGuard, type PlatformUser } from './platform-auth.guard';
import { PlatformMeController } from './platform-me.controller';
import { AnyPlatformRole, RequirePlatformPermission } from './platform-permission';

class Routes {
  plain() {}
  @RequirePlatformPermission('applications.decide')
  decide() {}
  @RequirePlatformPermission('applications.decide', 'reviews.moderate')
  both() {}
  @RequirePlatformPermission('orders.read')
  orders() {}
  @AnyPlatformRole()
  any() {}
}

const id = new Types.ObjectId().toString();

function setup(account: Record<string, unknown> | null, verify: 'ok' | 'fail' = 'ok') {
  const jwt = {
    verifyAsync: jest.fn(async () => {
      if (verify === 'fail') throw new Error('bad');
      return { sub: id };
    }),
  };
  const accounts = { findById: jest.fn(() => ({ exec: async () => account })) };
  const guard = new PlatformAuthGuard(jwt as never, new Reflector(), accounts as never);
  const run = async (
    route: keyof Routes,
    headers: Record<string, string> = { authorization: 'Bearer t' },
  ) => {
    const req: { headers: Record<string, string>; platformUser?: PlatformUser } = { headers };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => Routes.prototype[route],
      getClass: () => Routes,
    };
    const ok = await guard.canActivate(ctx as never);
    return { ok, user: req.platformUser };
  };
  return { run };
}

const acct = (extra: Record<string, unknown>) => ({ name: 'Ann', status: 'active', ...extra });

describe('PlatformAuthGuard', () => {
  it('legacy admin passes an undecorated route with all permissions', async () => {
    const { run } = setup(acct({ platformRole: 'admin' }));
    const { ok, user } = await run('plain');
    expect(ok).toBe(true);
    expect(user?.roles).toEqual(['super_admin']);
    expect(user?.permissions).toHaveLength(22);
    expect(user?.id).toBe(id);
  });

  it('super_admin in platformRoles passes an undecorated route', async () => {
    const { run } = setup(acct({ platformRoles: ['super_admin'] }));
    expect((await run('plain')).ok).toBe(true);
  });

  it('verifier-only is 403 on an undecorated route', async () => {
    const { run } = setup(acct({ platformRoles: ['verifier'] }));
    await expect(run('plain')).rejects.toMatchObject({ status: 403 });
  });

  it('passes a decorated route when the role has the permission', async () => {
    const { run } = setup(acct({ platformRoles: ['verifier'] }));
    expect((await run('decide')).ok).toBe(true);
  });

  it('403s a decorated route when the role lacks the permission', async () => {
    const { run } = setup(acct({ platformRoles: ['verifier'] }));
    await expect(run('orders')).rejects.toMatchObject({
      status: 403,
      message: 'Not allowed for your role',
    });
  });

  it('unions permissions across roles', async () => {
    const { run } = setup(acct({ platformRoles: ['verifier', 'moderator'] }));
    expect((await run('both')).ok).toBe(true);
  });

  it('requires ALL listed permissions', async () => {
    const { run } = setup(acct({ platformRoles: ['verifier'] }));
    await expect(run('both')).rejects.toMatchObject({ status: 403 });
  });

  it('AnyPlatformRole passes a delivery-only account', async () => {
    const { run } = setup(acct({ platformRoles: ['delivery'] }));
    expect((await run('any')).ok).toBe(true);
  });

  it('403s an account with no roles, even on AnyPlatformRole', async () => {
    const { run } = setup(acct({}));
    await expect(run('any')).rejects.toMatchObject({ status: 403 });
  });

  it('401s an inactive account', async () => {
    const { run } = setup(acct({ status: 'disabled', platformRole: 'admin' }));
    await expect(run('plain')).rejects.toMatchObject({ status: 401 });
  });

  it('401s a missing account', async () => {
    const { run } = setup(null);
    await expect(run('plain')).rejects.toMatchObject({ status: 401 });
  });

  it('401s a missing token', async () => {
    const { run } = setup(acct({ platformRole: 'admin' }));
    await expect(run('plain', {})).rejects.toMatchObject({ status: 401 });
  });

  it('401s an invalid token', async () => {
    const { run } = setup(acct({ platformRole: 'admin' }), 'fail');
    await expect(run('plain')).rejects.toMatchObject({ status: 401 });
  });
});

describe('PlatformMeController', () => {
  const ctrl = new PlatformMeController();
  it('returns id, name, roles and permissions', () => {
    expect(
      ctrl.me({ id: 'a', name: 'Ann', roles: ['analyst'], permissions: ['reports.totals'] }),
    ).toEqual({ id: 'a', name: 'Ann', roles: ['analyst'], permissions: ['reports.totals'] });
  });
  it('defaults roles and permissions to []', () => {
    expect(ctrl.me({ id: 'a', name: 'Ann' })).toEqual({
      id: 'a',
      name: 'Ann',
      roles: [],
      permissions: [],
    });
  });
});
