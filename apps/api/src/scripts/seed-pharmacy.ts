/**
 * CLI for the demo pharmacy (PH-11; data and rules in `pharmacy/pharmacy-seed.ts`).
 * Optional `DEMO_PHARMACY_UNIT_ID` fills an existing pharmacy unit instead of a placeholder one.
 */
import './script-env';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { AppModule } from '../app.module';
import { AppConfig } from '../config/app-config.service';
import { validateEnv } from '../config/env';
import { Organization, Unit } from '../console-auth/organization.schema';
import { seedPharmacy } from '../pharmacy/pharmacy-seed';
import {
  PharmacyCategory,
  PharmacyProduct,
  PharmacyShop,
  StockMovement,
} from '../pharmacy/pharmacy.schema';
import { assertSeedTarget } from './demo-seed';

async function main(): Promise<void> {
  // Before booting: booting connects and runs migrations against whatever database is configured.
  const env = validateEnv(process.env);
  assertSeedTarget({ mode: env.PROVIDER_MODE, dbName: env.MONGODB_DB_NAME, uri: env.MONGODB_URI });
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  try {
    const dbName = app.get(AppConfig).get('MONGODB_DB_NAME');
    const result = await seedPharmacy(
      {
        organizations: app.get(getModelToken(Organization.name)),
        units: app.get(getModelToken(Unit.name)),
        shops: app.get(getModelToken(PharmacyShop.name)),
        categories: app.get(getModelToken(PharmacyCategory.name)),
        products: app.get(getModelToken(PharmacyProduct.name)),
        movements: app.get(getModelToken(StockMovement.name)),
      },
      { mode: env.PROVIDER_MODE, unitId: process.env.DEMO_PHARMACY_UNIT_ID || undefined },
    );
    console.warn(
      `Seeded the demo pharmacy (unit ${result.unitId}) with ${result.categories} categories and ` +
        `${result.products} products into ${dbName}.`,
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
