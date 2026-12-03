import { platformPermissionsFor, type PlatformPermission } from '@doqto/shared';
import {
  Banknote,
  Bell,
  Building2,
  CalendarCheck,
  FlaskConical,
  Inbox,
  IndianRupee,
  LayoutDashboard,
  MapPin,
  Package,
  MessageSquareWarning,
  Pill,
  ScrollText,
  Settings,
  Star,
  Truck,
  Wallet,
  Stethoscope,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';

export type AreaKey =
  | 'dashboard'
  | 'requests'
  | 'profileChanges'
  | 'doctors'
  | 'clinics'
  | 'labs'
  | 'pharmacies'
  | 'zones'
  | 'dispatch'
  | 'myDeliveries'
  | 'pharmacyOrders'
  | 'pharmacySettlements'
  | 'pharmacyDeliveryFees'
  | 'pharmacyCash'
  | 'labFees'
  | 'labSettlements'
  | 'pharmacyDisputes'
  | 'bookings'
  | 'labBookings'
  | 'labProblems'
  | 'labNumbers'
  | 'reviews'
  | 'payments'
  | 'notifications'
  | 'audit'
  | 'settings'
  | 'team';

export interface AreaItem {
  key: AreaKey;
  href: string;
  icon: LucideIcon;
  permission: PlatformPermission;
  /** Roadmap phase in docs/plans/console-and-partner-platform-plan.md that builds this screen. */
  phase: string;
}

export const productName = 'Doqto Admin';
export const environmentTag: string | undefined = 'ADMIN';
export const tone: 'console' | 'admin' = 'admin';
/** Every path of the admin area starts with this prefix. */
export const basePath = '/admin';

export const providerKinds = ['doctors', 'clinics', 'labs', 'pharmacies'] as const;
export type ProviderKind = (typeof providerKinds)[number];

export function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && (providerKinds as readonly string[]).includes(value);
}

export const groups: { labelKey: `groups.${string}`; items: AreaItem[] }[] = [
  {
    labelKey: 'groups.overview',
    items: [
      { key: 'dashboard', href: '/admin', icon: LayoutDashboard, permission: 'reports.totals', phase: '2D' },
      { key: 'team', href: '/admin/team', icon: Users, permission: 'team.manage', phase: '2' },
      { key: 'requests', href: '/admin/requests', icon: Inbox, permission: 'applications.read', phase: '2B+' },
      { key: 'profileChanges', href: '/admin/profile-changes', icon: UserCog, permission: 'profilechanges.decide', phase: '2B+' },
    ],
  },
  {
    labelKey: 'groups.providers',
    items: [
      { key: 'doctors', href: '/admin/doctors', icon: Stethoscope, permission: 'providers.read', phase: '2D' },
      { key: 'clinics', href: '/admin/clinics', icon: Building2, permission: 'providers.read', phase: '2D' },
      { key: 'labs', href: '/admin/labs', icon: FlaskConical, permission: 'providers.read', phase: '3A' },
      { key: 'pharmacies', href: '/admin/pharmacies', icon: Pill, permission: 'providers.read', phase: '3B' },
      { key: 'zones', href: '/admin/zones', icon: MapPin, permission: 'zones.manage', phase: '5' },
    ],
  },
  {
    labelKey: 'groups.marketplace',
    items: [
      { key: 'bookings', href: '/admin/bookings', icon: CalendarCheck, permission: 'orders.read', phase: '2D' },
      { key: 'labBookings', href: '/admin/lab-bookings', icon: FlaskConical, permission: 'orders.read', phase: '4' },
      { key: 'labProblems', href: '/admin/lab-problems', icon: MessageSquareWarning, permission: 'disputes.resolve', phase: '4' },
      { key: 'labNumbers', href: '/admin/lab-numbers', icon: FlaskConical, permission: 'reports.totals', phase: '4' },
      { key: 'reviews', href: '/admin/reviews', icon: Star, permission: 'reviews.moderate', phase: '2D' },
      { key: 'pharmacyOrders', href: '/admin/pharmacy-orders', icon: Truck, permission: 'orders.read', phase: '4' },
      { key: 'dispatch', href: '/admin/dispatch', icon: Truck, permission: 'orders.assign', phase: '3' },
      { key: 'myDeliveries', href: '/admin/my-deliveries', icon: Package, permission: 'orders.deliver', phase: '4' },
      {
        key: 'pharmacyDisputes',
        href: '/admin/pharmacy-disputes',
        icon: MessageSquareWarning,
        permission: 'disputes.resolve',
        phase: '4',
      },
    ],
  },
  {
    labelKey: 'groups.money',
    items: [
      { key: 'payments', href: '/admin/payments', icon: IndianRupee, permission: 'payments.read', phase: '2E' },
      { key: 'pharmacySettlements', href: '/admin/pharmacy-settlements', icon: Wallet, permission: 'settlements.manage', phase: '4' },
      { key: 'labFees', href: '/admin/lab-fees', icon: FlaskConical, permission: 'fees.manage', phase: '8A' },
      { key: 'labSettlements', href: '/admin/lab-settlements', icon: Wallet, permission: 'settlements.manage', phase: '8A' },
      { key: 'pharmacyCash', href: '/admin/pharmacy-cash', icon: Banknote, permission: 'cash.manage', phase: '4' },
      {
        key: 'pharmacyDeliveryFees',
        href: '/admin/pharmacy-delivery-fees',
        icon: Truck,
        permission: 'fees.manage',
        phase: '4',
      },
    ],
  },
  {
    labelKey: 'groups.operations',
    items: [
      { key: 'notifications', href: '/admin/notifications', icon: Bell, permission: 'settings.manage', phase: '2D' },
      { key: 'audit', href: '/admin/audit', icon: ScrollText, permission: 'audit.read', phase: '2D' },
      { key: 'settings', href: '/admin/settings', icon: Settings, permission: 'settings.manage', phase: '2D' },
    ],
  },
];

export const areas: AreaItem[] = groups.flatMap((g) => g.items);

/** The admin page for this path. `/admin` matches only the dashboard, and the longest href wins. */
export function areaForPath(pathname: string): AreaItem | undefined {
  let best: AreaItem | undefined;
  for (const item of areas) {
    const hit =
      item.href === '/admin'
        ? pathname === '/admin'
        : pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (hit && (!best || item.href.length > best.href.length)) best = item;
  }
  return best;
}

/** Whether these roles include the permission the page requires. */
export function canOpenArea(item: AreaItem, roles: readonly string[]): boolean {
  return platformPermissionsFor(roles).includes(item.permission);
}
