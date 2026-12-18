/**
 * One-time repository migration, not a recurring permission reconciler.
 * Only the reviewed exact current default-branch push may execute it.
 * GitHub combines PR creation and approval in one flag. Read-only token
 * defaults and the controller's independent owner-approval policy stay intact.
 */
export async function configureRecoveryPublication({ github, context, config }) {
  const repository = context?.repo;
  const expectedRef = 'refs/heads/' + config?.baseBranch;
  if (context?.eventName !== 'push' || context.ref !== expectedRef
    || context.payload?.repository?.default_branch !== config?.baseBranch
    || !/^[0-9a-f]{40}$/.test(context.sha || '')
    || repository?.owner !== config?.ownerApprovalLogin
    || context.payload?.repository?.owner?.id !== config?.ownerApprovalUserId
    || config?.ownerApprovalRequired !== true || config?.automergeEnabled !== true) {
    throw new Error('Publication migration requires the reviewed owner repository current-main push');
  }
  const identity = (await github.request('GET /user')).data;
  if (identity?.login !== config.ownerApprovalLogin || identity?.id !== config.ownerApprovalUserId) {
    throw new Error('Publication migration requires the independently authenticated configured owner');
  }
  const requireCurrentMain = async () => {
    const current = (await github.request('GET /repos/{owner}/{repo}/git/ref/{ref}', {
      ...repository, ref: 'heads/' + config.baseBranch,
    })).data;
    if (current?.object?.sha !== context.sha) throw new Error('Accepted main advanced; refusing stale permission migration');
  };
  await requireCurrentMain();
  const endpoint = '/repos/{owner}/{repo}/actions/permissions/workflow';
  const before = (await github.request('GET ' + endpoint, repository)).data;
  if (before?.default_workflow_permissions !== 'read'
    || typeof before.can_approve_pull_request_reviews !== 'boolean') {
    throw new Error('Refusing unknown or write-default workflow permission policy');
  }
  const changed = before.can_approve_pull_request_reviews === false;
  if (changed) {
    await requireCurrentMain();
    // Deliberately no retry of an ambiguous administrator mutation.
    await github.request('PUT ' + endpoint, {
      ...repository,
      default_workflow_permissions: 'read',
      can_approve_pull_request_reviews: true,
    });
  }
  const after = (await github.request('GET ' + endpoint, repository)).data;
  if (after?.default_workflow_permissions !== 'read' || after.can_approve_pull_request_reviews !== true) {
    throw new Error('Repository did not confirm read-default recovery PR publication policy');
  }
  await requireCurrentMain();
  const pulls = await github.paginate('GET /repos/{owner}/{repo}/pulls', {
    ...repository, state: 'open', per_page: 100,
  });
  const fullName = repository.owner + '/' + repository.repo;
  const candidates = pulls.filter((pull) => pull.user?.login === config.botLogin
    && pull.user?.id === config.botUserId && pull.base?.ref === config.baseBranch
    && pull.head?.repo?.full_name === fullName
    && Number.isSafeInteger(pull.number) && pull.number > 0);
  const dispatched = [];
  for (const pull of candidates.sort((a, b) => a.number - b.number)) {
    await github.request('POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches', {
      ...repository, workflow_id: 'dependency-governance.yml', ref: config.baseBranch,
      inputs: { 'pr-number': String(pull.number), 'allow-merge': 'true' },
    });
    dispatched.push(pull.number);
  }
  return { repository: fullName, acceptedMain: context.sha, changed, before, after, dispatched };
}
