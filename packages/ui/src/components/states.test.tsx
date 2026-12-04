import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppShell } from './app-shell';
import { Button } from './button';
import { Chip } from './chip';
import { Input } from './input';
import { Panel } from './panel';
import { StatCard } from './stat-card';
import { Switch } from './switch';

describe('the states of the redesigned primitives', () => {
  it('draws the main action filled and the others as outlined buttons', () => {
    render(
      <>
        <Button>Save</Button>
        <Button variant="outline">Cancel</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('neu-glow');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    // Soft shadows alone do not say "button": an edge does. The computed shadow is checked in the
    // browser tour, because class names alone cannot show one utility cancelling another.
    expect(cancel.className).toContain('neu-button');
    expect(cancel.className).not.toContain('ring-1');
    expect(cancel.className).toContain('active:neu-inset');
  });

  it('keeps a disabled button flat and grey', () => {
    render(<Button disabled>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.className).toContain('disabled:bg-line');
    expect(button.className).toContain('disabled:text-ink-muted');
  });

  it('marks a selected chip with a check, not with shadow alone', () => {
    render(<Chip selected>Skin</Chip>);
    const chip = screen.getByRole('checkbox', { name: 'Skin' });
    expect(chip.getAttribute('aria-checked')).toBe('true');
    expect(chip.querySelector('svg')).not.toBeNull();
  });

  it('rings an invalid input in the danger colour', () => {
    render(<Input aria-label="Phone" invalid />);
    const input = screen.getByRole('textbox', { name: 'Phone' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.className).toContain('ring-danger');
  });

  it('draws number cards as raised surfaces', () => {
    const { container } = render(<StatCard label="Visits" value={4} />);
    const card = container.firstElementChild!;
    expect(card.className).toContain('neu-raised');
    expect(card.className).not.toContain('bg-white');
  });

  it('keeps list and table panels flat and white', () => {
    const { container } = render(<Panel>rows</Panel>);
    const panel = container.firstElementChild!;
    expect(panel.className).toContain('bg-white');
    expect(panel.className).toContain('rounded-2xl');
  });

  it('keeps a switch that is off visible against the white surfaces', () => {
    render(<Switch checked={false} onCheckedChange={() => undefined} aria-label="Alerts" />);
    const toggle = screen.getByRole('switch', { name: 'Alerts' });
    expect(toggle.className).toContain('bg-brand-200');
    expect(toggle.firstElementChild!.className).toContain('bg-white');
  });

  it('fills the current console page violet and keeps the admin bar unmistakably dark', () => {
    render(
      <AppShell
        productName="Console"
        tone="admin"
        activePath="/admin/doctors"
        nav={[{ items: [{ href: '/admin/doctors', label: 'Doctors' }] }]}
      >
        page
      </AppShell>,
    );
    const current = screen.getByRole('link', { name: 'Doctors' });
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(current.className).toContain('neu-glow');
    expect(screen.getByRole('banner').className).toContain('bg-ink');
  });
});
