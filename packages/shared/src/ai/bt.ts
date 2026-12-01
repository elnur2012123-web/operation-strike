/** Minimal behavior-tree runtime used by the bot brain. */
export type Status = 'success' | 'failure' | 'running';
export interface BTNode<B> { tick(b: B): Status; name: string }

export const Selector = <B>(name: string, ...children: BTNode<B>[]): BTNode<B> => ({
  name, tick: (b) => { for (const c of children) { const s = c.tick(b); if (s !== 'failure') return s; } return 'failure'; },
});
export const Sequence = <B>(name: string, ...children: BTNode<B>[]): BTNode<B> => ({
  name, tick: (b) => { for (const c of children) { const s = c.tick(b); if (s !== 'success') return s; } return 'success'; },
});
export const Condition = <B>(name: string, fn: (b: B) => boolean): BTNode<B> => ({ name, tick: (b) => (fn(b) ? 'success' : 'failure') });
export const Action = <B>(name: string, fn: (b: B) => Status): BTNode<B> => ({ name, tick: fn });
