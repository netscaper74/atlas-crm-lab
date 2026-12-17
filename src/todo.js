// Helpers that let the app detect which lab steps are still to do.

export class NotImplemented extends Error {
  constructor(step) {
    super(`Lab step ${step} is not written yet`);
    this.name = 'NotImplemented';
    this.step = step;
  }
}

/** Placeholder for values attendees fill in (Lab 5). */
export const TODO = Symbol('TODO');

/** What the lab files use:  throw Lab.todo('1.1');   filter: () => Lab.TODO */
export const Lab = {
  todo: (step) => new NotImplemented(step),
  TODO,
};

/** A function is still a TODO while its body throws Lab.todo(...). */
export function isTodoFn(fn) {
  return typeof fn !== 'function' || /Lab\.todo\s*\(|new\s+NotImplemented\s*\(/.test(fn.toString());
}

export function isTodoValue(v) {
  return v === TODO || v === undefined;
}
