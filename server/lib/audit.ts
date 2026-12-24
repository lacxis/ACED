import type { Store } from './store';

export function auditUpdate(
  store: Store, actor: string, action: string, detail: Record<string, unknown>,
): Record<string, unknown> {
  return { ['audit/' + store.newId()]: { actor, action, at: store.now().getTime(), detail } };
}
