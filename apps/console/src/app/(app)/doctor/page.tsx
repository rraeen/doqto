import { WaitingCallout } from '@/components/doctor/appointments-screen';
import { ScheduleCallout } from '@/components/doctor/schedule-editor';
import { PlannedScreen } from '@/components/planned-screen';

export default function Page() {
  return (
    <>
      <WaitingCallout />
      <ScheduleCallout />
      <PlannedScreen type="doctor" area="dashboard" />
    </>
  );
}
