import type { ThreadPullRequestSnapshot } from "@t3tools/contracts";
import { makeThreadPullRequests } from "@t3tools/source-control-core/shared/threadPullRequests";

import { sourceControlDefinitions } from "./sourceControlDefinitions.ts";

export { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";

export const {
  normalizeThreadPullRequestKey,
  legacyThreadPullRequestKey,
  threadPullRequestKeysEqual,
  threadPullRequestKeyOf,
  resolveThreadPullRequestChains,
  threadPullRequestsOf,
  applyThreadPullRequestLinkUpdate,
} = makeThreadPullRequests(sourceControlDefinitions);

type SnapshotFields = Omit<ThreadPullRequestSnapshot, "syncedAt">;

/** PR changes that can arrive without a new host update timestamp. */
export function samePullRequestDetails(left: SnapshotFields, right: SnapshotFields): boolean {
  return (
    left.state === right.state &&
    left.title === right.title &&
    left.headBranch === right.headBranch &&
    (left.headSha === undefined || right.headSha === undefined || left.headSha === right.headSha) &&
    left.baseBranch === right.baseBranch &&
    left.isDraft === right.isDraft &&
    (left.closedAt ?? null) === (right.closedAt ?? null) &&
    (left.mergedAt ?? null) === (right.mergedAt ?? null) &&
    left.additions === right.additions &&
    left.deletions === right.deletions &&
    left.changedFiles === right.changedFiles &&
    (left.reviewDecision ?? null) === (right.reviewDecision ?? null) &&
    (left.checksState ?? null) === (right.checksState ?? null) &&
    left.mergeability === right.mergeability &&
    left.rebaseRequired === right.rebaseRequired &&
    left.autoMergeEnabled === right.autoMergeEnabled &&
    left.autoMergeMethod === right.autoMergeMethod &&
    left.mergeQueue?.state === right.mergeQueue?.state &&
    left.mergeQueue?.position === right.mergeQueue?.position
  );
}
