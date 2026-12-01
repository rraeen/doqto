import { SecuritySettingsSchema, type SecuritySettings } from '@doqto/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { zodCheck } from '../common/http/zod-check';
import { PharmacyPlatformConfig } from '../pharmacy/pharmacy-platform-config.schema';
import type { PlatformUser } from './platform-auth.guard';

export const SECURITY_KEY = 'admin_security';
const DEFAULTS: SecuritySettings = { idleMinutes: 30, piiWindowHours: 2 };
const SETTINGS_ENTITY = new Types.ObjectId('0000000000000000000a5c01');

/** Idle timeout and the rider patient-detail window. Missing document means the defaults. */
@Injectable()
export class PlatformSecurityService {
  constructor(
    @InjectModel(PharmacyPlatformConfig.name) private readonly config: Model<PharmacyPlatformConfig>,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<SecuritySettings> {
    const doc = await this.config.findOne({ key: SECURITY_KEY }).exec();
    return {
      idleMinutes: doc?.idleMinutes && doc.idleMinutes >= 5 ? doc.idleMinutes : DEFAULTS.idleMinutes,
      piiWindowHours:
        doc?.piiWindowHours && doc.piiWindowHours >= 1 ? doc.piiWindowHours : DEFAULTS.piiWindowHours,
    };
  }

  async save(admin: PlatformUser, body: unknown): Promise<SecuritySettings> {
    const next = zodCheck(SecuritySettingsSchema, body);
    const before = await this.get();
    await this.config
      .updateOne(
        { key: SECURITY_KEY },
        { $set: { ...next, updatedBy: admin.name || admin.id }, $setOnInsert: { key: SECURITY_KEY } },
        { upsert: true },
      )
      .exec();
    await this.audit.record({
      actorUserId: admin.id,
      action: 'platform.security_settings',
      entity: 'pharmacyPlatformConfig',
      entityId: SETTINGS_ENTITY,
      before,
      after: next,
    });
    return next;
  }
}
