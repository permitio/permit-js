import { namedOrigin } from '#src/deployment';
import { ApproveError, ElementsError } from '#src/errors';
import { fieldsOf, isText } from '#src/fields';
import { checkApprove } from '#src/options';
import { postJson } from '#src/request';
import type { PageState } from '#src/session';
import type { ApprovedUser, ApproveOptions } from '#src/types';

function isApprovedUser(body: unknown): body is ApprovedUser {
  const { id, key } = fieldsOf(body);
  return typeof id === 'string' && typeof key === 'string';
}

/** Why Permit refused, from the body of its answer: `detail`, or `message` in some answers. */
function reasonIn(body: unknown): unknown {
  const { detail, message } = fieldsOf(body);
  return detail ?? (isText(message) ? message : undefined);
}

function refusal(status: number, body: unknown): ApproveError {
  const detail = reasonIn(body);
  const message = isText(detail) ? detail : `The approval failed with status ${status}.`;
  return new ApproveError('APPROVE_REFUSED', message, { status, detail });
}

function failWithoutAnswer(error: unknown): never {
  throw error instanceof ElementsError ? new ApproveError(error.code, error.message) : error;
}

/** Doesn't wait for a login or logout. */
export async function approve(page: PageState, options: ApproveOptions): Promise<ApprovedUser> {
  const given = checkApprove(options);
  const { inviteCode, email, token, envId } = given;
  const origin = namedOrigin(given, page.deployment());
  const code = encodeURIComponent(inviteCode);
  const { ok, status, body } = await postJson({
    url: `${origin}/v2/auth/${envId}/user_invites/${code}/approve`,
    headers: { Authorization: `Bearer ${token}` },
    body: { email },
    redirect: 'error',
  }).catch(failWithoutAnswer);
  if (!ok) throw refusal(status, body);
  if (!isApprovedUser(body)) {
    throw new ApproveError(
      'INVALID_RESPONSE',
      "Permit's answer has no user. The invitation may have been approved.",
      { status },
    );
  }
  return body;
}
