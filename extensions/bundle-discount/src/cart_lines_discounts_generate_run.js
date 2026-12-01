import { buildDiscounts } from "./bundle.js";

/**
 * @param {object} input
 * @returns {{operations: object[]}}
 */
export function cartLinesDiscountsGenerateRun(input) {
  return buildDiscounts(input);
}
