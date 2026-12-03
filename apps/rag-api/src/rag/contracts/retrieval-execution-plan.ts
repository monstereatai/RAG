import type {
  RetrievalProfile,
  RetrievalScope,
} from '../evidence/retrieval.types';
import type { QuerySourcePolicy } from '../planning/query-plan';

export interface PlannedRetrievalQuery {
  text: string;
  kind: 'original' | 'standalone' | 'sub_query';
  weight: number;
}

export const RETRIEVAL_INITIAL_QUERY_LIMIT = 4;
export const RETRIEVAL_SUPPLEMENTAL_ROUND_LIMIT = 2;
export const RETRIEVAL_SUPPLEMENTAL_QUERY_LIMIT = 1;
export const RETRIEVAL_TOTAL_QUERY_LIMIT = 6;
export const RETRIEVAL_DEFAULT_CONCURRENCY = 4;

/** Immutable retrieval decisions shared by chat entry points and retrieval implementations. */
export interface RetrievalExecutionPlan {
  planVersion: 2;
  sourcePolicy: QuerySourcePolicy;
  queries: PlannedRetrievalQuery[];
  profile: RetrievalProfile;
  useGraph: boolean;
  scope?: RetrievalScope;
  /** Whether the user or plan explicitly constrained local retrieval. */
  scopeRestricted?: boolean;
  reasonCode:
    | 'internal_evidence_required'
    | 'realtime_web_allowed'
    | 'stable_public_direct'
    | 'public_retrieval';
}
