import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from './env';

/** Typed access to the validated environment. Inject this, not `ConfigService`. */
@Injectable()
export class AppConfig {
  constructor(private readonly config: ConfigService<Env, true>) {}

  get<K extends keyof Env>(key: K): Env[K] {
    return this.config.get(key, { infer: true });
  }

  get isProduction(): boolean {
    return this.get('NODE_ENV') === 'production';
  }

  get isDemo(): boolean {
    return this.get('PROVIDER_MODE') === 'demo';
  }

  /** Whether labs may upload reports (see `LAB_REPORTS_ENABLED`): on in demo unless set. */
  get labReportsEnabled(): boolean {
    return this.get('LAB_REPORTS_ENABLED') ?? this.isDemo;
  }

  /** Whether patients can pay for lab tests online (see `LAB_ONLINE_PAYMENTS_ENABLED`): on in demo unless set. */
  get labOnlinePaymentsEnabled(): boolean {
    return this.get('LAB_ONLINE_PAYMENTS_ENABLED') ?? this.isDemo;
  }

  /** Whether labs and patients get invoices (see `LAB_INVOICES_ENABLED`): on in demo unless set. */
  get labInvoicesEnabled(): boolean {
    return this.get('LAB_INVOICES_ENABLED') ?? this.isDemo;
  }

  /** Tax percent on lab invoices (see `LAB_INVOICE_TAX_PERCENT`): none unless set. */
  get labInvoiceTaxPercent(): number {
    return this.get('LAB_INVOICE_TAX_PERCENT') ?? 0;
  }

  /** Whether pharmacy ordering is available (see `PHARMACY_ENABLED`): on in demo unless set. */
  get pharmacyEnabled(): boolean {
    return this.get('PHARMACY_ENABLED') ?? this.isDemo;
  }

  /** Cookies are `Secure` whenever the API is served over https. */
  get secureCookies(): boolean {
    return this.get('API_PUBLIC_URL').startsWith('https://');
  }
}
