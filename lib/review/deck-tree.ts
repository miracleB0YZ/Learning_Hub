/** Decks are stored as one list; "Japanese::Grammar" is shown under "Japanese" when that deck exists. */
export interface DeckNode<T> {
  deck: T;
  /** The name without its parents. */
  label: string;
  depth: number;
  children: DeckNode<T>[];
}

export function deckTree<T extends { name: string }>(decks: readonly T[]): DeckNode<T>[] {
  const nodes = new Map<string, DeckNode<T>>(decks.map((deck) => [deck.name.toLowerCase(), { deck, label: deck.name, depth: 0, children: [] }]));
  const roots: DeckNode<T>[] = [];
  for (const [key, node] of nodes) {
    let parent: DeckNode<T> | undefined;
    for (let cut = key.lastIndexOf("::"); cut > 0 && !parent; cut = key.lastIndexOf("::", cut - 1)) parent = nodes.get(key.slice(0, cut));
    if (!parent) {
      roots.push(node);
      continue;
    }
    node.label = node.deck.name.slice(parent.deck.name.length + 2);
    parent.children.push(node);
  }
  const place = (list: DeckNode<T>[], depth: number) => {
    list.sort((a, b) => a.label.localeCompare(b.label));
    for (const n of list) {
      n.depth = depth;
      place(n.children, depth + 1);
    }
  };
  place(roots, 0);
  return roots;
}

/** The deck and everything below it, in display order. */
export function flatten<T>(node: DeckNode<T>): DeckNode<T>[] {
  return [node, ...node.children.flatMap(flatten)];
}
