import type { DoctorListItem, DoctorProfile } from '@doqto/shared';

const updatedAt = '2026-10-01T00:00:00.000Z';
const rating = (count: number, recommendPct: number, score: number) => ({
  count,
  recommendPct,
  waitTime: score,
  explanation: score,
  behaviour: score,
  facilities: score,
  valueForMoney: score,
  updatedAt,
});

/**
 * Example doctors exist only for demo and local builds. A production build on a real domain must
 * never show one: a patient could book an invented doctor. Everything that lists or looks up an
 * example goes through these, so one rule decides.
 */
export function samplesAllowed(demoMode: boolean, nodeEnv: string | undefined): boolean {
  return demoMode || nodeEnv !== 'production';
}

/** The example doctors that may be shown here: none on a production build that is not a demo. */
export function visibleSampleDoctors(
  demoMode: boolean,
  nodeEnv: string | undefined,
): DoctorListItem[] {
  return samplesAllowed(demoMode, nodeEnv) ? SAMPLE_DOCTORS : [];
}

/** Example search cards for the demo. Not real doctors and not linked to profiles. */
export const SAMPLE_DOCTORS: DoctorListItem[] = [
  {
    id: 'sample-d1',
    slug: 'dr-anita-sharma-bareilly',
    name: 'Dr Anita Sharma',
    photoUrl: null,
    specialties: ['general_physician'],
    experienceYears: 14,
    city: 'Bareilly',
    consultFee: 30000,
    ratingSummary: rating(126, 96, 4.7),
    distanceMeters: 800,
    primaryClinic: { id: 'sample-c1', name: 'Sharma Family Clinic', area: 'Civil Lines' },
  },
  {
    id: 'sample-d2',
    slug: 'dr-sana-qureshi-bareilly',
    name: 'Dr Sana Qureshi',
    photoUrl: null,
    specialties: ['paediatrics'],
    experienceYears: 9,
    city: 'Bareilly',
    consultFee: 40000,
    ratingSummary: rating(84, 98, 4.8),
    distanceMeters: 1400,
    primaryClinic: { id: 'sample-c2', name: 'Shifa Child Care', area: 'Rajendra Nagar' },
  },
  {
    id: 'sample-d3',
    slug: 'dr-rakesh-sharma-bareilly',
    name: 'Dr Rakesh Sharma',
    photoUrl: null,
    specialties: ['orthopaedics'],
    experienceYears: 20,
    city: 'Bareilly',
    consultFee: 50000,
    ratingSummary: rating(212, 93, 4.5),
    distanceMeters: 2100,
    primaryClinic: { id: 'sample-c1', name: 'Sharma Family Clinic', area: 'Civil Lines' },
  },
  {
    id: 'sample-d4',
    slug: 'sample-priya-verma',
    name: 'Dr Priya Verma',
    photoUrl: null,
    specialties: ['gynaecology'],
    experienceYears: 11,
    city: 'Bareilly',
    consultFee: 60000,
    ratingSummary: rating(67, 95, 4.6),
    distanceMeters: 3200,
    primaryClinic: { id: 'sample-c3', name: 'Janani Women’s Clinic', area: 'Pilibhit Bypass' },
  },
  {
    id: 'sample-d5',
    slug: 'sample-imran-khan',
    name: 'Dr Imran Khan',
    photoUrl: null,
    specialties: ['ent'],
    experienceYears: 7,
    city: 'Bareilly',
    consultFee: 35000,
    ratingSummary: rating(41, 90, 4.3),
    distanceMeters: 4000,
    primaryClinic: { id: 'sample-c4', name: 'City ENT Centre', area: 'Subhash Nagar' },
  },
  {
    id: 'sample-d6',
    slug: 'sample-vikram-singh',
    name: 'Dr Vikram Singh',
    photoUrl: null,
    specialties: ['cardiology'],
    experienceYears: 18,
    city: 'Bareilly',
    consultFee: 80000,
    ratingSummary: rating(158, 97, 4.9),
    distanceMeters: 5200,
    primaryClinic: { id: 'sample-c5', name: 'Heartcare Clinic', area: 'Izzatnagar' },
  },
  {
    id: 'sample-d7',
    slug: 'sample-neha-gupta',
    name: 'Dr Neha Gupta',
    photoUrl: null,
    specialties: ['dermatology'],
    experienceYears: 6,
    city: 'Bareilly',
    consultFee: 45000,
    ratingSummary: null,
    distanceMeters: 5900,
    primaryClinic: { id: 'sample-c6', name: 'Glow Skin Clinic', area: 'Civil Lines' },
  },
  {
    id: 'sample-d8',
    slug: 'sample-arjun-mishra',
    name: 'Dr Arjun Mishra',
    photoUrl: null,
    specialties: ['dentistry'],
    experienceYears: 5,
    city: 'Bareilly',
    consultFee: 25000,
    ratingSummary: rating(29, 92, 4.4),
    distanceMeters: 6400,
    primaryClinic: { id: 'sample-c7', name: 'Smile Dental Studio', area: 'Rampur Garden' },
  },
  {
    id: 'sample-d9',
    slug: 'sample-meera-joshi',
    name: 'Dr Meera Joshi',
    photoUrl: null,
    specialties: ['general_physician'],
    experienceYears: 8,
    city: 'Bareilly',
    consultFee: 30000,
    ratingSummary: rating(73, 94, 4.6),
    distanceMeters: 1800,
    primaryClinic: { id: 'sample-c8', name: 'Lifeline Clinic', area: 'Prem Nagar' },
  },
  {
    id: 'sample-d10',
    slug: 'sample-farhan-ali',
    name: 'Dr Farhan Ali',
    photoUrl: null,
    specialties: ['general_physician'],
    experienceYears: 12,
    city: 'Bareilly',
    consultFee: 35000,
    ratingSummary: rating(51, 91, 4.4),
    distanceMeters: 2600,
    primaryClinic: { id: 'sample-c9', name: 'Noor Health Point', area: 'Kohadapeer' },
  },
];

/**
 * A profile page for an example doctor, so the demo's search cards open something. Real doctors
 * come from the API; this exists only for demo and local builds.
 */
export function sampleProfileBySlug(slug: string): DoctorProfile | null {
  if (!samplesAllowed(process.env.NEXT_PUBLIC_DEMO_MODE === 'true', process.env.NODE_ENV))
    return null;
  const d = SAMPLE_DOCTORS.find((x) => x.id === slug || x.slug === slug);
  if (!d) return null;
  const clinic = d.primaryClinic;
  return {
    id: d.id,
    slug: d.slug,
    name: d.name,
    gender: null,
    photoUrl: null,
    bio: `${d.name} has practised in ${d.city} for ${d.experienceYears ?? 'several'} years.`,
    languages: ['Hindi', 'English'],
    qualifications: [{ degree: 'MBBS' }],
    specialties: d.specialties,
    experienceYears: d.experienceYears,
    verificationStatus: 'verified',
    city: d.city,
    consultFee: d.consultFee,
    bookingFee: 1500,
    clinics: clinic
      ? [
          {
            id: clinic.id,
            name: clinic.name,
            phone: null,
            address: {
              line1: clinic.area ?? clinic.name,
              area: clinic.area ?? undefined,
              city: d.city,
              state: 'Uttar Pradesh',
              pincode: '243001',
            },
            location: null,
            photoUrls: [],
            timezone: 'Asia/Kolkata',
            mapsUrl: null,
          },
        ]
      : [],
    ratingSummary: d.ratingSummary,
    todayStatus: null,
  };
}
