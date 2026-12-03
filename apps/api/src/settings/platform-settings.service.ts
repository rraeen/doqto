import {
  PAYMENT_WINDOW_DEFAULTS,
  SETTINGS_HISTORY_LIMIT,
  UpdatePlatformSettingsRequestSchema,
  type PlatformSettings,
  type PlatformSettingValues,
} from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { zodCheck } from '../common/http/zod-check';
import { AppConfig } from '../config/app-config.service';
import type { PlatformUser } from '../console-auth/platform-auth.guard';
import { PlatformSettingsReader } from './platform-settings.reader';
import {
  PLATFORM_SETTINGS_KEY,
  PlatformSettingsChange,
  PlatformSettingsDoc,
} from './platform-settings.schema';

const SETTINGS_ENTITY = new Types.ObjectId('0000000000000000000ad006');

/** The team's settings screen (AD-06): switch status, the editable values and their history. */
@Injectable()
export class PlatformSettingsService {
  constructor(
    @InjectModel(PlatformSettingsDoc.name) private readonly docs: Model<PlatformSettingsDoc>,
    @InjectModel(PlatformSettingsChange.name)
    private readonly changes: Model<PlatformSettingsChange>,
    private readonly reader: PlatformSettingsReader,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<PlatformSettings> {
    const history = await this.changes
      .find()
      .sort({ at: -1, _id: -1 })
      .limit(SETTINGS_HISTORY_LIMIT)
      .lean()
      .exec();
    return {
      status: this.status(),
      values: await this.reader.values(),
      defaults: { ...PAYMENT_WINDOW_DEFAULTS },
      history: history.map((h) => ({
        at: h.at.toISOString(),
        by: h.by,
        reason: h.reason,
        before: h.before,
        after: h.after,
      })),
    };
  }

  async save(admin: PlatformUser, body: unknown): Promise<PlatformSettings> {
    const { reason, ...after } = zodCheck(UpdatePlatformSettingsRequestSchema, body);
    const before = await this.reader.values();
    const changed = (Object.keys(after) as (keyof PlatformSettingValues)[]).some(
      (k) => before[k] !== after[k],
    );
    if (!changed) return this.get();
    await this.docs
      .updateOne({ key: PLATFORM_SETTINGS_KEY }, { $set: after }, { upsert: true })
      .exec();
    await this.changes.create({
      at: new Date(),
      by: admin.name || admin.id,
      reason,
      before,
      after,
    });
    await this.audit.record({
      actorUserId: admin.id,
      action: 'platform.settings',
      entity: 'platformSettings',
      entityId: SETTINGS_ENTITY,
      before: { ...before },
      after: { ...after, reason },
    });
    return this.get();
  }

  /** On or off only: no key, secret, address or connection string ever goes into this. */
  private status(): PlatformSettings['status'] {
    return {
      providerMode: this.config.get('PROVIDER_MODE'),
      features: [
        { key: 'backgroundJobs', on: this.config.get('JOBS_ENABLED') },
        { key: 'pharmacyOrdering', on: this.config.pharmacyEnabled },
        { key: 'labReports', on: this.config.labReportsEnabled },
        { key: 'labOnlinePayments', on: this.config.labOnlinePaymentsEnabled },
        { key: 'labInvoices', on: this.config.labInvoicesEnabled },
      ],
    };
  }
}
