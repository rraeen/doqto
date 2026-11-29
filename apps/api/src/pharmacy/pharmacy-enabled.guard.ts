import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfig } from '../config/app-config.service';

/**
 * Put `@UseGuards(PharmacyEnabledGuard)` on every pharmacy controller (PH-02). With
 * `PHARMACY_ENABLED` off the routes answer 404, as if they did not exist. List it before the
 * auth guards so a switched-off module reveals nothing.
 */
@Injectable()
export class PharmacyEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfig) {}

  canActivate(): boolean {
    if (!this.config.pharmacyEnabled) throw new NotFoundException();
    return true;
  }
}
