import { render, screen, within } from '@testing-library/react';
import { FileText, Home, CalendarDays, Pill, UserRound } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { BottomNav, type NavItem } from './bottom-nav';

vi.mock('next/navigation', () => ({ usePathname: () => '/records' }));

const ITEMS: NavItem[] = [
  { href: '/', label: 'होम', icon: Home, exact: true },
  { href: '/appointments', label: 'अपॉइंटमेंट', icon: CalendarDays },
  { href: '/records', label: 'रिकॉर्ड', icon: FileText },
  { href: '/pharmacy', label: 'फ़ार्मेसी', icon: Pill },
  { href: '/profile', label: 'प्रोफ़ाइल', icon: UserRound },
];

describe('the phone bottom bar', () => {
  it('floats as a dock on phones only', () => {
    render(<BottomNav label="Main" items={ITEMS} />);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(nav.className).toContain('md:hidden');
    expect(within(nav).getByRole('list').className).toContain('nav-dock');
  });

  it('keeps every item, in order, with its link', () => {
    render(<BottomNav label="Main" items={ITEMS} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(ITEMS.map((i) => i.href));
    expect(links.map((a) => a.textContent)).toEqual(ITEMS.map((i) => i.label));
  });

  it('marks only the current page, and lifts its icon into the violet pill', () => {
    render(<BottomNav label="Main" items={ITEMS} />);
    const current = screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current'));
    expect(current.map((a) => a.getAttribute('href'))).toEqual(['/records']);
    const pill = current[0]!.querySelector('[data-slot="nav-icon"]')!;
    expect(pill.className).toContain('neu-glow');
  });

  it('holds long Hindi labels to one line inside their share of the bar', () => {
    render(<BottomNav label="Main" items={ITEMS} />);
    for (const link of screen.getAllByRole('link')) {
      expect(link.querySelector('[data-slot="nav-icon"]')).not.toBeNull();
      const label = link.lastElementChild!;
      expect(label.className).toContain('truncate');
      expect(label.className).toContain('max-w-full');
      expect(link.closest('li')!.className).toContain('min-w-0');
      expect(link.className).toContain('min-h-14');
    }
  });
});
