import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  samplesAllowed,
  sampleProfileBySlug,
  SAMPLE_DOCTORS,
  visibleSampleDoctors,
} from './sample-doctors';

describe('example doctors never reach a real site (PAT-17)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('a production build that is not a demo shows none', () => {
    expect(samplesAllowed(false, 'production')).toBe(false);
    expect(visibleSampleDoctors(false, 'production')).toEqual([]);
  });

  it('a demo build, or a local one, may show them', () => {
    expect(visibleSampleDoctors(true, 'production')).toBe(SAMPLE_DOCTORS);
    expect(visibleSampleDoctors(false, 'development')).toBe(SAMPLE_DOCTORS);
    expect(visibleSampleDoctors(false, undefined)).toBe(SAMPLE_DOCTORS);
  });

  it('an example doctor has no page on a production build', () => {
    const slug = SAMPLE_DOCTORS[0]!.slug;
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', 'false');
    expect(sampleProfileBySlug(slug)).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', 'true');
    expect(sampleProfileBySlug(slug)?.slug).toBe(slug);
  });

  it('every example is marked so it cannot be mistaken for a real doctor id', () => {
    for (const d of SAMPLE_DOCTORS) expect(d.id).toMatch(/^sample-/);
  });
});
