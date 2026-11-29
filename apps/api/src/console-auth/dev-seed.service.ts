import { Injectable } from '@nestjs/common';
import { type Workspace, type WorkspaceType } from '@doqto/shared';
import { AppException } from '../common/http/app-exception';
import { AppConfig } from '../config/app-config.service';
import { PlatformApplicationsService } from './platform-applications.service';
import { WorkspacesService } from './workspaces.service';

/** Services that can still be applied for: none yet, or saved / sent back / rejected. */
const OPEN = ['draft', 'changes_requested', 'rejected'];

function profiles(label: string, tag: string): Record<WorkspaceType, Record<string, unknown>> {
  const common = { city: 'Bareilly', state: 'Uttar Pradesh', pincode: '243001' };
  return {
    doctor: {
      ...common,
      displayName: `Dr. ${label}`,
      specialty: 'general_physician',
      qualifications: 'MBBS, MD',
      registrationNumber: `UPMC-${tag}`,
      registrationCouncil: 'Uttar Pradesh Medical Council',
      registrationYear: 2012,
      experienceYears: 12,
      address: '12 Civil Lines, Bareilly',
      consultationFeeRupees: 300,
    },
    facility: {
      ...common,
      facilityName: `${label} Care Hospital`,
      facilityType: 'hospital',
      registrationNumber: `CEA-UP-${tag}`,
      registrationAuthority: 'Uttar Pradesh Health Department',
      address: '14 Civil Lines',
      area: 'Civil Lines',
      phone: '+91 98765 43210',
    },
    lab: {
      city: 'Bareilly',
      labName: `${label} Diagnostics`,
      ownerName: label,
      address: '16 Civil Lines',
      registrationNumber: `LAB-${tag}`,
      nablAccredited: false,
      homeCollection: true,
      testsOffered: 'CBC, LFT, thyroid',
    },
    pharmacy: {
      city: 'Bareilly',
      storeName: `${label} Medicals`,
      ownerName: label,
      address: '18 Civil Lines, Bareilly 243001',
      drugLicenceNumber: `UP-BRY-${tag}`,
      drugLicenceValidUntil: '2035-03-31',
      pharmacistName: 'Ravi Kumar',
      pharmacistRegistrationNumber: `UPSPC-${tag}`,
      homeDelivery: true,
    },
  };
}

/**
 * Demo only: gives the signed-in owner every service (doctor / clinic, Hospital / Clinic, lab and
 * pharmacy) with dummy data, already approved, in one call. Refused outside demo mode.
 */
@Injectable()
export class DevSeedService {
  constructor(
    private readonly config: AppConfig,
    private readonly workspaces: WorkspacesService,
    private readonly applications: PlatformApplicationsService,
  ) {}

  async seedServices(user: { id: string }): Promise<Workspace[]> {
    if (!this.config.isDemo) throw AppException.notFound('Not found');
    const label = 'Demo';
    const tag = user.id.slice(-6).toUpperCase();
    const all = profiles(label, tag);

    const before = await this.workspaces.list(user.id);
    const todo = (Object.keys(all) as WorkspaceType[]).filter((kind) => {
      const w = before.find((x) => x.kind === kind);
      return !w || OPEN.includes(w.status);
    });
    if (todo.length > 0) {
      await this.workspaces.apply(
        user.id,
        todo.map((kind) => ({ kind, profile: all[kind] })),
      );
    }
    for (const w of await this.workspaces.list(user.id)) {
      if (w.status === 'pending')
        await this.applications.decide({ id: user.id }, w.id, { decision: 'approve' });
    }
    return this.workspaces.list(user.id);
  }
}
