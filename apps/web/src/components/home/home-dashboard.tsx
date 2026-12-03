'use client';

import { mediaSrc } from '@/lib/media';
import {
  Bell,
  BellRing,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  FileText,
  FlaskConical,
  LayoutGrid,
  Lightbulb,
  MapPin,
  MessageCircle,
  Pill,
  Radio,
  ArrowRight,
  Search,
  ShieldCheck,
  Stethoscope,
  Ticket,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { SPECIALTIES, doctorReference } from '@doqto/shared';
import { Children, useMemo, useState, type ReactNode } from 'react';
import { QueueBadge } from '@/components/appointments/queue-position';
import { useAppointments } from '@/components/appointments/use-appointments';
import { useWhen } from '@/components/appointments/use-when';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n/provider';
import {
  STATUS_LABEL,
  STATUS_TONE,
  latestBookedFirst,
  visibleAppointments,
  type AppointmentCardData,
} from '@/lib/appointments-view';
import { istSlotOf } from '@/lib/availability';
import { addDays, todayIst } from '@/lib/booking';
import { BOOKING_CITY, useBookableDoctors } from '@/lib/bookable-doctors';
import { cn } from '@/lib/cn';
import { env } from '@/lib/env';
import { useNow } from '@/lib/use-now';

function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <h2 className="mb-4 flex items-center gap-2 text-xl font-semibold text-ink">
      <Icon className="size-5 text-brand-600" aria-hidden />
      {children}
    </h2>
  );
}

/** The raised square behind a section icon. `red` marks the things to act on. */
function IconBubble({
  icon: Icon,
  red,
  className,
}: {
  icon: LucideIcon;
  red?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'neu-raised flex size-12 shrink-0 items-center justify-center rounded-2xl',
        red ? 'bg-accent-red/10 text-accent-red' : 'bg-brand-100/70 text-brand-700',
        className,
      )}
    >
      <Icon className="size-6" aria-hidden />
    </span>
  );
}

const nextVisitCardShell = 'h-full w-full lg:flex lg:min-h-0 lg:flex-1 lg:flex-col';

const cardAction =
  'inline-flex h-tap w-full select-none items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold whitespace-nowrap sm:text-base transition-[box-shadow,filter,transform] hover:brightness-105 active:scale-[0.98]';

const nextVisitActionClass = cn(
  cardAction,
  'neu-raised text-brand-700 ring-1 ring-inset ring-brand-600/15 active:neu-inset',
);

const nextVisitPrimaryActionClass = cn(cardAction, 'neu-glow');

/** The doctor's picture, or a stethoscope on the soft violet tile. */
const doctorTile =
  'neu-raised flex size-[4.25rem] shrink-0 items-center justify-center overflow-hidden rounded-[22px] bg-brand-200 text-brand-900 sm:size-20';

function NextVisitCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('neu-card overflow-hidden rounded-[28px]', nextVisitCardShell, className)}>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

/** Your soonest upcoming visit, or a prompt to book one. */
function NextVisit({ visit, now }: { visit: AppointmentCardData | undefined; now: number }) {
  const { t } = useI18n();
  const when = useWhen();
  if (!visit) {
    return (
      <NextVisitCard className="p-5 sm:p-6">
        <div className="flex items-center gap-4">
          <span aria-hidden className={doctorTile}>
            <Stethoscope className="size-9" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xl font-bold text-ink">{t('home.noVisit')}</p>
            <p className="mt-1 text-sm text-ink-muted">{t('home.noVisitBody')}</p>
          </div>
        </div>
        <Link
          href="/appointments/new"
          className={buttonVariants({ size: 'lg', className: 'mt-5 gap-2 lg:mt-auto' })}
        >
          <CalendarPlus className="size-5" aria-hidden />
          {t('home.qaBook')}
        </Link>
      </NextVisitCard>
    );
  }

  const slot = visit.start ? istSlotOf(visit.start) : null;
  const today = todayIst(now);
  const lead = !slot
    ? ''
    : slot.day === today
      ? t('home.today')
      : slot.day === addDays(today, 1)
        ? t('home.tomorrow')
        : (when(visit.start)?.date ?? '');
  const time = when(visit.start)?.time;
  const whenLine = [lead, time].filter(Boolean).join(' • ');
  const statusTone = STATUS_TONE[visit.status];

  return (
    <NextVisitCard className="p-4 sm:p-5 lg:p-6">
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-2xs font-bold uppercase tracking-wide',
            statusTone === 'success' && 'bg-success-bg text-success ring-1 ring-success/20',
            statusTone === 'warning' && 'bg-warning-bg text-warning ring-1 ring-warning/20',
            statusTone === 'info' && 'bg-info-bg text-info ring-1 ring-info/20',
            statusTone === 'danger' && 'bg-danger-bg text-danger ring-1 ring-danger/20',
          )}
        >
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              statusTone === 'success' && 'bg-success',
              statusTone === 'warning' && 'bg-warning',
              statusTone === 'info' && 'bg-info',
              statusTone === 'danger' && 'bg-danger',
            )}
            aria-hidden
          />
          {t(STATUS_LABEL[visit.status])}
        </span>
        {whenLine && (
          <span className="text-right text-sm font-semibold text-ink-muted">{whenLine}</span>
        )}
      </div>

      <div className="mt-4 flex gap-3 sm:items-center sm:gap-4 lg:mt-5">
        <div className="relative shrink-0">
          <span aria-hidden className={doctorTile}>
            {visit.doctor.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={mediaSrc(visit.doctor.photoUrl)}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              <Stethoscope className="size-8 sm:size-9" strokeWidth={1.75} />
            )}
          </span>
          <span
            aria-hidden
            className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-surface bg-success"
          />
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="text-2xs font-bold uppercase tracking-wider text-brand-600">
            {visit.doctor.specialty}
          </p>
          <p className="mt-0.5 truncate text-lg font-bold text-ink sm:text-xl">
            {visit.doctor.name}
          </p>
          {visit.clinic.name && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
              <span className="inline-flex min-w-0 items-center gap-1">
                <MapPin className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{visit.clinic.name}</span>
              </span>
              <QueueBadge visit={visit} />
            </p>
          )}
        </div>
      </div>

      <div className="hidden min-h-0 flex-1 lg:block" aria-hidden />

      <div className="mt-4 grid grid-cols-2 gap-3 lg:mt-5">
        <Link
          href={`/appointments?q=${encodeURIComponent(visit.doctor.id)}`}
          className={nextVisitPrimaryActionClass}
        >
          <Ticket className="size-5 shrink-0" aria-hidden />
          {t('home.viewDetails')}
        </Link>
        <Link href="/consult" className={nextVisitActionClass}>
          <MessageCircle className="size-5 shrink-0" aria-hidden />
          {t('home.messageDoctor')}
        </Link>
      </div>
    </NextVisitCard>
  );
}

/**
 * Several cards in a row: each one is as wide as a single card was, so it fits the screen, and the
 * row scrolls sideways one card at a time with dots underneath to show where you are.
 */
function Scroller({ label, children }: { label: string; children: ReactNode }) {
  const [index, setIndex] = useState(0);
  const count = Children.count(children);
  return (
    <div className="space-y-3">
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          // One step is a card's width plus the 16px gap.
          const card = el.firstElementChild as HTMLElement | null;
          if (card) setIndex(Math.round(el.scrollLeft / (card.offsetWidth + 16)));
        }}
        className="-mx-4 -mb-4 -mt-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-8 pt-4 [scrollbar-width:none] [mask-image:linear-gradient(to_right,transparent,black_1rem,black_calc(100%-1rem),transparent)] sm:[mask-image:linear-gradient(to_right,transparent,black_1.5rem,black_calc(100%-1.5rem),transparent)] sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:-mx-6 lg:px-6 [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
      {count > 1 && (
        <div aria-hidden className="flex justify-center gap-1.5">
          {Array.from({ length: count }, (_, i) => (
            <span
              key={i}
              className={cn(
                'h-1.5 rounded-full transition-all',
                i === index ? 'w-5 bg-brand-600' : 'w-1.5 bg-line',
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The latest booked visit; with more than one, a row that scrolls to the right. */
function NextVisits({ visits, now }: { visits: AppointmentCardData[]; now: number }) {
  const { t } = useI18n();
  if (visits.length === 0) return <NearbyDoctors />;
  if (visits.length === 1) return <NextVisit visit={visits[0]} now={now} />;
  return (
    <Scroller label={t('home.nextVisitTitle')}>
      {visits.map((v) => (
        <div key={v.id} className="flex w-full shrink-0 snap-start">
          <NextVisit visit={v} now={now} />
        </div>
      ))}
    </Scroller>
  );
}

/** Same shuffle for the same seed, so a re-render does not reorder the cards. */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  let s = Math.floor(seed * 2 ** 31) || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1_103_515_245 + 12_345) % 2 ** 31;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** With nothing booked: a few doctors in the pilot city, chosen at random each visit. */
function NearbyDoctors() {
  const { t, locale } = useI18n();
  const { doctors, isPending } = useBookableDoctors();
  const [seed] = useState(() => Math.random());
  const picked = useMemo(() => shuffled(doctors, seed).slice(0, 3), [doctors, seed]);
  const label = (keys: string[]) =>
    keys.map((k) => SPECIALTIES.find((s) => s.key === k)?.[locale] ?? k).join(', ');

  if (isPending) return <Skeleton className="h-56 w-full rounded-[28px]" aria-busy />;
  if (picked.length === 0) return <NextVisit visit={undefined} now={0} />;

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">{t('home.nearbyHint', { city: BOOKING_CITY })}</p>
      <Scroller label={t('home.nearbyTitle')}>
        {picked.map((d) => (
          <div key={d.id} className="flex w-full shrink-0 snap-start">
            <NextVisitCard className="p-4 sm:p-5 lg:p-6">
              <div className="flex gap-3 sm:items-center sm:gap-4">
                <span aria-hidden className={doctorTile}>
                  <Stethoscope className="size-8 sm:size-9" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-2xs font-bold uppercase tracking-wider text-brand-600">
                    {label(d.specialties)}
                  </p>
                  <p className="mt-0.5 truncate text-lg font-bold text-ink sm:text-xl">{d.name}</p>
                  <p className="text-2xs font-semibold text-ink-muted">
                    {t('doctorPage.doctorId')}: {doctorReference(d.id)}
                  </p>
                  {d.primaryClinic && (
                    <p className="mt-1 flex items-center gap-1 text-sm text-ink-muted">
                      <MapPin className="size-3.5 shrink-0" aria-hidden />
                      <span className="truncate">{d.primaryClinic.name}</span>
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 lg:mt-5">
                <Link href={`/d/${d.id}`} className={nextVisitPrimaryActionClass}>
                  <Ticket className="size-5 shrink-0" aria-hidden />
                  {t('home.viewDetails')}
                </Link>
                <Link
                  href={`/appointments/new?doctor=${encodeURIComponent(d.id)}`}
                  className={nextVisitActionClass}
                >
                  <CalendarPlus className="size-5 shrink-0" aria-hidden />
                  {t('search.book')}
                </Link>
              </div>
            </NextVisitCard>
          </div>
        ))}
      </Scroller>
    </div>
  );
}

function Reminder({
  red,
  icon,
  title,
  body,
  meta,
}: {
  red?: boolean;
  icon: LucideIcon;
  title: string;
  body: string;
  meta: string;
}) {
  return (
    <li className="neu-card flex items-center gap-4 rounded-3xl p-4 sm:p-5">
      <IconBubble icon={icon} red={red} />
      <div className="min-w-0">
        <p className="font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-sm text-ink-muted">{body}</p>
        <p
          className={cn('mt-1.5 text-sm font-semibold', red ? 'text-accent-red' : 'text-brand-700')}
        >
          {meta}
        </p>
      </div>
    </li>
  );
}

function useGreeting(name: string | undefined) {
  const { t } = useI18n();
  const now = useNow();
  if (!name) return t('home.greetingGuest');
  // IST hour, so the greeting matches the time where the patient is.
  const hour = now > 0 ? new Date(now + 5.5 * 3600_000).getUTCHours() : 9;
  const key =
    hour < 12
      ? 'home.greetingMorning'
      : hour < 17
        ? 'home.greetingAfternoon'
        : 'home.greetingEvening';
  return t(key, { name });
}

export function HomeDashboard() {
  const { t } = useI18n();
  const { me, all } = useAppointments();
  const now = useNow();
  const name = me.data?.name?.trim() || undefined;
  const greeting = useGreeting(name);

  const upcoming = latestBookedFirst(visibleAppointments(all, 'upcoming', ''));

  const quick = [
    { href: '/appointments/new', label: t('home.qaBook'), icon: CalendarPlus },
    { href: '/appointments', label: t('home.qaAppointments'), icon: CalendarDays },
    { href: '/consult', label: t('home.qaTalkShort'), icon: MessageCircle },
    { href: '/records', label: t('home.qaRecords'), icon: FileText },
    { href: '/labs', label: t('home.qaLab'), icon: FlaskConical },
    ...(env.pharmacyEnabled
      ? [{ href: '/pharmacy', label: t('home.qaPharmacy'), icon: Pill }]
      : []),
  ];

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-32 pt-3 sm:px-6 md:pt-8">
      <div className="mb-8 grid grid-cols-[minmax(0,1fr)_5.25rem] items-center gap-x-3 md:mb-10 md:grid-cols-[minmax(0,1fr)_14rem] md:gap-x-8 md:grid-rows-[1fr_auto_auto]">
        <div className="col-start-1 row-start-1 min-w-0 self-end">
          {me.isPending ? (
            <Skeleton className="h-10 w-64 max-w-full" />
          ) : (
            <h1 className="text-[1.65rem] font-semibold leading-tight tracking-tight text-ink md:text-5xl">
              {greeting}
            </h1>
          )}
        </div>
        <p className="col-start-1 row-start-2 mt-1.5 self-start text-base font-medium text-brand-700 md:text-lg">
          {t('home.greetingSub')}
        </p>
        {/* Decoration only. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/art/heart.webp"
          alt=""
          width={880}
          height={1040}
          className="heart-beat col-start-2 row-span-2 row-start-1 h-auto w-full md:row-span-3 md:w-52 md:justify-self-center"
        />

        <form
          action="/search"
          role="search"
          className="neu-inset col-span-2 row-start-3 mt-4 flex max-w-2xl items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-brand-600/50 sm:gap-3 sm:pl-6 md:col-span-1 md:mt-6"
        >
          <Search className="size-5 shrink-0 text-ink-muted" aria-hidden />
          <input
            type="search"
            name="q"
            aria-label={t('home.searchLabel')}
            placeholder={t('home.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-base font-medium text-ink placeholder:text-ink-muted/70 focus:outline-none"
          />
          <button
            type="submit"
            className="neu-glow inline-flex h-tap shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold hover:brightness-110 sm:px-6"
          >
            <span className="sm:hidden">{t('home.findDoctors')}</span>
            <span className="hidden sm:inline">{t('home.findDoctorFull')}</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </button>
        </form>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-3 lg:items-stretch">
        <section
          aria-labelledby="next-visit"
          className="flex min-h-0 flex-col lg:col-span-2 lg:col-start-1 lg:row-start-1"
        >
          <h2 id="next-visit" className="sr-only">
            {t('home.nextVisitTitle')}
          </h2>
          <SectionTitle icon={CalendarClock}>
            {upcoming.length > 0 ? t('home.nextVisitTitle') : t('home.nearbyTitle')}
          </SectionTitle>
          <div className="flex min-h-0 flex-1 flex-col">
            <NextVisits visits={upcoming} now={now} />
          </div>
        </section>

        <section
          aria-labelledby="quick-actions"
          className="lg:col-span-2 lg:col-start-1 lg:row-start-2"
        >
          <h2 id="quick-actions" className="sr-only">
            {t('home.quickTitle')}
          </h2>
          <SectionTitle icon={LayoutGrid}>{t('home.quickTitle')}</SectionTitle>
          <ul className="grid grid-cols-3 gap-3 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none">
            {quick.map((q, i) => (
              <li key={q.href}>
                <Link
                  href={q.href}
                  className={cn(
                    'group flex h-full flex-col items-center gap-2.5 rounded-3xl px-2 py-4 text-center transition-[translate,box-shadow] hover:-translate-y-0.5 active:translate-y-0',
                    // The first one, booking, is the main thing to do from here.
                    i === 0 ? 'neu-glow' : 'neu-card active:neu-inset',
                  )}
                >
                  <IconBubble icon={q.icon} className={i === 0 ? 'bg-white/20 text-white' : ''} />
                  <span
                    className={cn(
                      'text-sm font-medium leading-tight',
                      i === 0 ? 'text-white' : 'text-ink',
                    )}
                  >
                    {q.label}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section
          aria-labelledby="reminders"
          className="flex min-h-0 flex-col lg:col-start-3 lg:row-start-1"
        >
          <h2 id="reminders" className="sr-only">
            {t('home.remindersTitle')}
          </h2>
          <SectionTitle icon={BellRing}>{t('home.remindersTitle')}</SectionTitle>
          <ul className="space-y-3 lg:grid lg:flex-1 lg:auto-rows-fr lg:gap-3 lg:space-y-0">
            <Reminder
              red
              icon={Pill}
              title={t('home.remMedTitle')}
              body={t('home.remMedBody')}
              meta={t('home.remMedMeta')}
            />
            {upcoming.length === 0 && (
              <Reminder
                icon={CalendarClock}
                title={t('home.remApptTitle')}
                body={t('home.remApptBody')}
                meta={t('home.remApptMeta')}
              />
            )}
            <Reminder
              icon={Bell}
              title={t('home.remDelayTitle')}
              body={t('home.remDelayBody')}
              meta={t('home.remDelayMeta')}
            />
          </ul>
        </section>

        <section
          aria-labelledby="why-doqto"
          className="lg:col-span-2 lg:col-start-1 lg:row-start-3"
        >
          <h2 id="why-doqto" className="sr-only">
            {t('home.whyTitle')}
          </h2>
          <SectionTitle icon={ShieldCheck}>{t('home.whyTitle')}</SectionTitle>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="neu-card flex items-start gap-4 rounded-3xl p-5">
              <IconBubble icon={Radio} />
              <div>
                <p className="font-bold text-ink">{t('home.liveTitle')}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-muted">{t('home.liveBody')}</p>
              </div>
            </div>
            <div className="neu-card flex items-start gap-4 rounded-3xl p-5">
              <IconBubble icon={ShieldCheck} />
              <div>
                <p className="font-bold text-ink">{t('home.reviewsTitle')}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-muted">
                  {t('home.reviewsBody')}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section
          aria-labelledby="tip-of-day"
          className="lg:col-start-3 lg:row-span-2 lg:row-start-2 lg:flex lg:flex-col"
        >
          <h2 id="tip-of-day" className="sr-only">
            {t('home.tipTitle')}
          </h2>
          <SectionTitle icon={Lightbulb}>{t('home.tipTitle')}</SectionTitle>
          <div className="neu-card flex flex-1 flex-col items-center justify-center gap-5 rounded-3xl p-6 text-center">
            <IconBubble icon={Lightbulb} red className="size-20 rounded-full" />
            <p className="text-lg font-medium leading-relaxed text-ink">{t('home.tipBody')}</p>
          </div>
        </section>
      </div>
    </main>
  );
}
