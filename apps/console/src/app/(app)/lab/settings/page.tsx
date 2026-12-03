import { LabFeePanel } from '@/components/lab/lab-fee-panel';
import { LabOperationsScreen } from '@/components/lab/lab-place-screen';
import { LabSettlementsPanel } from '@/components/lab/lab-settlements-panel';
import { ServicesSettings } from '@/components/home/services-settings';

export default function Page() {
  return (
    <>
      <ServicesSettings />
      <LabOperationsScreen />
      <LabFeePanel />
      <LabSettlementsPanel />
    </>
  );
}
