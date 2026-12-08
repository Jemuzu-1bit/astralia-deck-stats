export function isTouchInput(event: MouseEvent): boolean {
  const pointer = event as MouseEvent & { pointerType?: string; sourceCapabilities?: { firesTouchEvents: boolean } | null };
  if (pointer.pointerType) return pointer.pointerType === "touch";
  if (pointer.sourceCapabilities) return pointer.sourceCapabilities.firesTouchEvents;
  return event.detail > 0 && window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}
