'use client';

import type { ReportLabProblemRequest } from '@doqto/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { labProblemsApi } from './api/lazy';

export const labProblemsKey = (bookingId: string) => ['lab-bookings', bookingId, 'problems'] as const;

/** Problems reported on one booking, and whether another can still be reported. */
export function useLabProblems(bookingId: string) {
  return useQuery({
    queryKey: labProblemsKey(bookingId),
    queryFn: ({ signal }) => labProblemsApi.listLabProblems(bookingId, signal),
  });
}

export function useReportLabProblem(bookingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReportLabProblemRequest) => labProblemsApi.reportLabProblem(bookingId, body),
    onSuccess: (data) => qc.setQueryData(labProblemsKey(bookingId), data),
  });
}
