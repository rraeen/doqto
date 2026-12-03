import type { AdminLabListing } from '@doqto/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/i18n/admin/en';
import hi from '@/i18n/admin/hi';
import consoleEn from '@/i18n/messages/en';
import consoleHi from '@/i18n/messages/hi';
import { LabHiddenNotice } from '../lab/lab-hidden-notice';
import { LabListingDetail } from './lab-listings';

const unitId = 'b'.repeat(24);
const testId = 'c'.repeat(24);
const lab: AdminLabListing = {
  unitId,
  name: 'City Lab',
  city: 'Lucknow',
  address: '1 Road 226001',
  listed: true,
  hidden: null,
  tests: [
    {
      id: testId,
      name: 'Thyroid',
      pricePaise: 40_000,
      active: true,
      hidden: { reason: 'Wrong price', at: '2026-12-01T00:00:00.000Z', byName: 'Sam' },
    },
  ],
};

const api = vi.hoisted(() => ({
  listLabListings: vi.fn(),
  getLabListing: vi.fn(),
  changeLabListing: vi.fn(),
  adminLabListingsKey: ['admin', 'lab-listings'],
}));
vi.mock('@/lib/api/admin-labs', () => api);
const me = vi.hoisted(() => ({ getMe: vi.fn(), meKey: ['me'] }));
vi.mock('@/lib/auth', () => me);
const request = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/lib/api', () => request);
const echo = (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;
vi.mock('@/i18n/admin', () => ({ useT: () => echo }));
vi.mock('@/i18n/provider', () => ({ useT: () => echo }));
vi.mock('../lab/lab-shared', () => ({ useLabUnit: () => ({ unitId }) }));

const wrap = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );

describe('hiding a lab or a test (LB-23)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    me.getMe.mockResolvedValue({ platformRoles: ['support'] });
    api.getLabListing.mockResolvedValue(lab);
    api.changeLabListing.mockResolvedValue(lab);
  });
  afterEach(cleanup);

  it('hides the lab only once a reason is written', async () => {
    wrap(<LabListingDetail unitId={unitId} />);
    const hide = 'labListings.hide {"name":"City Lab"}';
    fireEvent.click(await screen.findByRole('button', { name: hide }));
    fireEvent.click(screen.getByRole('button', { name: hide }));
    expect(await screen.findByText('labListings.reasonShort')).toBeTruthy();
    expect(api.changeLabListing).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('labListings.reason'), {
      target: { value: ' Complaint ' },
    });
    fireEvent.click(screen.getByRole('button', { name: hide }));
    await waitFor(() =>
      expect(api.changeLabListing).toHaveBeenCalledWith({
        unitId,
        testId: undefined,
        hide: true,
        reason: 'Complaint',
      }),
    );
  });

  it('shows why a test is hidden, and puts it back with a reason', async () => {
    wrap(<LabListingDetail unitId={unitId} />);
    expect(await screen.findByText('labListings.reasonLine {"reason":"Wrong price"}')).toBeTruthy();
    const show = 'labListings.show {"name":"Thyroid"}';
    fireEvent.click(await screen.findByRole('button', { name: show }));
    fireEvent.change(screen.getByLabelText('labListings.reason'), { target: { value: 'Fixed' } });
    fireEvent.click(screen.getByRole('button', { name: show }));
    await waitFor(() =>
      expect(api.changeLabListing).toHaveBeenCalledWith({
        unitId,
        testId,
        hide: false,
        reason: 'Fixed',
      }),
    );
  });

  it('offers no buttons to a role that cannot hide', async () => {
    me.getMe.mockResolvedValue({ platformRoles: ['moderator'] });
    wrap(<LabListingDetail unitId={unitId} />);
    expect(await screen.findByText('City Lab')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('tells the lab what is hidden and why', async () => {
    request.apiRequest.mockResolvedValue({
      hidden: { reason: 'Complaint', at: '2026-12-01T00:00:00.000Z' },
      hiddenTests: [],
    });
    wrap(<LabHiddenNotice />);
    expect(await screen.findByText('lab.hiddenByDoqto.lab {"reason":"Complaint"}')).toBeTruthy();
  });

  it('has the same English and Hindi keys', () => {
    expect(Object.keys(hi.labListings).sort()).toEqual(Object.keys(en.labListings).sort());
    expect(Object.keys(consoleHi.lab.hiddenByDoqto).sort()).toEqual(
      Object.keys(consoleEn.lab.hiddenByDoqto).sort(),
    );
  });
});
