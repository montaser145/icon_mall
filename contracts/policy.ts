// Executable acceptance examples. These never authorize runtime access.
import type { ID, User } from '../src/domain/types';
import { ROLE_PERMS } from '../src/domain/rules';
import { views, type Page } from './views';
import type { Scope } from './agent';

export interface Audience {
  member?: User;
  guest?: Scope;
  previewMallId?: ID;
}
// Resource scope must come from resolution of the resource, never from the request body.
export function canRead(page: Page, audience: Audience, target: { mallId?: ID; storeId?: ID; visitorId?: ID; accountId?: ID }) {
  const { guest, member, previewMallId } = audience;
  const { gate } = views[page];
  if (gate === 'public') return true;
  if (gate === 'visitor') return !!guest && !!target.mallId && guest.mallId === target.mallId &&
    (!target.visitorId || target.visitorId === guest.visitorId);
  if (!member?.active) return false;
  if (previewMallId) return member.role === 'super' && page.startsWith('admin-') &&
    previewMallId === target.mallId && gate !== 'self';
  if (gate === 'self' && member.id !== target.accountId) return false;
  if (page.startsWith('platform-')) return member.role === 'super';
  if (!member.mallId || member.mallId !== target.mallId) return false;
  if (page.startsWith('shop-')) {
    if (!['owner', 'employee', 'cashier'].includes(member.role) || !member.storeId || member.storeId !== target.storeId) return false;
  } else if (!['admin', 'moderator', 'finance'].includes(member.role) || member.storeId) return false;
  if (gate === 'self') return true;
  const ceiling = page.startsWith('shop-') ? ROLE_PERMS.owner : ROLE_PERMS.admin;
  return ceiling.includes(gate) && (member.perms ?? ROLE_PERMS[member.role]).includes(gate);
}

type Confirmed = Scope & {
  sessionId: ID; proposalId: ID; revision: string; action: 'claim' | 'plan' | 'preference' | 'erase' | 'cancel' | 'delete';
  target: ID;
};
export type Confirmation = Confirmed & { expiresAt: number; consumedAt: number | null };
export function confirmationMatches(proof: Confirmation, intent: Confirmed, now: number) {
  return proof.consumedAt === null && now < proof.expiresAt &&
    proof.mallId === intent.mallId && proof.visitorId === intent.visitorId &&
    proof.sessionId === intent.sessionId && proof.proposalId === intent.proposalId &&
    proof.revision === intent.revision && proof.action === intent.action && proof.target === intent.target;
}
