import {
  ENDPOINTS,
  LabProblemPageSchema,
  LabProblemSchema,
  ResolveLabProblemRequestSchema,
  type LabProblem,
  type LabProblemPage,
  type LabProblemStatus,
  type ResolveLabProblemRequest,
} from '@doqto/shared';
import { apiRequest } from '../api';

export interface LabProblemsQuery {
  status?: LabProblemStatus;
  cursor?: string | null;
}

/** What the support queue needs from the server (LB-22). Tests pass their own. */
export interface LabProblemsAdminClient {
  list(query: LabProblemsQuery): Promise<LabProblemPage>;
  get(id: string): Promise<LabProblem>;
  resolve(id: string, body: ResolveLabProblemRequest): Promise<LabProblem>;
}

export const adminLabProblemsKey = ['admin', 'lab-problems'] as const;

const paths = ENDPOINTS.platform;

export const labProblemsAdminClient: LabProblemsAdminClient = {
  list: ({ status, cursor }) =>
    apiRequest(paths.labProblems, {
      query: { ...(status ? { status } : {}), ...(cursor ? { cursor } : {}), limit: '20' },
      schema: LabProblemPageSchema,
    }),
  get: (id) => apiRequest(paths.labProblem(id), { schema: LabProblemSchema }),
  resolve: (id, body) =>
    apiRequest(paths.labProblemResolve(id), {
      method: 'POST',
      body: ResolveLabProblemRequestSchema.parse(body),
      schema: LabProblemSchema,
    }),
};
