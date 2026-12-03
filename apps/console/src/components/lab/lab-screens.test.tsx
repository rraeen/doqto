import type { LabConsoleBooking, LabSettings } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowedAreas } from '@/lib/app-config';
import { LabBookingsScreen } from './lab-bookings-screen';
import { LabCatalogueScreen } from './lab-catalogue-screen';
import { LabCollectionScreen } from './lab-collection-screen';
import { LabDashboard } from './lab-dashboard';
import { LabOperationsScreen, LabProfileScreen } from './lab-place-screen';
import { LabReportsScreen } from './lab-reports-screen';

const unitId = 'b'.repeat(24);
const testId = 'c'.repeat(24);

const member = vi.hoisted(() => ({
  role: 'owner' as 'owner' | 'staff',
  permissions: [] as string[],
}));

const api = vi.hoisted(() => ({
  getLabBookings: vi.fn(),
  decideLabBooking: vi.fn(),
  progressLabBooking: vi.fn(),
  getLabCatalogue: vi.fn(),
  createLabCategory: vi.fn(),
  createLabTest: vi.fn(),
  updateLabTest: vi.fn(),
  getLabCollectors: vi.fn(),
  assignLabCollector: vi.fn(),
  getLabSettings: vi.fn(),
  saveLabPublic: vi.fn(),
  uploadLabPhoto: vi.fn(),
  submitLabReview: vi.fn(),
  saveLabHours: vi.fn(),
  saveLabCollection: vi.fn(),
  saveLabPause: vi.fn(),
  saveLabEmails: vi.fn(),
  uploadLabReport: vi.fn(),
  openLabReport: vi.fn(),
  labBookingsKey: (id: string) => ['console', 'lab', 'bookings', id] as const,
  labCatalogueKey: (id: string) => ['console', 'lab', 'catalogue', id] as const,
  labSettingsKey: (id: string) => ['console', 'lab', 'settings', id] as const,
  labCollectorsKey: (id: string) => ['console', 'lab', 'collectors', id] as const,
}));

vi.mock('@/lib/lab-api', () => api);
vi.mock('@/lib/auth', () => ({
  meKey: ['me'],
  getMe: async () => ({
    workspaces: [
      {
        id: unitId,
        organizationId: 'a'.repeat(24),
        kind: 'lab',
        name: 'City Lab',
        status: 'verified',
        role: member.role,
        permissions: member.permissions,
        reviewNote: null,
      },
    ],
  }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { translate } = vi.hoisted(() => {
  const text: Record<string, string> = {
    'common.loading': 'Loading…',
    'common.somethingWrong': 'Something went wrong.',
    'areas.dashboard.title': 'Dashboard',
    'areas.dashboard.description': 'Today',
    'areas.labBookings.title': 'Bookings',
    'areas.catalogue.title': 'Catalogue',
    'areas.collection.title': 'Collection',
    'areas.reports.title': 'Reports',
    'lab.refresh': 'Refresh',
    'lab.dash.requests': 'New requests',
    'lab.dash.toCollect': 'Samples to collect',
    'lab.dash.processing': 'In processing',
    'lab.dash.ready': 'Reports ready',
    'lab.dash.open': 'Open',
    'lab.bookings.intro': 'Requests',
    'lab.bookings.tabRequests': 'New requests',
    'lab.bookings.tabOpen': 'In progress',
    'lab.bookings.tabAll': 'All',
    'lab.bookings.none': 'Nothing here yet.',
    'lab.bookings.accept': 'Accept',
    'lab.bookings.accepted': 'Accepted.',
    'lab.card.code': 'Code {code}',
    'lab.card.total': 'Total {amount} (pay at the lab)',
    'lab.card.when': '{date}, {window}',
    'lab.status.requested': 'New request',
    'lab.status.accepted': 'Accepted',
    'lab.status.sample_collected': 'Sample collected',
    'lab.catalogue.intro': 'Tests',
    'lab.catalogue.categories': 'Categories',
    'lab.catalogue.categoryName': 'New category',
    'lab.catalogue.addCategory': 'Add category',
    'lab.catalogue.addTest': 'Add a test',
    'lab.catalogue.none': 'No tests yet. Add your first test.',
    'lab.collection.intro': 'Pickups',
    'lab.collection.assign': 'Collector',
    'lab.collection.collected': 'Sample collected',
    'lab.collection.arrived': 'I have arrived',
    'lab.collection.couldNot': 'Could not collect',
    'lab.collection.none': 'No samples waiting.',
    'lab.collection.done': 'Updated.',
    'lab.reports.intro': 'Reports intro',
    'lab.reports.none': 'No samples in the lab.',
    'lab.reports.start': 'Start processing',
    'lab.place.ownerOnly': 'Only the owner can edit this.',
    'lab.place.title': 'Lab profile',
    'lab.place.intro': 'Profile intro',
    'lab.place.phone': 'Phone',
    'lab.place.about': 'About the lab',
    'lab.place.save': 'Save',
    'lab.place.saved': 'Saved.',
    'lab.place.photo': 'Photo',
    'lab.place.name': 'Lab name',
    'lab.place.address': 'Address',
    'lab.place.nabl': 'NABL accredited',
    'lab.place.sendReview': 'Send for review',
    'lab.place.hoursTitle': 'Opening hours and requests',
    'lab.place.hoursIntro': 'Hours intro',
    'lab.place.pause': 'Stop taking new requests',
    'lab.place.savePause': 'Save pause',
    'lab.place.home': 'Home collection',
    'lab.place.emails': 'Email everyone who can answer bookings',
    'lab.window.morning': 'Morning',
  };
  const translate = (key: string, params?: Record<string, string | number>) => {
    let line = text[key] ?? key;
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        line = line.replaceAll(`{${name}}`, String(value));
      }
    }
    return line;
  };
  return { translate };
});

vi.mock('@/i18n/provider', () => ({
  useT: () => translate,
  useI18n: () => ({ locale: 'en' as const, t: translate }),
}));

function booking(status: LabConsoleBooking['status']): LabConsoleBooking {
  return {
    id: testId,
    code: 'K7Q2MX',
    status,
    patientName: 'Ravi Kumar',
    patientPhone: '+919800000000',
    items: [{ testId, name: 'CBC', pricePaise: 35000 }],
    totalPaise: 35000,
    collection: { mode: 'lab', date: '2026-12-02', window: 'morning', address: null },
    note: null,
    rejectReason: null,
    history: [{ status, at: '2026-12-01T04:00:00.000Z' }],
    reportReady: false,
    createdAt: '2026-12-01T04:00:00.000Z',
    assignedTo: null,
    reportUploadedAt: null,
  };
}

function settings(extra: Partial<LabSettings> = {}): LabSettings {
  return {
    name: 'City Lab',
    address: '12 Main Road',
    nablAccredited: false,
    phone: '',
    about: '',
    photoUrl: null,
    pending: null,
    hours: [],
    closedDates: [],
    homeCollection: false,
    homePins: [],
    capacity: { morning: null, afternoon: null, evening: null },
    noticeHours: 2,
    paused: false,
    resumeOn: null,
    notifyStaff: true,
    outsideHours: [],
    ...extra,
  };
}

function hang() {
  return new Promise(() => undefined);
}

function renderScreen(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  member.role = 'owner';
  member.permissions = [];
  api.getLabBookings.mockReset();
  api.decideLabBooking.mockReset();
  api.progressLabBooking.mockReset();
  api.getLabCatalogue.mockReset();
  api.createLabCategory.mockReset();
  api.getLabCollectors.mockReset();
  api.getLabSettings.mockReset();
  api.saveLabPublic.mockReset();
  api.saveLabPause.mockReset();
});

afterEach(cleanup);

describe('lab dashboard', () => {
  it('shows a dash while the numbers are loading', async () => {
    api.getLabBookings.mockImplementation(hang);
    renderScreen(<LabDashboard />);
    expect(await screen.findByText('New requests')).toBeTruthy();
    expect(screen.getAllByText('–').length).toBeGreaterThan(0);
  });

  it('shows zeros when nothing is waiting', async () => {
    api.getLabBookings.mockResolvedValue({ items: [], reportsEnabled: true });
    renderScreen(<LabDashboard />);
    expect(await screen.findAllByText('0')).toHaveLength(6);
  });

  it('says when the numbers could not be loaded', async () => {
    api.getLabBookings.mockRejectedValue(new Error('down'));
    renderScreen(<LabDashboard />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong.');
  });

  it('links a new request to the bookings screen', async () => {
    api.getLabBookings.mockResolvedValue({ items: [booking('requested')], reportsEnabled: true });
    renderScreen(<LabDashboard />);
    expect((await screen.findAllByText('1')).length).toBeGreaterThan(0);
    const open = screen.getAllByRole('link', { name: 'Open' });
    expect(open[0]?.getAttribute('href')).toBe('/lab/bookings');
  });
});

describe('lab bookings', () => {
  it('shows a loading line', () => {
    api.getLabBookings.mockImplementation(hang);
    renderScreen(<LabBookingsScreen />);
    expect(screen.getByRole('status').textContent).toContain('Loading…');
  });

  it('shows an empty list', async () => {
    api.getLabBookings.mockResolvedValue({ items: [], reportsEnabled: true });
    renderScreen(<LabBookingsScreen />);
    expect(await screen.findByText('Nothing here yet.')).toBeTruthy();
  });

  it('shows an error', async () => {
    api.getLabBookings.mockRejectedValue(new Error('down'));
    renderScreen(<LabBookingsScreen />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong.');
  });

  it('accepts a request', async () => {
    api.getLabBookings.mockResolvedValue({ items: [booking('requested')], reportsEnabled: true });
    api.decideLabBooking.mockResolvedValue(booking('accepted'));
    renderScreen(<LabBookingsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Accepted.')).toBeTruthy();
    expect(api.decideLabBooking).toHaveBeenCalledWith(unitId, testId, { decision: 'accept' });
  });
});

describe('lab catalogue', () => {
  it('shows a loading line', () => {
    api.getLabCatalogue.mockImplementation(hang);
    renderScreen(<LabCatalogueScreen />);
    expect(screen.getByRole('status').textContent).toContain('Loading…');
  });

  it('shows an empty catalogue', async () => {
    api.getLabCatalogue.mockResolvedValue({ categories: [], tests: [] });
    renderScreen(<LabCatalogueScreen />);
    expect(await screen.findByText('No tests yet. Add your first test.')).toBeTruthy();
  });

  it('shows an error', async () => {
    api.getLabCatalogue.mockRejectedValue(new Error('down'));
    renderScreen(<LabCatalogueScreen />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong.');
  });

  it('adds a category', async () => {
    const catalogue = { categories: [] as { id: string; name: string }[], tests: [] };
    api.getLabCatalogue.mockImplementation(async () => catalogue);
    api.createLabCategory.mockImplementation(async (_id: string, name: string) => {
      const row = { id: testId, name };
      catalogue.categories = [row];
      return row;
    });
    renderScreen(<LabCatalogueScreen />);
    fireEvent.change(await screen.findByLabelText('New category'), { target: { value: 'Blood' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByText('Blood')).toBeTruthy();
    expect(api.createLabCategory).toHaveBeenCalledWith(unitId, 'Blood');
  });
});

describe('lab collection', () => {
  it('shows a loading line', () => {
    api.getLabBookings.mockImplementation(hang);
    renderScreen(<LabCollectionScreen />);
    expect(screen.getByRole('status').textContent).toContain('Loading…');
  });

  it('shows an empty list', async () => {
    api.getLabBookings.mockResolvedValue({ items: [], reportsEnabled: true });
    renderScreen(<LabCollectionScreen />);
    expect(await screen.findByText('No samples waiting.')).toBeTruthy();
  });

  it('shows an error', async () => {
    api.getLabBookings.mockRejectedValue(new Error('down'));
    renderScreen(<LabCollectionScreen />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong.');
  });

  it('marks the sample collected', async () => {
    api.getLabBookings.mockResolvedValue({ items: [booking('accepted')], reportsEnabled: true });
    api.getLabCollectors.mockResolvedValue({ items: [] });
    api.progressLabBooking.mockResolvedValue(booking('sample_collected'));
    renderScreen(<LabCollectionScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sample collected' }));
    expect(await screen.findByText('Updated.')).toBeTruthy();
    expect(api.progressLabBooking).toHaveBeenCalledWith(unitId, testId, 'collected', undefined);
  });
});

describe('lab reports', () => {
  it('shows a loading line', () => {
    api.getLabBookings.mockImplementation(hang);
    renderScreen(<LabReportsScreen />);
    expect(screen.getByRole('status').textContent).toContain('Loading…');
  });

  it('shows an empty list', async () => {
    api.getLabBookings.mockResolvedValue({ items: [], reportsEnabled: true });
    renderScreen(<LabReportsScreen />);
    expect(await screen.findByText('No samples in the lab.')).toBeTruthy();
  });

  it('shows an error', async () => {
    api.getLabBookings.mockRejectedValue(new Error('down'));
    renderScreen(<LabReportsScreen />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong.');
  });

  it('starts processing a collected sample', async () => {
    api.getLabBookings.mockResolvedValue({
      items: [booking('sample_collected')],
      reportsEnabled: true,
    });
    api.progressLabBooking.mockResolvedValue(booking('processing'));
    renderScreen(<LabReportsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start processing' }));
    await vi.waitFor(() => {
      expect(api.progressLabBooking).toHaveBeenCalledWith(unitId, testId, 'processing');
    });
  });
});

describe('lab profile and settings', () => {
  it('shows a loading line on the profile', () => {
    api.getLabSettings.mockImplementation(hang);
    renderScreen(<LabProfileScreen />);
    expect(screen.getByText('Refresh')).toBeTruthy();
  });

  it('shows a blank profile the owner can save', async () => {
    api.getLabSettings.mockResolvedValue(settings());
    api.saveLabPublic.mockResolvedValue(settings({ phone: '+919800000000' }));
    renderScreen(<LabProfileScreen />);
    const phone = await screen.findByLabelText('Phone');
    expect((phone as HTMLInputElement).value).toBe('');
    fireEvent.change(phone, { target: { value: '+919800000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('shows an error on the profile', async () => {
    api.getLabSettings.mockRejectedValue(new Error('down'));
    renderScreen(<LabProfileScreen />);
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong.');
  });

  it('refuses the profile to someone who is not the owner', async () => {
    member.role = 'staff';
    member.permissions = ['collection'];
    renderScreen(<LabProfileScreen />);
    expect(await screen.findByText('Only the owner can edit this.')).toBeTruthy();
  });

  it('saves the pause switch', async () => {
    api.getLabSettings.mockResolvedValue(settings());
    api.saveLabPause.mockResolvedValue(settings({ paused: true }));
    renderScreen(<LabOperationsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save pause' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(api.saveLabPause).toHaveBeenCalledWith(unitId, { paused: false, resumeOn: null });
  });
});

describe('a field collector', () => {
  it('is offered only the collection screen, besides the dashboard', () => {
    const screens = allowedAreas('lab', { role: 'staff', permissions: ['collection'] }).map(
      (area) => area.key,
    );
    expect(screens).toEqual(['dashboard', 'collection']);
  });

  it('opens collection from the dashboard and not the other lab screens', async () => {
    member.role = 'staff';
    member.permissions = ['collection'];
    api.getLabBookings.mockResolvedValue({ items: [booking('accepted')], reportsEnabled: true });
    renderScreen(<LabDashboard />);
    const open = await screen.findAllByRole('link', { name: 'Open' });
    expect(open.map((link) => link.getAttribute('href'))).toEqual(['/lab/collection']);
  });

  it('can mark their pickup collected and cannot assign it to someone else', async () => {
    member.role = 'staff';
    member.permissions = ['collection'];
    api.getLabBookings.mockResolvedValue({ items: [booking('accepted')], reportsEnabled: true });
    renderScreen(<LabCollectionScreen />);
    expect(await screen.findByRole('button', { name: 'Sample collected' })).toBeTruthy();
    expect(screen.queryByLabelText('Collector')).toBeNull();
  });
});
