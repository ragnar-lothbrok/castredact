/** Undo and redo for values that are never changed in place. */
export class History<T> {
  private past: { value: T; label: string }[] = [];
  private future: { value: T; label: string }[] = [];
  constructor(private current: T, private readonly limit = 200) {}

  get value(): T {
    return this.current;
  }
  get undoLabel(): string | undefined {
    return this.past.at(-1)?.label;
  }
  get redoLabel(): string | undefined {
    return this.future.at(-1)?.label;
  }
  push(value: T, label: string) {
    this.past.push({ value: this.current, label });
    if (this.past.length > this.limit) this.past.shift();
    this.current = value;
    this.future = [];
  }
  undo(): boolean {
    const step = this.past.pop();
    if (!step) return false;
    this.future.push({ value: this.current, label: step.label });
    this.current = step.value;
    return true;
  }
  redo(): boolean {
    const step = this.future.pop();
    if (!step) return false;
    this.past.push({ value: this.current, label: step.label });
    this.current = step.value;
    return true;
  }
}
