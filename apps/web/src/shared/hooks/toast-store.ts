/**
 * Framework-free toast store (spec 021 FR-022) read through useSyncExternalStore: at most three open toasts (the oldest
 * closes first) and closed toasts leave the list shortly after their exit animation.
 */
export type ToastTone = "success" | "danger" | "info";

export interface ToastInput {
  readonly tone: ToastTone;
  readonly title: string;
  readonly description?: string;
}

export interface ToastItem extends ToastInput {
  readonly id: string;
  readonly isOpen: boolean;
}

export const MAX_OPEN_TOASTS = 3;
/** Time a closed toast stays mounted so Radix can play its exit. */
export const REMOVE_DELAY_MS = 1000;

export class ToastStore {
  private items: readonly ToastItem[] = [];
  private readonly listeners: Array<() => void> = [];
  private counter = 0;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
    };
  };

  readonly snapshot = (): readonly ToastItem[] => this.items;

  readonly push = (input: ToastInput): string => {
    this.counter += 1;
    const id = "toast-" + String(this.counter);
    this.items = [...this.items, { ...input, id, isOpen: true }];
    const open = this.items.filter((item) => item.isOpen);
    for (const item of open.slice(0, Math.max(0, open.length - MAX_OPEN_TOASTS))) this.dismiss(item.id);
    this.emit();
    return id;
  };

  readonly dismiss = (id: string): void => {
    if (!this.items.some((item) => item.id === id && item.isOpen)) return;
    this.items = this.items.map((item) => (item.id === id ? { ...item, isOpen: false } : item));
    this.emit();
    setTimeout(() => {
      this.items = this.items.filter((item) => item.id !== id);
      this.emit();
    }, REMOVE_DELAY_MS);
  };

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
