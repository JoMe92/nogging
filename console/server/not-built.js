// The error a stub module throws for a part of the Console whose task has not landed yet.

export class NotBuilt extends Error {
  /** @param {string} what the verb or feature, as the operator typed or sees it */
  constructor(what) {
    super(`${what} is not built yet`);
    this.name = 'NotBuilt';
  }
}
