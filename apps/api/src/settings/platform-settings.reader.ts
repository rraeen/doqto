import type { PlatformSettingValues, SupportContact } from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PLATFORM_SETTINGS_KEY, PlatformSettingsDoc } from './platform-settings.schema';

/** Reads the saved values at the moment they are needed (no cache). */
@Injectable()
export class PlatformSettingsReader {
  constructor(
    @InjectModel(PlatformSettingsDoc.name) private readonly docs: Model<PlatformSettingsDoc>,
  ) {}

  async values(): Promise<PlatformSettingValues> {
    const d = await this.docs.findOne({ key: PLATFORM_SETTINGS_KEY }).lean().exec();
    return {
      supportPhone: d?.supportPhone ?? null,
      supportEmail: d?.supportEmail ?? null,
      pharmacyPaymentWindowMinutes: d?.pharmacyPaymentWindowMinutes ?? null,
      labPaymentWindowMinutes: d?.labPaymentWindowMinutes ?? null,
    };
  }

  /** The saved payment window to put on a new order; `undefined` when none is saved. */
  async paymentWindow(kind: 'pharmacy' | 'lab'): Promise<number | undefined> {
    const v = await this.values();
    return (
      (kind === 'lab' ? v.labPaymentWindowMinutes : v.pharmacyPaymentWindowMinutes) ?? undefined
    );
  }

  async supportContact(): Promise<SupportContact> {
    const v = await this.values();
    return { phone: v.supportPhone, email: v.supportEmail };
  }
}
