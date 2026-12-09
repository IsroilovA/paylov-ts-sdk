/** Shared compile-time helpers for the contracts in this directory. */

/** `true` only when `A` and `B` are the same type: a widened or narrowed type is `false`. */
export type IsEqual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** Marks values as read in these compile-only contracts; it is declared, never executed. */
export declare function consume(...values: readonly unknown[]): void;
