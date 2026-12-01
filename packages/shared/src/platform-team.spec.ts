import {
  INVITE_TTL_DAYS,
  PlatformScopeSchema,
  TeamDisableSchema,
  TeamInviteRequestSchema,
  TeamListQuerySchema,
} from './platform-team';

const id = 'a'.repeat(24);

describe('platform team contract', () => {
  it('parses a scoped scope with a zone and a shop', () => {
    expect(
      PlatformScopeSchema.parse({ mode: 'scoped', zoneIds: [id], shopUnitIds: [id] }),
    ).toEqual({
      mode: 'scoped',
      zoneIds: [id],
      shopUnitIds: [id],
    });
  });

  it('rejects mode shops', () => {
    expect(
      PlatformScopeSchema.safeParse({ mode: 'shops', zoneIds: [], shopUnitIds: [] }).success,
    ).toBe(false);
  });

  it('rejects a repeated role', () => {
    expect(
      TeamInviteRequestSchema.safeParse({
        identifier: 'a@doqto.test',
        roles: ['verifier', 'verifier'],
        scope: { mode: 'scoped', zoneIds: [id], shopUnitIds: [] },
      }).success,
    ).toBe(false);
  });

  it('expires an invite after 7 days', () => {
    expect(INVITE_TTL_DAYS).toBe(7);
  });

  it('parses an empty disable and rejects both moves or an unknown field (TM-04)', () => {
    expect(TeamDisableSchema.parse({})).toEqual({});
    expect(TeamDisableSchema.safeParse({ release: true, reassignTo: id }).success).toBe(false);
    expect(TeamDisableSchema.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('parses team list filters and rejects an unknown key (TM-05)', () => {
    expect(TeamListQuerySchema.parse({})).toEqual({});
    expect(TeamListQuerySchema.parse({ permission: 'payments.read', role: 'finance', zoneId: id })).toEqual({
      permission: 'payments.read',
      role: 'finance',
      zoneId: id,
    });
    expect(TeamListQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
  });
});
