// Undo and redo. Documents never change, so the history keeps references.

const LIMIT = 200;

export class History<T> {
  private past: T[] = [];
  private future: T[] = [];

  constructor(public present: T) {}

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  /** Record one step. */
  push(next: T): void {
    this.past.push(this.present);
    if (this.past.length > LIMIT) this.past.shift();
    this.present = next;
    this.future = [];
  }

  /** Put `next` in the place of the present. The last step then leads to `next`. */
  replace(next: T): void {
    this.present = next;
    this.future = [];
  }

  undo(): boolean {
    const previous = this.past.pop();
    if (previous === undefined) return false;
    this.future.push(this.present);
    this.present = previous;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.present);
    this.present = next;
    return true;
  }
}
