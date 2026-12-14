/** Identifies the newest async request allowed to update a view. */
export class RequestGeneration {
  private value = 0

  begin(): number {
    this.value += 1
    return this.value
  }

  isCurrent(request: number): boolean {
    return request === this.value
  }

  invalidate(): void {
    this.value += 1
  }
}
