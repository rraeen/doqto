import { ENDPOINTS, LabProblemListSchema, type LabProblemList } from '@doqto/shared';
import { apiRequest } from './api';

export const labProblemsKey = (unitId: string) => ['console', 'lab', 'problems', unitId] as const;

/** What patients reported on this lab's bookings, and how Doqto support closed each (LB-22). */
export const getLabProblems = (unitId: string): Promise<LabProblemList> =>
  apiRequest(ENDPOINTS.consoleLab.problems(unitId), { schema: LabProblemListSchema });
