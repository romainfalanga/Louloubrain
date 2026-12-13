/** Traduction d'une sélection faite à la souris ou au doigt en positions dans le texte. */

/**
 * Position, dans le texte complet d'un conteneur, d'un point du document (nœud + décalage).
 * On additionne la longueur des nœuds de texte qui précèdent ce point.
 * Cela suppose que le conteneur n'affiche que le texte lui-même, ce que garantit SelectableText.
 */
export function textOffset(container: Node, node: Node, offset: number): number | null {
  if (!container.contains(node)) return null;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let total = 0;

  if (node.nodeType === Node.TEXT_NODE) {
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      if (current === node) return total + offset;
      total += current.nodeValue?.length ?? 0;
    }
    return null;
  }

  // Le point est exprimé par rapport à un élément : il se situe avant son enfant numéro `offset`.
  const boundary = node.childNodes[offset] ?? null;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (boundary) {
      const position = boundary.compareDocumentPosition(current);
      const isAfterOrInside =
        boundary === current ||
        (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ||
        (position & Node.DOCUMENT_POSITION_CONTAINED_BY) !== 0;
      if (isAfterOrInside) return total;
    } else if (!node.contains(current)) {
      // Pas d'enfant à cette position : le point est à la fin de l'élément.
      const position = node.compareDocumentPosition(current);
      if ((position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return total;
    }
    total += current.nodeValue?.length ?? 0;
  }
  return total;
}

export interface PickedRange {
  start: number;
  end: number;
  /** Rectangle de la sélection à l'écran, pour placer le bouton d'action. */
  rect: DOMRect;
}

/** Sélection en cours si elle est entièrement à l'intérieur du conteneur, sinon null. */
export function readSelection(container: HTMLElement): PickedRange | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const start = textOffset(container, range.startContainer, range.startOffset);
  const end = textOffset(container, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;
  return { start, end, rect: range.getBoundingClientRect() };
}

export function clearSelection(): void {
  window.getSelection()?.removeAllRanges();
}

/** Vrai sur les écrans tactiles, où le menu du système recouvre le dessus de la sélection. */
export function isCoarsePointer(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}
