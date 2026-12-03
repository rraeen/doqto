import { type INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer, Reflector } from '@nestjs/core';
import request from 'supertest';
import { IS_PUBLIC_KEY } from '../src/common/http/public';
import { createTestApp } from './app';

/**
 * Exactly these routes may be reached without a token (RD BE-04 blocker). A new `@Public()`
 * route fails this test until it is added here on purpose.
 */
const PUBLIC_ROUTES = [
  'GET /health',
  'POST /auth/otp/request',
  'POST /auth/otp/verify',
  'POST /auth/refresh',
  'POST /auth/logout',
  // Provider (console) sign-in has its own guard; /me behind it checks a console token itself.
  'POST /console/auth/register',
  'POST /console/auth/resend',
  'POST /console/auth/verify',
  'POST /console/auth/login',
  'POST /console/auth/forgot-password',
  'POST /console/auth/reset-password',
  'POST /console/auth/refresh',
  'POST /console/auth/logout',
  'GET /console/auth/me',
  'GET /console/workspaces',
  'POST /console/applications',
  // Demo-only seed; still behind the console guard.
  'POST /console/dev/seed-services',
  // The Doqto team's review of applications: its own guard (console token plus the admin role).
  'GET /platform/applications',
  'GET /platform/applications/:id',
  'POST /platform/applications/:id/decision',
  'DELETE /platform/applications/:id',
  // Reports, team, and zones use the platform guard, not the patient access token.
  // Invite preview and accept are for someone who has no session yet.
  'GET /platform/reports/totals',
  'GET /platform/reports/zones',
  'GET /platform/reports/providers',
  'GET /platform/reports/labs',
  'GET /platform/team',
  'POST /platform/team/:id/disable',
  'PUT /platform/team/:id',
  'POST /platform/team/invites',
  'POST /platform/team/invites/:id',
  'DELETE /platform/team/invites/:id',
  'GET /platform/team/invites/preview',
  'POST /platform/team/invites/accept',
  'POST /platform/team/:id/totp/reset',
  // Authenticator setup is allowed before the code is confirmed. The rest of platform
  // security still requires a platform token and its permission.
  'POST /platform/me/totp/setup',
  'POST /platform/me/totp/confirm',
  'GET /platform/audit/views',
  // Lab report views, lab actions, lab bookings and partner fees: platform guard plus a permission.
  'GET /platform/audit/report-views',
  'GET /platform/audit/lab',
  'GET /platform/lab-bookings',
  'GET /platform/lab-bookings/:id',
  'GET /platform/lab-fees',
  'GET /platform/lab-fees/:unitId',
  'PUT /platform/lab-fees/:unitId',
  'POST /platform/lab-fees/:unitId/months/:month/pay',
  // Lab settlements and commission (LB-37): platform guard plus a permission.
  'GET /platform/lab-settlements',
  'GET /platform/lab-settlements/labs',
  'GET /platform/lab-settlements/export',
  'POST /platform/lab-settlements/generate',
  'POST /platform/lab-settlements/generate-all',
  'GET /platform/lab-settlements/:id',
  'POST /platform/lab-settlements/:id/pay',
  'GET /platform/lab-commissions/:unitId',
  'PUT /platform/lab-commissions/:unitId',
  'GET /platform/notifications/summary',
  'GET /platform/notifications',
  'POST /platform/notifications/:id/retry',
  'GET /platform/bookings',
  'GET /platform/bookings/:id',
  'POST /platform/bookings/:id/cancel',
  'GET /platform/payments',
  'GET /platform/payments/:id',
  'POST /platform/payments/:id/retry-refund',
  'GET /platform/clinics',
  'GET /platform/clinics/:id',
  'POST /platform/clinics/:id/suspend',
  'POST /platform/clinics/:id/restore',
  'GET /platform/doctors',
  'GET /platform/doctors/:id',
  'POST /platform/doctors/:id/suspend',
  'POST /platform/doctors/:id/restore',
  // Patient support contact (AD-06) is public; platform settings need a platform token.
  'GET /support-contact',
  'GET /platform/settings',
  'PUT /platform/settings',
  'GET /platform/security-settings',
  'PUT /platform/security-settings',
  'GET /platform/labs',
  'GET /platform/labs/:unitId',
  'POST /platform/labs/:unitId/hide',
  'POST /platform/labs/:unitId/unhide',
  'POST /platform/labs/:unitId/tests/:testId/hide',
  'POST /platform/labs/:unitId/tests/:testId/unhide',
  'GET /console/workspaces/:unitId/lab/visibility',
  'GET /platform/zones',
  'GET /platform/zones/unassigned',
  'PUT /platform/zones/shops/:unitId',
  'POST /platform/zones',
  'PUT /platform/zones/:id',
  'DELETE /platform/zones/:id',
  'GET /console/workspaces/:id',
  'DELETE /console/workspaces/:id',
  'POST /console/auth/change-password',
  'GET /console/workspaces/:unitId/staff',
  'POST /console/workspaces/:unitId/staff',
  'PATCH /console/workspaces/:unitId/staff/:accountId',
  'POST /console/workspaces/:unitId/staff/:accountId/reset-password',
  'DELETE /console/workspaces/:unitId/staff/:accountId',
  'GET /labs',
  // Anonymous price comparison across listed labs and their visible tests.
  'GET /labs/compare',
  'GET /labs/:slug',
  'GET /facilities',
  'GET /facilities/:slug',
  'GET /search',
  'GET /console/workspaces/:unitId/lab/catalogue',
  'POST /console/workspaces/:unitId/lab/categories',
  'POST /console/workspaces/:unitId/lab/tests',
  'PATCH /console/workspaces/:unitId/lab/tests/:testId',
  'GET /console/workspaces/:unitId/lab/bookings',
  'GET /console/workspaces/:unitId/lab/problems',
  'GET /platform/lab-problems',
  'GET /platform/lab-problems/:id',
  'POST /platform/lab-problems/:id/resolve',
  'GET /console/workspaces/:unitId/lab/collectors',
  'POST /console/workspaces/:unitId/lab/bookings/:bookingId/decision',
  'POST /console/workspaces/:unitId/lab/bookings/:bookingId/progress',
  'PUT /console/workspaces/:unitId/lab/bookings/:bookingId/assignee',
  'PUT /console/workspaces/:unitId/lab/bookings/:bookingId/report',
  'GET /console/workspaces/:unitId/lab/bookings/:bookingId/report',
  'PUT /console/workspaces/:unitId/lab/bookings/:bookingId/payment',
  // Lab settings and the lab's own fee status: console guard, owner only.
  'GET /console/workspaces/:unitId/lab/fee',
  'GET /console/workspaces/:unitId/lab/settlements',
  'GET /console/workspaces/:unitId/lab/settlements/:id',
  // Lab revenue (owner) and invoices (owner or bookings), LB-38.
  'GET /console/workspaces/:unitId/lab/revenue',
  'GET /console/workspaces/:unitId/lab/bookings/:bookingId/invoice',
  'GET /console/workspaces/:unitId/lab/settings',
  'PUT /console/workspaces/:unitId/lab/settings',
  'PUT /console/workspaces/:unitId/lab/photo',
  'POST /console/workspaces/:unitId/lab/review',
  'PUT /console/workspaces/:unitId/lab/hours',
  'PUT /console/workspaces/:unitId/lab/collection',
  'PUT /console/workspaces/:unitId/lab/pause',
  'PUT /console/workspaces/:unitId/lab/emails',
  'GET /console/workspaces/:id/schedule',
  'PUT /console/workspaces/:id/schedule',
  'GET /console/workspaces/:id/profile',
  'PUT /console/workspaces/:id/profile',
  'PUT /console/workspaces/:id/profile/photo',
  'DELETE /console/workspaces/:id/profile',
  'GET /console/workspaces/:id/places',
  'GET /console/workspaces/:id/affiliations',
  'GET /console/workspaces/:id/affiliations/candidates',
  'POST /console/workspaces/:id/affiliations',
  'POST /console/workspaces/:id/affiliations/:affiliationId/respond',
  'POST /console/workspaces/:id/affiliations/:affiliationId/end',
  'PATCH /console/workspaces/:id/affiliations/:affiliationId',
  'GET /platform/profile-changes',
  'GET /platform/profile-changes/:id',
  'POST /platform/profile-changes/:id/decision',
  'GET /platform/reviews',
  'POST /platform/reviews/:id/approve',
  'POST /platform/reviews/:id/reject',
  'GET /console/workspaces/:id/reviews',
  'PUT /console/workspaces/:id/reviews/:reviewId/reply',
  'GET /console/workspaces/:unitId/appointments',
  'GET /console/workspaces/:unitId/appointments/waiting',
  'GET /console/workspaces/:unitId/appointments/upcoming',
  'POST /console/workspaces/:unitId/appointments/:id/confirm',
  'POST /console/workspaces/:unitId/appointments',
  'GET /console/workspaces/:unitId/chats',
  'GET /console/workspaces/:unitId/chats/:appointmentId',
  'POST /console/workspaces/:unitId/chats/:appointmentId',
  'POST /console/workspaces/:unitId/queue/check-in',
  'POST /console/workspaces/:unitId/queue/next',
  'POST /console/workspaces/:unitId/queue/:appointmentId/send-otp',
  'POST /console/workspaces/:unitId/queue/:appointmentId/no-show',
  'POST /console/workspaces/:unitId/queue/:appointmentId/move',
  'PUT /console/workspaces/:unitId/status',
  'GET /doctors',
  'GET /doctors/:slug',
  'GET /doctors/:id/status',
  'GET /doctors/:id/reviews',
  'GET /transparency',
  // Shop and platform pharmacy routes use the console or platform guard.
  // The public catalogue is open, the same way the doctor directory is.
  'POST /console/workspaces/:unitId/pharmacy/shop/dev/seed-stock',
  'GET /console/workspaces/:unitId/pharmacy/shop',
  'PUT /console/workspaces/:unitId/pharmacy/shop',
  'PUT /console/workspaces/:unitId/pharmacy/shop/open',
  'GET /console/workspaces/:unitId/pharmacy/categories',
  'POST /console/workspaces/:unitId/pharmacy/categories',
  'PUT /console/workspaces/:unitId/pharmacy/categories/order',
  'PATCH /console/workspaces/:unitId/pharmacy/categories/:categoryId',
  'DELETE /console/workspaces/:unitId/pharmacy/categories/:categoryId',
  'GET /console/workspaces/:unitId/pharmacy/products/import/template',
  'POST /console/workspaces/:unitId/pharmacy/products/import',
  'GET /console/workspaces/:unitId/pharmacy/products',
  'POST /console/workspaces/:unitId/pharmacy/products',
  'GET /console/workspaces/:unitId/pharmacy/products/:productId',
  'PATCH /console/workspaces/:unitId/pharmacy/products/:productId',
  'DELETE /console/workspaces/:unitId/pharmacy/products/:productId',
  'POST /console/workspaces/:unitId/pharmacy/products/:productId/images',
  'DELETE /console/workspaces/:unitId/pharmacy/products/:productId/images/:index',
  'POST /console/workspaces/:unitId/pharmacy/products/:productId/stock',
  'GET /console/workspaces/:unitId/pharmacy/products/:productId/stock-movements',
  'GET /pharmacies',
  'GET /pharmacies/:slug',
  'GET /pharmacies/:slug/products',
  'GET /pharmacy-products/:id',
  'GET /platform/pharmacy-delivery-fees',
  'PUT /platform/pharmacy-delivery-fees',
  'GET /console/workspaces/:unitId/pharmacy/revenue',
  'GET /console/workspaces/:unitId/pharmacy/orders',
  'GET /console/workspaces/:unitId/pharmacy/orders/:orderId',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/accept',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/reject',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/pack',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/dispatch',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/ready',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/picked-up',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/cancel',
  'GET /console/workspaces/:unitId/pharmacy/alerts',
  'GET /platform/pharmacy-settlements',
  'GET /platform/pharmacy-settlements/export',
  'POST /platform/pharmacy-settlements/generate',
  'POST /platform/pharmacy-settlements/generate-all',
  'GET /platform/pharmacy-settlements/:id',
  'POST /platform/pharmacy-settlements/:id/pay',
  'GET /console/workspaces/:unitId/pharmacy/settlements',
  'GET /console/workspaces/:unitId/pharmacy/settlements/:id',
  'GET /console/workspaces/:unitId/pharmacy/settlements/:id/export',
  'GET /console/workspaces/:unitId/pharmacy/orders/:orderId/invoice',
  'GET /console/workspaces/:unitId/pharmacy/gst-export',
  'GET /platform/pharmacy-orders',
  'GET /platform/pharmacy-orders/queue',
  'GET /platform/pharmacy-orders/riders',
  'GET /platform/pharmacy-orders/mine',
  'GET /platform/pharmacy-orders/my-day',
  'GET /platform/pharmacy-orders/dispatch-settings',
  'POST /platform/pharmacy-orders/dispatch-settings',
  'POST /platform/pharmacy-orders/assignments',
  'POST /platform/pharmacy-orders/assignments/release',
  'POST /platform/pharmacy-orders/claim',
  'GET /platform/pharmacy-orders/:id',
  'POST /platform/pharmacy-orders/:id/out-for-delivery',
  'POST /platform/pharmacy-orders/:id/deliver',
  'POST /platform/pharmacy-orders/:id/unlock-otp',
  'POST /platform/pharmacy-orders/:id/cod-refund',
  'POST /platform/pharmacy-orders/:id/fail',
  'POST /platform/pharmacy-orders/:id/cancel',
  'GET /platform/pharmacy-cash',
  'POST /platform/pharmacy-cash/deposits',
  'POST /platform/pharmacy-cash/close',
  'POST /console/workspaces/:unitId/pharmacy/orders/:orderId/unavailable',
  'GET /platform/pharmacy-disputes',
  'GET /platform/pharmacy-disputes/:id',
  'POST /platform/pharmacy-disputes/:id/resolve',
  'GET /platform/pharmacies',
  'GET /platform/pharmacies/:unitId',
  'GET /platform/pharmacies/:unitId/products',
  'POST /platform/pharmacies/:unitId/products/:productId/hide',
  'DELETE /platform/pharmacies/:unitId/products/:productId/hide',
  'GET /platform/pharmacies/:unitId/commission-history',
  'PUT /platform/pharmacies/:unitId/commission',
  'POST /platform/pharmacies/:unitId/suspend',
  'POST /platform/pharmacies/:unitId/reinstate',
  'POST /webhooks/payments',
  'POST /webhooks/razorpay',
  // Meta WhatsApp: GET answers the verify-token handshake, POST checks the HMAC signature.
  'GET /webhooks/whatsapp',
  'POST /webhooks/whatsapp',
  'GET /demo-storage/public/*key',
  'GET /demo-storage/private/*key',
];
type Route = { route: string; isPublic: boolean };

function listRoutes(app: INestApplication): Route[] {
  const reflector = app.get(Reflector);
  const routes: Route[] = [];
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const cls = wrapper.metatype as (new (...args: never[]) => object) | null;
      if (!cls) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, cls) ?? '');
      const proto = cls.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const sub: unknown = Reflect.getMetadata(PATH_METADATA, handler);
        if (sub === undefined) continue;
        const method =
          RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
        for (const p of Array.isArray(sub) ? (sub as string[]) : [String(sub)]) {
          const path = `/${[base, p].join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
          const isPublic =
            reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, cls]) === true;
          routes.push({ route: `${method} ${path}`, isPublic });
        }
      }
    }
  }
  return routes;
}

describe('public route allowlist', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(() => app.close());

  it('lets an invitee set a name and password without a session', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/platform/team/invites/accept')
      .send({ token: 'a'.repeat(32), name: 'Asha Rao', password: 'Correct1horse' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('only the allowlisted routes skip the auth guard', () => {
    const routes = listRoutes(app);
    expect(routes.length).toBeGreaterThan(20);
    const unexpected = routes.filter((r) => r.isPublic && !PUBLIC_ROUTES.includes(r.route));
    expect(unexpected.map((r) => r.route)).toEqual([]);
    const missing = PUBLIC_ROUTES.filter((r) => !routes.some((x) => x.route === r && x.isPublic));
    expect(missing).toEqual([]);
  });
});
