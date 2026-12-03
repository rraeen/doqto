import {
  ENDPOINTS,
  LabBookingProblemsSchema,
  type LabBookingProblems,
  type ReportLabProblemRequest,
} from '@doqto/shared';
import { apiRequest } from './client';

export function listLabProblems(id: string, signal?: AbortSignal): Promise<LabBookingProblems> {
  return apiRequest(ENDPOINTS.myLabBookingProblems(id), {
    schema: LabBookingProblemsSchema,
    signal,
  });
}

export function reportLabProblem(
  id: string,
  body: ReportLabProblemRequest,
): Promise<LabBookingProblems> {
  return apiRequest(ENDPOINTS.myLabBookingProblems(id), {
    method: 'POST',
    body,
    schema: LabBookingProblemsSchema,
  });
}
