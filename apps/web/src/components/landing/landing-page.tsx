import {
  CalendarCheck,
  Radio,
  Search,
  ShieldCheck,
  Stethoscope,
  Star,
  type LucideIcon,
} from 'lucide-react';
import { OTP_LENGTH } from '@doqto/shared';
import { LoginModal } from '@/components/auth/login-modal';
import { LanguagePrompt } from './language-prompt';
import { PublicFooter, PublicNav } from './public-nav';
import { buttonVariants } from '@/components/ui/button';
import { getTranslator } from '@/i18n/server';
import { cn } from '@/lib/cn';

/** The rounded square behind a section icon. `red` marks the one thing a section is vouching for. */
function IconTile({ icon: Icon, red }: { icon: LucideIcon; red?: boolean }) {
  return (
    <span
      className={cn(
        'neu-raised flex size-14 shrink-0 items-center justify-center rounded-2xl',
        red ? 'bg-accent-red/10 text-accent-red' : 'bg-brand-100/70 text-brand-700',
      )}
    >
      <Icon className="size-6" aria-hidden />
    </span>
  );
}

function Heart({ className }: { className: string }) {
  return (
    // Decoration only: a plain image, so it costs no JavaScript.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/art/heart.webp"
      alt=""
      width={880}
      height={1040}
      className={cn('h-auto', className)}
    />
  );
}

const wide = 'w-full px-8 text-lg sm:w-auto';
const exampleCard = 'glass-bar absolute rounded-3xl p-4';
const small = 'block text-xs text-ink-muted';

export async function LandingPage() {
  const { t } = await getTranslator();

  const features = [
    { icon: Radio, title: t('landing.f1Title'), body: t('landing.f1Body') },
    { icon: CalendarCheck, title: t('landing.f2Title'), body: t('landing.f2Body') },
    { icon: ShieldCheck, title: t('landing.f3Title'), body: t('landing.f3Body'), red: true },
  ];
  const audiences = [
    { label: t('landing.audDoctors'), body: t('landing.audDoctorsBody') },
    { label: t('landing.audPatients'), body: t('landing.audPatientsBody') },
    { label: t('landing.audClinics'), body: t('landing.audClinicsBody') },
  ];
  const steps = [
    { title: t('landing.step1'), body: t('landing.step1Body') },
    { title: t('landing.step2'), body: t('landing.step2Body') },
    { title: t('landing.step3'), body: t('landing.step3Body') },
  ];
  const queueBars = ['h-[40%]', 'h-[60%]', 'h-[80%]', 'h-[50%]', 'h-[70%]', 'h-[30%]'];

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden">
      <PublicNav />
      <LanguagePrompt />

      <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-16 px-4 sm:gap-24 sm:px-6">
        <section className="grid items-center gap-10 pt-24 sm:pt-32 lg:grid-cols-2 lg:gap-8">
          <div className="flex min-w-0 flex-col items-start gap-5">
            <span className="neu-inset inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold text-brand-700">
              <ShieldCheck className="size-4 shrink-0" aria-hidden />
              {t('landing.badge')}
            </span>
            <h1 className="text-5xl font-semibold leading-[1.14] tracking-tight text-ink sm:text-6xl lg:text-[4.25rem]">
              {t('landing.heroTitle1')}
              <br />
              <span className="mt-1 inline-block max-w-full -rotate-1 rounded-2xl bg-brand-600 px-3 pb-1 text-white">
                {t('landing.heroTitle2')}
              </span>
            </h1>
            <p className="max-w-[31rem] text-lg leading-relaxed text-ink-muted md:text-xl">
              {t('landing.heroBody')}
            </p>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <LoginModal
                otpLength={OTP_LENGTH}
                next="/search"
                className={buttonVariants({ size: 'lg', className: wide })}
              >
                <Search className="size-5" aria-hidden />
                {t('landing.cta')}
              </LoginModal>
              <a
                href="#how"
                className={buttonVariants({ variant: 'outline', size: 'lg', className: wide })}
              >
                {t('landing.heroSecondary')}
              </a>
            </div>
          </div>

          <div
            aria-hidden
            className="relative mx-auto aspect-[1/1.58] min-[380px]:aspect-[1/1.34] w-full max-w-[560px] sm:aspect-[1/1.06]"
          >
            <Heart className="heart-beat absolute left-[12%] top-[8%] w-[76%] sm:left-[19%] sm:top-[2%] sm:w-[70%]" />
            <span className="glass-bar absolute right-0 top-0 rounded-full px-3 py-1 text-xs font-semibold text-ink">
              {t('landing.example')}
            </span>
            <div className={cn(exampleCard, 'left-0 top-0 w-48 sm:top-[13%] sm:w-56')}>
              <span className={small}>{t('landing.mockLive')}</span>
              <p className="font-semibold text-ink">{t('landing.mockDoctor')}</p>
              <p className="my-0.5 flex items-center gap-2 text-sm font-semibold text-success">
                <span className="size-2 animate-pulse rounded-full bg-success" />
                {t('landing.mockInClinic')}
              </p>
              <span className={small}>{t('landing.mockUpdated')}</span>
            </div>
            <div
              className={cn(
                exampleCard,
                'bottom-[23%] min-[380px]:bottom-[20%] right-0 w-52 sm:bottom-auto sm:top-[51%] sm:w-60',
              )}
            >
              <span className={small}>{t('landing.mockSlot')}</span>
              <p className="font-semibold text-ink">{t('landing.mockSlotValue')}</p>
              <span className={cn(small, 'mt-2')}>{t('landing.mockQueue')}</span>
              <p className="font-semibold text-ink">{t('landing.mockQueueValue')}</p>
            </div>
            <div
              className={cn(
                exampleCard,
                'bottom-0 left-0 flex max-w-full items-center gap-3 sm:left-[3%]',
              )}
            >
              <IconTile icon={Star} red />
              <div className="min-w-0">
                <span className={small}>{t('landing.mockReview')}</span>
                <p className="text-sm font-semibold text-ink">{t('landing.mockReviewValue')}</p>
              </div>
            </div>
          </div>
        </section>

        <section id="why" className="flex scroll-mt-24 flex-col gap-8">
          <div className="flex flex-col items-center gap-3 text-center">
            <h2 className="text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
              {t('landing.whyTitle')}
            </h2>
            <p className="max-w-[600px] text-lg text-ink-muted">{t('landing.whySub')}</p>
          </div>
          <ul className="grid gap-5 md:grid-cols-3">
            {features.map((f) => (
              <li key={f.title} className="neu-card flex flex-col gap-4 rounded-[28px] p-6">
                <IconTile icon={f.icon} red={f.red} />
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-xl font-semibold text-ink">{f.title}</h3>
                  <p className="leading-relaxed text-ink-muted">{f.body}</p>
                </div>
              </li>
            ))}
          </ul>
          <ul className="neu-card grid divide-y divide-line rounded-[28px] md:grid-cols-3 md:divide-x md:divide-y-0">
            {audiences.map((a) => (
              <li key={a.label} className="px-6 py-5">
                <span className="block font-semibold text-brand-700">{a.label}</span>
                <p className="text-xl text-ink">{a.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="how" className="flex scroll-mt-24 flex-col gap-8">
          <h2 className="text-center text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
            {t('landing.howTitle')}
          </h2>
          <ol className="grid gap-5 md:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.title} className="neu-card flex flex-col gap-4 rounded-[28px] p-6">
                <span
                  aria-hidden
                  className="neu-glow flex size-12 items-center justify-center rounded-full text-lg font-bold"
                >
                  {i + 1}
                </span>
                <div className="flex flex-col gap-1.5">
                  <p className="text-xs font-semibold text-brand-700">
                    {t('landing.stepLabel', { n: i + 1 })}
                  </p>
                  <h3 className="text-xl font-semibold text-ink">{s.title}</h3>
                  <p className="leading-relaxed text-ink-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="neu-card grid items-center gap-8 rounded-[36px] p-6 sm:p-10 md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-4">
              <h2 className="text-2xl font-semibold leading-tight text-ink sm:text-4xl">
                {t('landing.glanceTitle')}
              </h2>
              <p className="text-lg text-ink-muted">{t('landing.glanceBody')}</p>
              <dl className="flex gap-10">
                <div className="flex flex-col">
                  <dt className="order-2 text-sm text-ink-muted">
                    {t('landing.glanceStat1Label')}
                  </dt>
                  <dd className="text-3xl font-semibold text-brand-700">
                    {t('landing.glanceStat1')}
                  </dd>
                </div>
                <div className="flex flex-col">
                  <dt className="order-2 text-sm text-ink-muted">
                    {t('landing.glanceStat2Label')}
                  </dt>
                  <dd className="text-3xl font-semibold text-brand-700">
                    {t('landing.glanceStat2')}
                  </dd>
                </div>
              </dl>
            </div>
            <div aria-hidden className="neu-inset rounded-3xl p-5">
              <p className="mb-4 font-semibold text-ink-muted">{t('landing.glanceChart')}</p>
              <div className="flex h-36 items-end gap-3 border-b border-line">
                {queueBars.map((h, i) => (
                  <span
                    key={i}
                    className={cn(
                      'flex-1 rounded-t-lg',
                      h,
                      i === 3 ? 'bg-brand-600' : 'bg-brand-200',
                    )}
                  />
                ))}
              </div>
            </div>
          </div>
        </section>

        <div className="flex flex-col gap-8">
          <p className="flex items-center justify-center gap-2 text-center text-sm font-semibold text-ink-muted">
            <Stethoscope className="size-4 shrink-0 text-brand-600" aria-hidden />
            {t('landing.fairness')}
          </p>

          <section className="neu-card relative mb-4 flex flex-col items-center gap-6 overflow-hidden rounded-[44px] px-6 py-12 text-center sm:py-16">
            <Heart className="heart-beat absolute right-[5%] top-[16%] hidden w-36 rotate-12 lg:block" />
            <h2 className="text-3xl font-semibold tracking-tight text-ink sm:text-5xl">
              {t('landing.ctaTitle')}
            </h2>
            <LoginModal
              otpLength={OTP_LENGTH}
              next="/search"
              className={buttonVariants({ size: 'lg', className: 'w-auto px-12 text-lg' })}
            >
              {t('landing.cta')}
            </LoginModal>
            <p className="text-lg font-semibold text-ink-muted">{t('landing.ctaTag')}</p>
          </section>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
