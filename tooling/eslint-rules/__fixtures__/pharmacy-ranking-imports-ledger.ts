// Deliberate violation (PH-90): linted as apps/api/src/pharmacy/pharmacy-ranking.ts
// by no-payments-in-trust-code.test.mjs. Must fail lint.
import { PharmacyLedgerService } from './pharmacy-ledger.service';

export const compareShops = (ledger: PharmacyLedgerService) => ledger;
