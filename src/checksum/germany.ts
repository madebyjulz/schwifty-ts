import { Component } from "../domain.ts";
import { InvalidAccountCode, InvalidBBANChecksum } from "../exceptions.ts";
import { Algorithm, DIGITS, register } from "./algorithm.ts";

const ACCOUNT_CODE_LENGTH = 10;
const ZERO_PLUS_START_REGEX = /^0+/u;
const ZERO_PLUS_REGEX = /0+$/u;

interface Positions {
  checkDigit: number;
  end: number;
  start: number;
}

const DECIMAL_BASE = 10;
const TWO_DIGIT_LIMIT = 100;

export function digitSum(n: number): number {
  if (n < DECIMAL_BASE) {
    return n;
  }
  if (n < TWO_DIGIT_LIMIT) {
    return Math.floor(n / DECIMAL_BASE) + (n % DECIMAL_BASE);
  }
  return [...String(n)].reduce((s, d) => s + Number(d), 0);
}

/**
 * Return `accountCode` if it has the length all German methods expect.
 *
 * Methods that look at the account code themselves, before the shared check in
 * `WeightedModulus.getDigits` runs, have to call this first. Otherwise a BBAN
 * that is too short to carry an account code is checked against a truncated
 * value instead of raising `InvalidAccountCode`.
 */
function validateAccountCode(accountCode: string): string {
  if (accountCode.length !== ACCOUNT_CODE_LENGTH) {
    throw new InvalidAccountCode(`Account code must be ${ACCOUNT_CODE_LENGTH} digits long, got ${accountCode.length}`);
  }
  return accountCode;
}

const ESER_WEIGHTS = [2, 4, 8, 5, 10, 9, 7, 3, 6, 1, 2, 4];
const ESER_MODULUS = 11;
const ESER_TARGET_REMAINDER = 10;

/**
 * Return the check digit of the ESER account number `head` + P + `tail`.
 *
 * Methods 52 and 53 check the account number of the former ESER system, which is built
 * from the bank code and the account code. The check digit is the factor of the weight
 * over P that brings the weighted sum to a remainder of 10 modulo 11. An empty string
 * means there is no such factor below 10.
 */
export function eserCheckDigit(head: string, tail: string): string {
  const digits = [...`${head}0${tail}`].toReversed();
  let sum = 0;
  for (let i = 0; i < Math.min(digits.length, ESER_WEIGHTS.length); i++) {
    sum += Number(digits[i]) * ESER_WEIGHTS[i];
  }
  const remainder = sum % ESER_MODULUS;
  const weight = ESER_WEIGHTS[tail.length];
  for (const checkDigit of DIGITS) {
    if ((remainder + Number(checkDigit) * weight) % ESER_MODULUS === ESER_TARGET_REMAINDER) {
      return checkDigit;
    }
  }
  return "";
}

function cycle<T>(arr: T[], index: number): T {
  return arr[index % arr.length];
}

export abstract class WeightedModulus extends Algorithm {
  override readonly accepts = [Component.ACCOUNT_CODE];
  abstract readonly modulus: number;
  abstract readonly positions: Positions;
  abstract readonly weights: number[];
  readonly minuend: number | null = null;
  readonly reverse: boolean = true;

  protected _remainder = 0;

  compute(components: string[]): string {
    const [accountCode] = components;
    const digits = this.getDigits(this.adjustInput(accountCode));
    this._remainder = this.computeRemainder(this.computeWeightedSum(digits));
    const checksum = this.minuend === null ? this._remainder : this.minuend - this._remainder;
    return String(this.reconcile(checksum));
  }

  adjustInput(accountCode: string): string {
    return accountCode;
  }

  getDigits(accountCode: string): string {
    validateAccountCode(accountCode);
    const positions = this.getPositions(accountCode);
    const start = positions.start - 1;
    const { end } = positions;
    let digits = accountCode.slice(start, end);
    if (this.reverse) {
      digits = [...digits].toReversed().join("");
    }
    return digits;
  }

  getPositions(_accountCode: string): Positions {
    return this.positions;
  }

  computeWeightedSum(digits: string): number {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      sum += this.computeSummand(Number(digits[i]), cycle(this.weights, i));
    }
    return sum;
  }

  computeSummand(digit: number, weight: number): number {
    return digit * weight;
  }

  computeRemainder(n: number): number {
    return n % this.modulus;
  }

  reconcile(checksum: number): number {
    return checksum >= 10 ? 0 : checksum;
  }

  override validate(components: string[], _expected: string): boolean {
    const accountCode = this.adjustInput(components[0]);
    const checkDigit = this.compute(components);
    const positions = this.getPositions(accountCode);
    return checkDigit === accountCode[positions.checkDigit - 1];
  }

  override solve(components: string[]): string[] | null {
    // The check digit sits at a fixed position inside the 10-digit account
    // code, so there is exactly one unknown to determine. Try every possible
    // value at that position and keep the one the method accepts, using the
    // existing `validate` as the oracle so per-method quirks (exception
    // ranges, special-case reconciliations) are honoured without duplicating
    // their logic. `null` signals that this random account body cannot be
    // made valid (e.g. methods that reject a whole class of inputs).
    const accountCode = validateAccountCode(components[0]);
    const index = this.getPositions(accountCode).checkDigit - 1;
    for (const digit of DIGITS) {
      const candidate = accountCode.slice(0, index) + digit + accountCode.slice(index + 1);
      try {
        if (this.validate([candidate], "")) {
          return [candidate];
        }
      } catch (error) {
        if (error instanceof InvalidBBANChecksum) {
          continue;
        }
        throw error;
      }
    }
    return null;
  }
}

abstract class WeightedMod10 extends WeightedModulus {
  override readonly modulus = 10;
  override readonly minuend: number | null = 10;
}

abstract class WeightedMod11 extends WeightedModulus {
  override readonly modulus = 11;
  override readonly minuend: number | null = 11;
}

/** Modulus 7: the check digit is 7 minus the remainder, and 0 for a remainder of 0. */
abstract class WeightedMod7 extends WeightedModulus {
  override readonly modulus = 7;
  override readonly minuend: number | null = 7;

  override reconcile(checksum: number): number {
    return checksum % this.modulus;
  }
}

// Algorithm 00
// `name` is typed as `string` on the methods that others extend under their own name.
export class Algorithm00 extends WeightedMod10 {
  override readonly name: string = "00";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(super.computeSummand(digit, weight));
  }
}
register("DE")(new Algorithm00());

// Algorithm 01
class Algorithm01 extends WeightedMod10 {
  override readonly name: string = "01";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [3, 7, 1];
}
register("DE")(new Algorithm01());

// Algorithm 02
export class Algorithm02 extends WeightedMod11 {
  override readonly name: string = "02";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9];

  override reconcile(checksum: number): number {
    if (this._remainder === 0) {
      return 0;
    }
    if (this._remainder === 1) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum;
  }
}
register("DE")(new Algorithm02());

// Algorithm 03
class Algorithm03 extends WeightedMod10 {
  override readonly name = "03";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];
}
register("DE")(new Algorithm03());

// Algorithm 04
class Algorithm04 extends WeightedMod11 {
  override readonly name = "04";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override reconcile(checksum: number): number {
    if (this._remainder === 0) {
      return 0;
    }
    if (this._remainder === 1) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum;
  }
}
register("DE")(new Algorithm04());

// Algorithm 05
class Algorithm05 extends WeightedMod10 {
  override readonly name = "05";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [7, 3, 1];
}
register("DE")(new Algorithm05());

// Algorithm 06
class Algorithm06 extends WeightedMod11 {
  override readonly name: string = "06";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];
}
register("DE")(new Algorithm06());

// Algorithm 07
class Algorithm07 extends WeightedMod11 {
  override readonly name = "07";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9, 10];

  override reconcile(checksum: number): number {
    if (this._remainder === 0) {
      return 0;
    }
    if (this._remainder === 1) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum;
  }
}
register("DE")(new Algorithm07());

// Algorithm 08
class Algorithm08 extends WeightedMod10 {
  override readonly name: string = "08";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];
  // Per the Bundesbank specification the check digit only applies from account
  // number 60000 upward.
  readonly minAccountCode: number = 60_000;

  override computeSummand(digit: number, weight: number): number {
    return digitSum(digit * weight);
  }

  override compute(components: string[]): string {
    const accountCode = validateAccountCode(components[0]);
    if (Number(accountCode) < this.minAccountCode) {
      return "";
    }
    return super.compute(components);
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    if (Number(accountCode) < this.minAccountCode) {
      return true;
    }
    return super.validate(components, expected);
  }
}
register("DE")(new Algorithm08());

// Algorithm 09
export class Algorithm09 extends Algorithm {
  override readonly name = "09";
  override readonly accepts = [Component.ACCOUNT_CODE];

  compute(_components: string[]): string {
    return "";
  }

  override validate(_components: string[], _expected: string): boolean {
    return true;
  }
}
register("DE")(new Algorithm09());

/** A half-open range of account codes `[start, end)`, like Python's `range`. */
type AccountCodeRange = readonly [start: number, end: number];

function inRanges(number: number, ranges: readonly AccountCodeRange[]): boolean {
  return ranges.some(([start, end]) => number >= start && number < end);
}

/**
 * Method 09 for the account codes in `ranges`, and invalid for all others.
 *
 * Account codes in the ranges carry no check digit. This serves as the last variant of
 * a `FallbackVariants`, or as the variant a `SelectedVariant` picks for the ranges.
 *
 * Upstream declares `ranges` and `contains` on the class. TypeScript has no abstract
 * static members, so both live on the instance here.
 */
export abstract class AcceptedRanges extends Algorithm {
  override readonly accepts: Component[] = [Component.ACCOUNT_CODE];
  abstract readonly ranges: readonly AccountCodeRange[];

  contains(accountCode: string): boolean {
    return inRanges(Number(validateAccountCode(accountCode)), this.ranges);
  }

  compute(_components: string[]): string {
    return "";
  }

  override validate(components: string[], _expected: string): boolean {
    return this.contains(this.getComponent(components, Component.ACCOUNT_CODE));
  }

  override solve(components: string[]): string[] | null {
    const accountCode = this.getComponent(components, Component.ACCOUNT_CODE);
    return this.contains(accountCode) ? components : null;
  }
}

/**
 * A method that checks the account code with other methods, its variants.
 *
 * A variant may accept other components than the method itself, e.g. only the account
 * code while another variant also needs the bank code. Each variant is therefore given
 * the components it accepts, picked by name, and the components it solves are put back
 * in their place.
 */
abstract class CompositeAlgorithm extends Algorithm {
  override readonly accepts: Component[] = [Component.ACCOUNT_CODE];

  componentsFor(variant: Algorithm, components: string[]): string[] {
    return variant.accepts.map((component) => this.getComponent(components, component));
  }

  computeWith(variant: Algorithm, components: string[]): string {
    return variant.compute(this.componentsFor(variant, components));
  }

  validateWith(variant: Algorithm, components: string[], expected: string): boolean {
    return variant.validate(this.componentsFor(variant, components), expected);
  }

  solveWith(variant: Algorithm, components: string[]): string[] | null {
    const solved = variant.solve(this.componentsFor(variant, components));
    if (solved === null) {
      return null;
    }
    const values = new Map<Component, string>();
    for (const [index, component] of this.accepts.entries()) {
      values.set(component, components[index]);
    }
    for (const [index, component] of variant.accepts.entries()) {
      values.set(component, solved[index]);
    }
    return this.accepts.map((component) => values.get(component) ?? "");
  }
}

type AlgorithmClass = new () => Algorithm;

/**
 * Check the account code with each variant in turn until one accepts it.
 *
 * A variant that throws `InvalidBBANChecksum`, e.g. for a remainder that yields no
 * check digit, counts as rejecting the account code.
 */
export abstract class FallbackVariants extends CompositeAlgorithm {
  abstract readonly variants: readonly AlgorithmClass[];

  /**
   * Return whether `accountCode` may be checked with the next variant.
   *
   * Override this for methods where a rejection by a variant is final for some
   * account codes.
   */
  allowsFallback(_accountCode: string): boolean {
    return true;
  }

  compute(components: string[]): string {
    return this.computeWith(new this.variants[0](), components);
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = this.getComponent(components, Component.ACCOUNT_CODE);
    for (const AlgoCls of this.variants) {
      try {
        if (this.validateWith(new AlgoCls(), components, expected)) {
          return true;
        }
      } catch (error) {
        if (!(error instanceof InvalidBBANChecksum)) {
          throw error;
        }
      }
      if (!this.allowsFallback(accountCode)) {
        return false;
      }
    }
    return false;
  }

  override solve(components: string[]): string[] | null {
    for (const AlgoCls of this.variants) {
      const solved = this.solveWith(new AlgoCls(), components);
      if (solved !== null && this.validate(solved, "")) {
        return solved;
      }
    }
    return null;
  }
}

/**
 * Check the account code with the one variant that the account code selects.
 *
 * Unlike `FallbackVariants`, an account code rejected by the selected variant is
 * invalid and no other variant is tried. Account codes for which `getVariant`
 * returns `null` are invalid as well.
 */
export abstract class SelectedVariant extends CompositeAlgorithm {
  abstract getVariant(accountCode: string): Algorithm | null;

  select(components: string[]): Algorithm | null {
    return this.getVariant(this.getComponent(components, Component.ACCOUNT_CODE));
  }

  compute(components: string[]): string {
    const variant = this.select(components);
    if (variant === null) {
      throw new InvalidBBANChecksum(`Account code matches no variant of method ${this.name}`);
    }
    return this.computeWith(variant, components);
  }

  override validate(components: string[], expected: string): boolean {
    const variant = this.select(components);
    return variant !== null && this.validateWith(variant, components, expected);
  }

  override solve(components: string[]): string[] | null {
    const variant = this.select(components);
    return variant === null ? null : this.solveWith(variant, components);
  }
}

// Algorithm 10
class Algorithm10 extends WeightedMod11 {
  override readonly name = "10";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9, 10];
}
register("DE")(new Algorithm10());

// Algorithm 11
class Algorithm11 extends WeightedMod11 {
  override readonly name = "11";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9, 10];

  override reconcile(checksum: number): number {
    if (checksum === 10) {
      return 9;
    }
    // Anything else at or above 10 — in practice 11, i.e. a check digit of 0 —
    // falls back to the base method's mapping rather than being returned raw.
    return super.reconcile(checksum);
  }
}
register("DE")(new Algorithm11());

// Algorithm 13
class Algorithm13 extends WeightedMod10 {
  override readonly name = "13";
  override readonly positions: Positions = {
    start: 2,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(digit * weight);
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    if (super.validate(components, expected)) {
      return true;
    }
    // The sub-account number "00" may be omitted, which moves the check digit to position 10.
    if (accountCode.startsWith("00")) {
      return super.validate([`${accountCode.slice(2)}00`], expected);
    }
    return false;
  }
}
register("DE")(new Algorithm13());

// Algorithm 14
class Algorithm14 extends WeightedMod11 {
  override readonly name = "14";
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override reconcile(checksum: number): number {
    if (this._remainder === 0) {
      return 0;
    }
    if (this._remainder === 1) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum;
  }
}
register("DE")(new Algorithm14());

// Algorithm 15
class Algorithm15 extends WeightedMod11 {
  override readonly name = "15";
  override readonly positions: Positions = {
    start: 6,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5];
}
register("DE")(new Algorithm15());

// Algorithm 16
class Algorithm16 extends WeightedMod11 {
  override readonly name = "16";
  // Method 16 is computed like method 06 over positions 1-9; only method 15 is
  // restricted to positions 6-9.
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override validate(components: string[], _expected: string): boolean {
    const [accountCode] = components;
    const checkDigit = this.compute(components);
    const index = this.positions.checkDigit - 1;
    if (this._remainder === 1 && accountCode[index - 1] === accountCode[index]) {
      return true;
    }
    return checkDigit === accountCode[index];
  }
}
register("DE")(new Algorithm16());

// Algorithm 17
class Algorithm17 extends WeightedMod11 {
  override readonly name = "17";
  override readonly minuend: number | null = 10;
  override readonly positions: Positions = {
    start: 2,
    end: 7,
    checkDigit: 8,
  };
  override readonly reverse = false;
  override readonly weights = [1, 2];

  override computeWeightedSum(digits: string): number {
    return super.computeWeightedSum(digits) - 1;
  }

  override computeSummand(digit: number, weight: number): number {
    return digitSum(super.computeSummand(digit, weight));
  }
}
register("DE")(new Algorithm17());

// Algorithm 18
class Algorithm18 extends WeightedMod10 {
  override readonly name = "18";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [3, 9, 7, 1];
}
register("DE")(new Algorithm18());

// Algorithm 19
class Algorithm19 extends WeightedMod11 {
  override readonly name = "19";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9, 1];
}
register("DE")(new Algorithm19());

// Algorithm 20
class Algorithm20 extends WeightedMod11 {
  override readonly name = "20";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9, 3];
}
register("DE")(new Algorithm20());

// Algorithm 21
class Algorithm21 extends WeightedMod10 {
  override readonly name = "21";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(super.computeSummand(digit, weight));
  }

  override computeRemainder(n: number): number {
    let num = n;
    while (num >= 10) {
      num = digitSum(num);
    }
    return num;
  }
}
register("DE")(new Algorithm21());

// Algorithm 22
class Algorithm22 extends WeightedMod10 {
  override readonly name = "22";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [3, 1];

  override computeSummand(digit: number, weight: number): number {
    return super.computeSummand(digit, weight) % 10;
  }
}
register("DE")(new Algorithm22());

// Algorithm 23
class Algorithm23 extends WeightedMod11 {
  override readonly name = "23";
  override readonly positions: Positions = {
    start: 1,
    end: 6,
    checkDigit: 7,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override validate(components: string[], _expected: string): boolean {
    const [accountCode] = components;
    const checkDigit = this.compute(components);
    if (this._remainder === 1 && accountCode[5] === accountCode[6]) {
      return true;
    }
    return checkDigit === accountCode[this.positions.checkDigit - 1];
  }
}
register("DE")(new Algorithm23());

// Algorithm 24
class Algorithm24 extends WeightedMod10 {
  override readonly name = "24";
  override readonly minuend = null;
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly reverse = false;
  override readonly weights = [1, 2, 3];

  override getDigits(accountCode: string): string {
    let digits = super.getDigits(accountCode);
    const firstDigit = Number(digits[0]);
    if ([3, 4, 5, 6].includes(firstDigit)) {
      digits = digits.slice(1);
    } else if (firstDigit === 9) {
      digits = digits.slice(3);
    }
    return digits.replace(ZERO_PLUS_START_REGEX, "");
  }

  override computeSummand(digit: number, weight: number): number {
    return (super.computeSummand(digit, weight) + weight) % 11;
  }
}
register("DE")(new Algorithm24());

// Algorithm 25
class Algorithm25 extends WeightedMod11 {
  override readonly name = "25";
  override readonly positions: Positions = {
    start: 2,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9];

  override validate(components: string[], expected: string): boolean {
    const result = super.validate(components, expected);
    const [accountCode] = components;
    if (this._remainder === 1 && accountCode[1] !== "8" && accountCode[1] !== "9") {
      return false;
    }
    return result;
  }
}
register("DE")(new Algorithm25());

// Algorithm 26
class Algorithm26 extends WeightedMod11 {
  override readonly name = "26";
  override readonly positions: Positions = {
    start: 1,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override adjustInput(accountCode: string): string {
    if (accountCode.startsWith("00")) {
      return `${accountCode.slice(2)}00`;
    }
    return accountCode;
  }
}
register("DE")(new Algorithm26());

/** Method 00 for account codes up to 999 999 999, method 29 from 1 000 000 000. */
class Algorithm27 extends SelectedVariant {
  override readonly name = "27";

  override getVariant(accountCode: string): Algorithm {
    if (Number(validateAccountCode(accountCode)) >= 1_000_000_000) {
      // oxlint-disable-next-line no-use-before-define -- upstream order (27 before 29); only runs after module load
      return new Algorithm29();
    }
    return new Algorithm00();
  }
}
register("DE")(new Algorithm27());

// Algorithm 28
class Algorithm28 extends WeightedMod11 {
  override readonly name = "28";
  override readonly positions: Positions = {
    start: 1,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8];
}
register("DE")(new Algorithm28());

/** Iterated transformation table lookup (Modulus 10). */
class Algorithm29 extends Algorithm {
  override readonly name = "29";
  override readonly accepts = [Component.ACCOUNT_CODE];

  // Transformation table rows 1-4 for digits 0-9
  readonly table = [
    [0, 1, 5, 9, 3, 7, 4, 8, 2, 6],
    [0, 1, 7, 6, 9, 8, 3, 2, 5, 4],
    [0, 1, 8, 4, 6, 2, 9, 5, 7, 3],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  ];
  // Rows assigned to positions 1 to 9 (from left to right)
  readonly rows = [1, 4, 3, 2, 1, 4, 3, 2, 1];

  compute(components: string[]): string {
    const accountCode = validateAccountCode(components[0]);
    let total = 0;
    for (const [index, row] of this.rows.entries()) {
      total += this.table[row - 1][Number(accountCode[index])];
    }
    return String((DECIMAL_BASE - (total % DECIMAL_BASE)) % DECIMAL_BASE);
  }

  override validate(components: string[], _expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    return this.compute(components) === accountCode[9];
  }

  override solve(components: string[]): string[] | null {
    const accountCode = validateAccountCode(components[0]);
    return [accountCode.slice(0, 9) + this.compute([accountCode])];
  }
}
register("DE")(new Algorithm29());

// Algorithm 30
class Algorithm30 extends WeightedMod10 {
  override readonly name = "30";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly reverse = false;
  override readonly weights = [2, 0, 0, 0, 0, 1, 2, 1, 2];
}
register("DE")(new Algorithm30());

// Algorithm 31
class Algorithm31 extends WeightedMod11 {
  override readonly name = "31";
  override readonly minuend = null;
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [9, 8, 7, 6, 5, 4, 3, 2, 1];

  override reconcile(checksum: number): number {
    // The remainder is the check digit, so there is none for a remainder of 10.
    if (this._remainder === 10) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum;
  }
}
register("DE")(new Algorithm31());

// Algorithm 32
class Algorithm32 extends WeightedMod11 {
  override readonly name = "32";
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];
}
register("DE")(new Algorithm32());

// Algorithm 33
class Algorithm33 extends WeightedMod11 {
  override readonly name = "33";
  override readonly positions: Positions = {
    start: 5,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6];
}
register("DE")(new Algorithm33());

// Algorithm 34
class Algorithm34 extends WeightedMod11 {
  override readonly name = "34";
  override readonly positions: Positions = {
    start: 1,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 4, 8, 5, 10, 9, 7];
}
register("DE")(new Algorithm34());

// Algorithm 38
class Algorithm38 extends WeightedMod11 {
  override readonly name = "38";
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 4, 8, 5, 10, 9];
}
register("DE")(new Algorithm38());

// Algorithm 40
class Algorithm40 extends WeightedMod11 {
  override readonly name = "40";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 4, 8, 5, 10, 9, 7, 3, 6];
}
register("DE")(new Algorithm40());

// Algorithm 41
class Algorithm41 extends WeightedMod10 {
  override readonly name = "41";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(super.computeSummand(digit, weight));
  }

  override getPositions(accountCode: string): Positions {
    // Positions 1 to 3 are not part of the calculation if position 4 is a 9.
    if (accountCode[3] === "9") {
      return { start: 4, end: 9, checkDigit: 10 };
    }
    return super.getPositions(accountCode);
  }
}
register("DE")(new Algorithm41());

// Algorithm 42
class Algorithm42 extends WeightedMod11 {
  override readonly name = "42";
  override readonly positions: Positions = {
    start: 2,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9];
}
register("DE")(new Algorithm42());

// Algorithm 43
class Algorithm43 extends WeightedMod10 {
  override readonly name = "43";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [1, 2, 3, 4, 5, 6, 7, 8, 9];
}
register("DE")(new Algorithm43());

// Algorithm 44
class Algorithm44 extends WeightedMod11 {
  override readonly name = "44";
  override readonly positions: Positions = {
    start: 5,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 4, 8, 5, 10];
}
register("DE")(new Algorithm44());

// Algorithm 46
class Algorithm46 extends WeightedMod11 {
  override readonly name = "46";
  override readonly positions: Positions = {
    start: 3,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 3, 4, 5, 6];
}
register("DE")(new Algorithm46());

// Algorithm 47
class Algorithm47 extends WeightedMod11 {
  override readonly name = "47";
  override readonly positions: Positions = {
    start: 4,
    end: 8,
    checkDigit: 9,
  };
  override readonly weights = [2, 3, 4, 5, 6];
}
register("DE")(new Algorithm47());

// Algorithm 48
class Algorithm48 extends WeightedMod11 {
  override readonly name = "48";
  override readonly positions: Positions = {
    start: 3,
    end: 8,
    checkDigit: 9,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];
}
register("DE")(new Algorithm48());

// Algorithm 50
class Algorithm50 extends WeightedMod11 {
  override readonly name = "50";
  override readonly positions: Positions = {
    start: 1,
    end: 6,
    checkDigit: 7,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    if (super.validate(components, expected)) {
      return true;
    }
    // The sub-account number "000" may be omitted and the account code padded with
    // leading zeros instead. Shift the account code three positions to the left and
    // check it again.
    if (accountCode.startsWith("000")) {
      return super.validate([`${accountCode.slice(3)}000`], expected);
    }
    return false;
  }
}
register("DE")(new Algorithm50());

// Algorithm 51. Upstream nests the variants in the method's class; TypeScript has no
// nested classes, so they are top-level classes named after their upstream path.

/** Method C of method 51: method 00 over positions 4 to 9. */
class Algorithm51MethodC extends Algorithm00 {
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
}

/** Method D of method 51: modulus 7 over positions 5 to 9. */
class Algorithm51MethodD extends WeightedMod7 {
  override readonly name = "51.Methods.MethodD";
  override readonly positions: Positions = {
    start: 5,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6];
}

/** Method A (32), B (33), C (00 over positions 4 to 9) and D (modulus 7). */
class Algorithm51Methods extends FallbackVariants {
  override readonly name = "51.Methods";
  override readonly variants: readonly AlgorithmClass[] = [
    Algorithm32,
    Algorithm33,
    Algorithm51MethodC,
    Algorithm51MethodD,
  ];
}

class Algorithm51SachkontenVariant1 extends WeightedMod11 {
  override readonly name = "51.Sachkonten.Variant1";
  override readonly positions: Positions = {
    start: 3,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8];
}

class Algorithm51SachkontenVariant2 extends WeightedMod11 {
  override readonly name = "51.Sachkonten.Variant2";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8, 9, 10];
}

/**
 * Modulus 11 over positions 3 to 9, then over positions 1 to 9.
 *
 * A remainder of 0 or 1 gives the check digit 0.
 */
class Algorithm51Sachkonten extends FallbackVariants {
  override readonly name = "51.Sachkonten";
  override readonly variants: readonly AlgorithmClass[] = [
    Algorithm51SachkontenVariant1,
    Algorithm51SachkontenVariant2,
  ];
}

/**
 * Methods A to D in turn, or the exception for account codes with a 9 at position 3.
 *
 * Account codes with a 9 at position 3 are Sachkonten (general ledger accounts). Methods
 * 81 and A8 check them with the same exception.
 */
class Algorithm51 extends SelectedVariant {
  override readonly name = "51";

  static isSachkonto(accountCode: string): boolean {
    return validateAccountCode(accountCode)[2] === "9";
  }

  override getVariant(accountCode: string): Algorithm {
    if (Algorithm51.isSachkonto(accountCode)) {
      return new Algorithm51Sachkonten();
    }
    return new Algorithm51Methods();
  }
}
register("DE")(new Algorithm51());

/**
 * Method 52 for 9-digit account codes, method 20 for 10-digit ones starting with 9.
 *
 * Like method 52, this checks the account number of the former ESER system, so it needs
 * the bank code. Other account codes are invalid.
 */
class Algorithm53 extends Algorithm {
  override readonly name = "53";
  override readonly accepts = [Component.BANK_CODE, Component.ACCOUNT_CODE];

  static isNineDigits(accountCode: string): boolean {
    return accountCode.startsWith("0") && accountCode[1] !== "0";
  }

  static computeEser(bankCode: string, accountCode: string): string {
    // Bank code XXX5XXXX and account code 0XTPXXXXXX give the ESER account number
    // XXTX-XP-XXXXXX, with the leading zeros of the last part dropped.
    const head = `${bankCode.slice(4, 6)}${accountCode[2]}${bankCode[7]}${accountCode[1]}`;
    return eserCheckDigit(head, accountCode.slice(4).replace(ZERO_PLUS_START_REGEX, ""));
  }

  compute(components: string[]): string {
    const [bankCode, accountCode] = components;
    validateAccountCode(accountCode);
    if (accountCode.startsWith("9")) {
      return new Algorithm20().compute([accountCode]);
    }
    if (Algorithm53.isNineDigits(accountCode)) {
      return Algorithm53.computeEser(bankCode, accountCode);
    }
    throw new InvalidBBANChecksum("Method 53 only checks 9-digit or 10-digit account codes");
  }

  override validate(components: string[], expected: string): boolean {
    const [bankCode, accountCode] = components;
    validateAccountCode(accountCode);
    if (accountCode.startsWith("9")) {
      return new Algorithm20().validate([accountCode], expected);
    }
    if (Algorithm53.isNineDigits(accountCode)) {
      return Algorithm53.computeEser(bankCode, accountCode) === accountCode[3];
    }
    return false;
  }

  override solve(components: string[]): string[] | null {
    const [bankCode, accountCode] = components;
    validateAccountCode(accountCode);
    if (accountCode.startsWith("9")) {
      const solved = new Algorithm20().solve([accountCode]);
      return solved === null ? null : [bankCode, ...solved];
    }
    if (!Algorithm53.isNineDigits(accountCode)) {
      return null;
    }
    const checkDigit = Algorithm53.computeEser(bankCode, accountCode);
    if (!checkDigit) {
      return null;
    }
    return [bankCode, `${accountCode.slice(0, 3)}${checkDigit}${accountCode.slice(4)}`];
  }
}
register("DE")(new Algorithm53());

/**
 * Modulus 11 where a result of 10 or 11 yields no check digit.
 *
 * Account codes starting with 9 use the check digit 7 for a result of 10 and 8 for 11
 * instead.
 */
class Algorithm56 extends WeightedMod11 {
  override readonly name = "56";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 2, 3, 4];

  startsWithNine = false;

  override compute(components: string[]): string {
    this.startsWithNine = validateAccountCode(components[0]).startsWith("9");
    return super.compute(components);
  }

  override reconcile(checksum: number): number {
    if (checksum < 10) {
      return checksum;
    }
    if (!this.startsWithNine) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum === 10 ? 7 : 8;
  }
}
register("DE")(new Algorithm56());

/** Method 00 with the weights 1, 2, 1, ... from the left. */
class Algorithm57Variant1 extends Algorithm00 {
  override readonly weights = [1, 2];
}

/** Method 00 with the check digit at position 3 and the weights 1, 2, ... from the left. */
class Algorithm57Variant2 extends Algorithm00 {
  override readonly positions: Positions = {
    start: 1,
    end: 10,
    checkDigit: 3,
  };
  override readonly reverse = false;
  override readonly weights = [1, 2];

  override getDigits(accountCode: string): string {
    const digits = super.getDigits(accountCode);
    return digits.slice(0, 2) + digits.slice(3);
  }
}

/** No check digit, but positions 3-4 must be 01 to 12 and positions 7-9 below 500. */
class Algorithm57Variant4 extends Algorithm {
  override readonly name = "57.Variant4";
  override readonly accepts = [Component.ACCOUNT_CODE];

  static isValid(accountCode: string): boolean {
    const month = Number(accountCode.slice(2, 4));
    return month >= 1 && month <= 12 && Number(accountCode.slice(6, 9)) < 500;
  }

  compute(_components: string[]): string {
    return "";
  }

  override validate(components: string[], _expected: string): boolean {
    return Algorithm57Variant4.isValid(components[0]);
  }

  override solve(components: string[]): string[] | null {
    return Algorithm57Variant4.isValid(components[0]) ? components : null;
  }
}

/**
 * The first two digits of the account code pick one of four variants.
 *
 * Account codes starting with 00 are invalid. Account codes starting with 777777 or 888888,
 * and the account code 0185125434, are valid without a check digit.
 */
class Algorithm57 extends SelectedVariant {
  override readonly name = "57";

  // Upstream: {51, 55, 61, 64, 65, 66, 70, *range(73, 83), 88, 94, 95}
  readonly variant1Prefixes: ReadonlySet<number> = new Set([
    51, 55, 61, 64, 65, 66, 70, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 88, 94, 95,
  ]);
  readonly variant3Prefixes: ReadonlySet<number> = new Set([40, 50, 91, 99]);

  override getVariant(accountCode: string): Algorithm | null {
    validateAccountCode(accountCode);
    const prefix = Number(accountCode.slice(0, 2));
    if (accountCode === "0185125434" || accountCode.startsWith("777777") || accountCode.startsWith("888888")) {
      return new Algorithm09();
    }
    if (prefix === 0) {
      return null;
    }
    if (prefix <= 31) {
      return new Algorithm57Variant4();
    }
    if (this.variant1Prefixes.has(prefix)) {
      return new Algorithm57Variant1();
    }
    if (this.variant3Prefixes.has(prefix)) {
      return new Algorithm09();
    }
    return new Algorithm57Variant2();
  }
}
register("DE")(new Algorithm57());

// Algorithm 58
class Algorithm58 extends Algorithm02 {
  override readonly name = "58";
  override readonly positions: Positions = {
    start: 5,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6];
}
register("DE")(new Algorithm58());

/** Method 08 (method 00 that skips small account codes) with a limit of nine digits. */
class Algorithm59 extends Algorithm08 {
  override readonly name = "59";
  override readonly minAccountCode = 100_000_000;
}
register("DE")(new Algorithm59());

// Algorithm 60
class Algorithm60 extends WeightedMod10 {
  override readonly name = "60";
  override readonly positions: Positions = {
    start: 3,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(digit * weight);
  }
}
register("DE")(new Algorithm60());

// Algorithm 61
class Algorithm61 extends WeightedMod10 {
  override readonly name = "61";
  override readonly positions: Positions = {
    start: 1,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(digit * weight);
  }

  override getDigits(accountCode: string): string {
    let digits = super.getDigits(accountCode);
    if (accountCode[8] === "8") {
      // Python: account_code[:7:-1] = chars from end down to index 8 (exclusive of 7)
      // For 10-char string: indices 9, 8
      const prefix = [...accountCode].slice(8).toReversed().join("");
      digits = prefix + digits;
    }
    return digits;
  }
}
register("DE")(new Algorithm61());

// Algorithm 63
class Algorithm63 extends WeightedMod10 {
  override readonly name = "63";
  override readonly positions: Positions = {
    start: 2,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(digit * weight);
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    if (!accountCode.startsWith("0")) {
      return false;
    }
    if (super.validate(components, expected)) {
      return true;
    }
    // The sub-account number "00" may be omitted and the account code padded with
    // leading zeros instead. The check digit then sits at position 10, so shift the
    // account code back into place and check it again.
    if (accountCode.startsWith("000")) {
      return super.validate([`${accountCode.slice(2)}00`], expected);
    }
    return false;
  }

  override solve(components: string[]): string[] | null {
    // The method only accepts account codes with a leading zero, which the check
    // digit alone cannot supply, so set it before solving for the check digit.
    const accountCode = validateAccountCode(components[0]);
    return super.solve([`0${accountCode.slice(1)}`]);
  }
}
register("DE")(new Algorithm63());

// Algorithm 64
class Algorithm64 extends Algorithm06 {
  override readonly name = "64";
  override readonly positions: Positions = {
    start: 1,
    end: 6,
    checkDigit: 7,
  };
  override readonly reverse = false;
  override readonly weights = [9, 10, 5, 8, 4, 2];
}
register("DE")(new Algorithm64());

/** Method 00 over positions 1-7, and over positions 9 and 10 too if position 9 is 9. */
class Algorithm65 extends Algorithm00 {
  override readonly name = "65";
  override readonly positions: Positions = {
    start: 1,
    end: 7,
    checkDigit: 8,
  };
  override readonly reverse = false;

  override getDigits(accountCode: string): string {
    let digits = super.getDigits(accountCode);
    if (accountCode[8] === "9") {
      digits += accountCode.slice(8);
    }
    return digits;
  }
}
register("DE")(new Algorithm65());

/**
 * Modulus 11 over positions 2 and 5-9 of an account code whose position 1 is 0.
 *
 * Positions 3 and 4 hold a sub-account number and are weighted with 0. Account codes
 * with 9 at position 2 have no check digit and are not checked.
 */
class Algorithm66 extends WeightedMod11 {
  override readonly name = "66";
  override readonly positions: Positions = {
    start: 2,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 0, 0, 7];

  override reconcile(checksum: number): number {
    if (this._remainder === 0) {
      return 1;
    }
    if (this._remainder === 1) {
      return 0;
    }
    return checksum;
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    if (!accountCode.startsWith("0")) {
      return false;
    }
    if (accountCode[1] === "9") {
      return true;
    }
    return super.validate(components, expected);
  }

  override solve(components: string[]): string[] | null {
    // Position 1 has to be 0, which the check digit alone cannot supply, so set it
    // before solving for the check digit.
    const accountCode = validateAccountCode(components[0]);
    return super.solve([`0${accountCode.slice(1)}`]);
  }
}
register("DE")(new Algorithm66());

// Algorithm 67
class Algorithm67 extends Algorithm00 {
  override readonly name = "67";
  override readonly positions: Positions = {
    start: 1,
    end: 7,
    checkDigit: 8,
  };
}
register("DE")(new Algorithm67());

// Algorithm 68
class Algorithm68 extends WeightedMod10 {
  override readonly name = "68";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 1];

  override computeSummand(digit: number, weight: number): number {
    return digitSum(digit * weight);
  }

  override getDigits(accountCode: string): string {
    let digits = super.getDigits(accountCode);
    // Strip trailing zeros (digits are reversed, so rstrip becomes trimming end)
    digits = digits.replace(ZERO_PLUS_REGEX, "");
    if (digits.length === 9) {
      if (digits[5] !== "9") {
        throw new InvalidBBANChecksum("10 digit long account codes require the 7th digit to be set to 9");
      }
      digits = digits.slice(0, 6);
    }
    return digits;
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    const acNum = Number(accountCode);
    if (acNum >= 400_000_000 && acNum <= 499_999_999) {
      return true;
    }
    if (!super.validate(components, expected)) {
      const modifiedCode = `${accountCode.slice(0, 2)}00${accountCode.slice(4)}`;
      const checkDigit = this.compute([modifiedCode]);
      return checkDigit === accountCode[this.positions.checkDigit - 1];
    }
    return true;
  }

  override solve(components: string[]): string[] | null {
    // A 10-significant-digit account code (no leading zero) requires the 7th
    // position — index 3 — to be 9, otherwise `getDigits` rejects it. Set it so
    // the leading digit stays free, then solve for the check digit.
    const accountCode = validateAccountCode(components[0]);
    if (accountCode.startsWith("0")) {
      return super.solve([accountCode]);
    }
    return super.solve([`${accountCode.slice(0, 3)}9${accountCode.slice(4)}`]);
  }
}
register("DE")(new Algorithm68());

// Algorithm 71
class Algorithm71 extends WeightedMod11 {
  override readonly name = "71";
  override readonly positions: Positions = {
    start: 2,
    end: 7,
    checkDigit: 10,
  };
  override readonly reverse = false;
  override readonly weights = [6, 5, 4, 3, 2, 1];

  override reconcile(checksum: number): number {
    // A remainder of 1 gives 10, of which the tens digit 1 is the check digit.
    if (checksum === 10) {
      return 1;
    }
    return super.reconcile(checksum);
  }
}
register("DE")(new Algorithm71());

const HALF_DECADE = 5;

/**
 * Method 00, but 6-digit account codes may also round the sum up to a multiple of 5.
 *
 * The difference between the rounded and the original sum is the second check digit.
 * The spec doesn't say what happens to a sum that is already a multiple of 5. Rounding
 * it up leaves it unchanged, so the second check digit is 0 then.
 */
class Algorithm74Variant1 extends Algorithm00 {
  override validate(components: string[], expected: string): boolean {
    if (super.validate(components, expected)) {
      return true;
    }
    const [accountCode] = components;
    const number = Number(accountCode);
    if (number < 100_000 || number > 999_999) {
      return false;
    }
    // `validate` above computed the remainder of the sum modulo 10, which has the
    // same remainder modulo 5 as the sum itself. Python's `-remainder % 5` is
    // non-negative, JavaScript's `%` is not, so it is written as `(5 - r % 5) % 5`.
    return accountCode.at(-1) === String((HALF_DECADE - (this._remainder % HALF_DECADE)) % HALF_DECADE);
  }
}

/** Method 00 with a second check digit for 6-digit account codes, then method 04. */
class Algorithm74 extends FallbackVariants {
  override readonly name = "74";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm74Variant1, Algorithm04];
}
register("DE")(new Algorithm74());

class Algorithm75Variant1 extends Algorithm00 {
  override readonly positions: Positions = {
    start: 5,
    end: 9,
    checkDigit: 10,
  };
}

class Algorithm75Variant2 extends Algorithm00 {
  override readonly positions: Positions = {
    start: 2,
    end: 6,
    checkDigit: 7,
  };
}

class Algorithm75Variant3 extends Algorithm00 {
  override readonly positions: Positions = {
    start: 3,
    end: 7,
    checkDigit: 8,
  };
}

/**
 * Method 00 over a 5-digit base number whose place depends on the account code's length.
 *
 * 6- and 7-digit account codes have the base number at positions 5 to 9 and the check
 * digit at position 10. 9-digit ones have them at positions 2 to 6 and 7, or at 3 to 7
 * and 8 if position 2 is 9. Account codes of other lengths are invalid.
 */
class Algorithm75 extends SelectedVariant {
  override readonly name = "75";

  override getVariant(accountCode: string): WeightedModulus | null {
    const number = Number(validateAccountCode(accountCode));
    if (number >= 100_000 && number < 10_000_000) {
      return new Algorithm75Variant1();
    }
    if (number >= 100_000_000 && number < 1_000_000_000) {
      return accountCode[1] === "9" ? new Algorithm75Variant3() : new Algorithm75Variant2();
    }
    return null;
  }
}
register("DE")(new Algorithm75());

// Algorithm 76
const ALLOWED_LEADING_DIGITS_76 = new Set([0, 4, 6, 7, 8, 9]);

class Algorithm76 extends WeightedMod11 {
  override readonly name = "76";
  override readonly minuend = null;
  override readonly positions: Positions = {
    start: 2,
    end: 7,
    checkDigit: 8,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8];

  override getDigits(accountCode: string): string {
    let digits = super.getDigits(accountCode);
    digits = digits.replace(ZERO_PLUS_REGEX, "");
    return digits;
  }

  override reconcile(checksum: number): number {
    // The remainder is the check digit, so there is none for a remainder of 10.
    if (this._remainder === 10) {
      throw new InvalidBBANChecksum(`Invalid remainder: ${this._remainder}`);
    }
    return checksum;
  }

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    if (!ALLOWED_LEADING_DIGITS_76.has(Number(accountCode[0]))) {
      return false;
    }
    // A remainder of 10 only rules out a check digit at position 8, so the account
    // code is still checked without the sub-account below.
    try {
      if (super.validate(components, expected)) {
        return true;
      }
    } catch (error) {
      if (!(error instanceof InvalidBBANChecksum)) {
        throw error;
      }
    }
    // The sub-account number "00" may be omitted and the account code padded with
    // leading zeros instead, which moves the check digit to position 10.
    if (accountCode.startsWith("00") && ALLOWED_LEADING_DIGITS_76.has(Number(accountCode[2]))) {
      return super.validate([`${accountCode.slice(2)}00`], expected);
    }
    return false;
  }

  override solve(components: string[]): string[] | null {
    // The method only accepts certain leading digits, which the check digit alone
    // cannot supply, so coerce it into the allowed set before solving.
    const accountCode = validateAccountCode(components[0]);
    if (ALLOWED_LEADING_DIGITS_76.has(Number(accountCode[0]))) {
      return super.solve([accountCode]);
    }
    return super.solve([`0${accountCode.slice(1)}`]);
  }
}
register("DE")(new Algorithm76());

class Algorithm78Variant2 extends AcceptedRanges {
  override readonly name = "78.Variant2";
  override readonly ranges: readonly AccountCodeRange[] = [[10_000_000, 100_000_000]];
}

/** Method 00, but 8-digit account codes have no check digit and are not checked. */
class Algorithm78 extends SelectedVariant {
  override readonly name = "78";

  override getVariant(accountCode: string): Algorithm {
    const variant2 = new Algorithm78Variant2();
    if (variant2.contains(accountCode)) {
      return variant2;
    }
    return new Algorithm00();
  }
}
register("DE")(new Algorithm78());

/** Method 32, or the exception of method 51 for account codes with a 9 at position 3. */
class Algorithm81 extends SelectedVariant {
  override readonly name = "81";

  override getVariant(accountCode: string): Algorithm {
    if (Algorithm51.isSachkonto(accountCode)) {
      return new Algorithm51Sachkonten();
    }
    return new Algorithm32();
  }
}
register("DE")(new Algorithm81());

// Algorithm 88
class Algorithm88 extends WeightedMod11 {
  override readonly name = "88";
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7, 8];

  override getPositions(accountCode: string): Positions {
    if (accountCode[2] === "9") {
      return { start: 3, end: 9, checkDigit: 10 };
    }
    return super.getPositions(accountCode);
  }
}
register("DE")(new Algorithm88());

// Algorithm 91
export class Algorithm91Variant1 extends WeightedMod11 {
  override readonly name: string = "91v1";
  override readonly positions: Positions = {
    start: 1,
    end: 6,
    checkDigit: 7,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];
}

export class Algorithm91Variant2 extends Algorithm91Variant1 {
  override readonly name: string = "91v2";
  override readonly weights = [7, 6, 5, 4, 3, 2];
}

export class Algorithm91Variant3 extends Algorithm91Variant1 {
  override readonly name: string = "91v3";
  override readonly positions: Positions = {
    start: 1,
    end: 10,
    checkDigit: 7,
  };
  override readonly weights = [2, 3, 4, 0, 5, 6, 7, 8, 9, 10];
}

export class Algorithm91Variant4 extends Algorithm91Variant1 {
  override readonly name: string = "91v4";
  override readonly weights = [2, 4, 8, 5, 10, 9];
}

class Algorithm91 extends FallbackVariants {
  override readonly name = "91";
  override readonly variants: readonly AlgorithmClass[] = [
    Algorithm91Variant1,
    Algorithm91Variant2,
    Algorithm91Variant3,
    Algorithm91Variant4,
  ];
}
register("DE")(new Algorithm91());

// Algorithm 92
class Algorithm92 extends Algorithm01 {
  override readonly name = "92";
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
}
register("DE")(new Algorithm92());

/**
 * The positions of the 5-digit customer number of method 93.
 *
 * Upstream has this as a static method of `Algorithm93`, which its nested variants call.
 * The variants are top-level classes defined before `Algorithm93` here, so it is a
 * function they can reference.
 */
function customerNumberPositions93(accountCode: string): Positions {
  if (accountCode.startsWith("0000")) {
    return { start: 5, end: 9, checkDigit: 10 };
  }
  return { start: 1, end: 5, checkDigit: 6 };
}

class Algorithm93Variant1 extends Algorithm06 {
  override readonly weights = [2, 3, 4, 5, 6];

  override getPositions(accountCode: string): Positions {
    return customerNumberPositions93(accountCode);
  }
}

class Algorithm93Variant2 extends WeightedMod7 {
  override readonly name = "93.Variant2";
  // Never read: `getPositions` picks the positions per account code. TypeScript needs a
  // value for the abstract property, where Python leaves the class attribute unset.
  override readonly positions: Positions = {
    start: 1,
    end: 5,
    checkDigit: 6,
  };
  override readonly weights = [2, 3, 4, 5, 6];

  override getPositions(accountCode: string): Positions {
    return customerNumberPositions93(accountCode);
  }
}

/**
 * Modulus 11, then modulus 7, over a 5-digit customer number.
 *
 * The customer number is at positions 5 to 9 with the check digit at position 10 if the
 * account code starts with 0000, and at positions 1 to 5 with the check digit at position 6
 * otherwise.
 */
class Algorithm93 extends FallbackVariants {
  override readonly name = "93";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm93Variant1, Algorithm93Variant2];
}
register("DE")(new Algorithm93());

// Algorithm 94
class Algorithm94 extends Algorithm00 {
  override readonly name = "94";
  override readonly weights = [1, 2];
}
register("DE")(new Algorithm94());

// Algorithm 95
class Algorithm95 extends WeightedMod11 {
  override readonly name = "95";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override validate(components: string[], expected: string): boolean {
    const [accountCode] = components;
    if (!accountCode) {
      return false;
    }
    const number = Number(accountCode);
    if (
      (number >= 1 && number <= 1_999_999) ||
      (number >= 9_000_000 && number <= 25_999_999) ||
      (number >= 396_000_000 && number <= 499_999_999) ||
      (number >= 700_000_000 && number <= 799_999_999) ||
      (number >= 910_000_000 && number <= 989_999_999)
    ) {
      return true;
    }
    return super.validate(components, expected);
  }
}
register("DE")(new Algorithm95());

class Algorithm96Variant3 extends AcceptedRanges {
  override readonly name = "96.Variant3";
  override readonly ranges: readonly AccountCodeRange[] = [[1_300_000, 99_400_000]];
}

/** Method 19, then method 00, then valid for account codes 0001300000 to 0099399999. */
class Algorithm96 extends FallbackVariants {
  override readonly name = "96";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm19, Algorithm00, Algorithm96Variant3];
}
register("DE")(new Algorithm96());

export class Algorithm98Variant1 extends Algorithm01 {
  // The spec lists the weights 3, 7, 1, 3, 7, 1, 3 for positions 3 to 9 from left
  // to right, so read from the right they cycle as 3, 1, 7.
  override readonly positions: Positions = {
    start: 3,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [3, 1, 7];
}

/** Method 01 over positions 3 to 9, then method 32. */
class Algorithm98 extends FallbackVariants {
  override readonly name = "98";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm98Variant1, Algorithm32];
}
register("DE")(new Algorithm98());

// Algorithm 99
class Algorithm99 extends WeightedMod11 {
  override readonly name = "99";
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];

  override validate(components: string[], expected: string): boolean {
    const accountCode = validateAccountCode(components[0]);
    const acNum = Number(accountCode);
    if (acNum >= 396_000_000 && acNum <= 499_999_999) {
      return true;
    }
    return super.validate(components, expected);
  }
}
register("DE")(new Algorithm99());

// Algorithm 49
class Algorithm49 extends FallbackVariants {
  override readonly name = "49";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm01];
}
register("DE")(new Algorithm49());

// Algorithm A2
class AlgorithmA2 extends FallbackVariants {
  override readonly name = "A2";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm04];
}
register("DE")(new AlgorithmA2());

// Algorithm A3
class AlgorithmA3 extends FallbackVariants {
  override readonly name = "A3";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm10];
}
register("DE")(new AlgorithmA3());

class AlgorithmA4Chain1Variant2 extends WeightedMod7 {
  override readonly name = "A4.Chain1.Variant2";
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
  override readonly weights = [2, 3, 4, 5, 6, 7];
}

class AlgorithmA4Chain1 extends FallbackVariants {
  override readonly name = "A4.Chain1";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm32, AlgorithmA4Chain1Variant2, Algorithm93];
}

class AlgorithmA4Chain2 extends FallbackVariants {
  override readonly name = "A4.Chain2";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm33, Algorithm93];
}

/**
 * Two chains of variants, picked by whether positions 3-4 are 99.
 *
 * Account codes with 99 at positions 3-4 are checked with method 33, then method 93. All
 * others are checked with method 32, then its modulus 7 version, then method 93.
 */
class AlgorithmA4 extends SelectedVariant {
  override readonly name = "A4";

  override getVariant(accountCode: string): Algorithm {
    if (validateAccountCode(accountCode).slice(2, 4) === "99") {
      return new AlgorithmA4Chain2();
    }
    return new AlgorithmA4Chain1();
  }
}
register("DE")(new AlgorithmA4());

/** Method 00, then method 10. Account codes starting with 9 must pass method 00. */
class AlgorithmA5 extends FallbackVariants {
  override readonly name = "A5";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm10];

  override allowsFallback(accountCode: string): boolean {
    return !accountCode.startsWith("9");
  }
}
register("DE")(new AlgorithmA5());

/** Method 00 for account codes with an 8 at position 2, method 01 for all others. */
class AlgorithmA6 extends SelectedVariant {
  override readonly name = "A6";

  override getVariant(accountCode: string): WeightedModulus {
    if (validateAccountCode(accountCode)[1] === "8") {
      return new Algorithm00();
    }
    return new Algorithm01();
  }
}
register("DE")(new AlgorithmA6());

// Algorithm A7
class AlgorithmA7 extends FallbackVariants {
  override readonly name = "A7";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm03];
}
register("DE")(new AlgorithmA7());

class AlgorithmA8MethodsVariant2 extends Algorithm00 {
  override readonly positions: Positions = {
    start: 4,
    end: 9,
    checkDigit: 10,
  };
}

class AlgorithmA8Methods extends FallbackVariants {
  override readonly name = "A8.Methods";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm32, AlgorithmA8MethodsVariant2];
}

/**
 * Method 32, then method 00 over positions 4 to 9.
 *
 * Account codes with a 9 at position 3 are checked with the exception of method 51.
 */
class AlgorithmA8 extends SelectedVariant {
  override readonly name = "A8";

  override getVariant(accountCode: string): Algorithm {
    if (Algorithm51.isSachkonto(accountCode)) {
      return new Algorithm51Sachkonten();
    }
    return new AlgorithmA8Methods();
  }
}
register("DE")(new AlgorithmA8());

/** Method 05, then method 01, then method 00. */
class AlgorithmB1 extends FallbackVariants {
  override readonly name = "B1";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm05, Algorithm01, Algorithm00];
}
register("DE")(new AlgorithmB1());

/**
 * Method 02 for account codes starting with 0 to 7, method 00 for 8 and 9.
 *
 * The leading digit selects the variant.
 */
class AlgorithmB2 extends SelectedVariant {
  override readonly name = "B2";

  override getVariant(accountCode: string): WeightedModulus {
    if ("89".includes(validateAccountCode(accountCode)[0])) {
      return new Algorithm00();
    }
    return new Algorithm02();
  }
}
register("DE")(new AlgorithmB2());

/**
 * Method 32 for account codes starting with 0 to 8, method 06 for 9.
 *
 * The leading digit selects the variant.
 */
class AlgorithmB3 extends SelectedVariant {
  override readonly name = "B3";

  override getVariant(accountCode: string): WeightedModulus {
    if (validateAccountCode(accountCode).startsWith("9")) {
      return new Algorithm06();
    }
    return new Algorithm32();
  }
}
register("DE")(new AlgorithmB3());

/** Method 05, then method 00. Account codes starting with 8 or 9 must pass method 05. */
class AlgorithmB5 extends FallbackVariants {
  override readonly name = "B5";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm05, Algorithm00];

  override allowsFallback(accountCode: string): boolean {
    return !"89".includes(accountCode[0]);
  }
}
register("DE")(new AlgorithmB5());

/**
 * Method 20 for some account codes, method 53 for all others.
 *
 * Method 20 applies to account codes starting with 1 to 9, or with 02691 to 02699. Since
 * method 53 needs the bank code, so does this method.
 */
class AlgorithmB6 extends SelectedVariant {
  override readonly name = "B6";
  override readonly accepts: Component[] = [Component.BANK_CODE, Component.ACCOUNT_CODE];

  override getVariant(accountCode: string): Algorithm {
    validateAccountCode(accountCode);
    const prefix = Number(accountCode.slice(0, 5));
    if (!accountCode.startsWith("0") || (prefix >= 2691 && prefix <= 2699)) {
      return new Algorithm20();
    }
    return new Algorithm53();
  }
}
register("DE")(new AlgorithmB6());

/**
 * Method 01 for two ranges of account codes, method 09 for all others.
 *
 * The ranges are 0001000000 to 0005999999 and 0700000000 to 0899999999.
 */
class AlgorithmB7 extends SelectedVariant {
  override readonly name = "B7";
  readonly ranges: readonly AccountCodeRange[] = [
    [1_000_000, 6_000_000],
    [700_000_000, 900_000_000],
  ];

  override getVariant(accountCode: string): Algorithm {
    if (inRanges(Number(validateAccountCode(accountCode)), this.ranges)) {
      return new Algorithm01();
    }
    return new Algorithm09();
  }
}
register("DE")(new AlgorithmB7());

class AlgorithmB8Variant3 extends AcceptedRanges {
  override readonly name = "B8.Variant3";
  override readonly ranges: readonly AccountCodeRange[] = [
    [5_100_000_000, 6_000_000_000],
    [9_010_000_000, 9_110_000_000],
  ];
}

/**
 * Method 20, then method 29, then valid for two ranges of account codes.
 *
 * The ranges are 5100000000 to 5999999999 and 9010000000 to 9109999999.
 */
class AlgorithmB8 extends FallbackVariants {
  override readonly name = "B8";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm20, Algorithm29, AlgorithmB8Variant3];
}
register("DE")(new AlgorithmB8());

/** Method 17 over positions 1 to 9, the variant of method C1 for account codes starting with 5. */
class AlgorithmC1Variant2 extends Algorithm17 {
  override readonly positions: Positions = {
    start: 1,
    end: 9,
    checkDigit: 10,
  };
}

/** Method 17, or a variant of it over positions 1-9 for account codes starting with 5. */
class AlgorithmC1 extends SelectedVariant {
  override readonly name = "C1";

  override getVariant(accountCode: string): WeightedModulus {
    if (validateAccountCode(accountCode).startsWith("5")) {
      return new AlgorithmC1Variant2();
    }
    return new Algorithm17();
  }
}
register("DE")(new AlgorithmC1());

/**
 * Method 52 for account codes with exactly two leading zeros, otherwise method 20.
 *
 * Method 52 checks the account number of the former ESER system, which is built from the
 * bank code and the account code, so unlike the other German methods this one needs the
 * bank code too. An account code rejected by method 52 is checked with method 20 as well.
 */
export class AlgorithmC0 extends Algorithm {
  override readonly name = "C0";
  override readonly accepts = [Component.BANK_CODE, Component.ACCOUNT_CODE];

  static hasTwoLeadingZeros(accountCode: string): boolean {
    return accountCode.startsWith("00") && accountCode[2] !== "0";
  }

  /** Return the method 52 check digit, or an empty string if there is none. */
  computeEser(bankCode: string, accountCode: string): string {
    // Bank code XXX5XXXX and account code 00XPXXXXXX give the ESER account number
    // XXXX-XP-XXXXXX, with the leading zeros of the last part dropped.
    return eserCheckDigit(
      `${bankCode.slice(4, 8)}${accountCode[2]}`,
      accountCode.slice(4).replace(ZERO_PLUS_START_REGEX, ""),
    );
  }

  compute(components: string[]): string {
    const [bankCode, accountCode] = components;
    if (AlgorithmC0.hasTwoLeadingZeros(validateAccountCode(accountCode))) {
      return this.computeEser(bankCode, accountCode);
    }
    return new Algorithm20().compute([accountCode]);
  }

  override validate(components: string[], expected: string): boolean {
    const [bankCode, accountCode] = components;
    if (
      AlgorithmC0.hasTwoLeadingZeros(validateAccountCode(accountCode)) &&
      this.computeEser(bankCode, accountCode) === accountCode[3]
    ) {
      return true;
    }
    return new Algorithm20().validate([accountCode], expected);
  }

  override solve(components: string[]): string[] | null {
    // Method 20 applies to every account code and always yields a check digit.
    const [bankCode, accountCode] = components;
    const solved = new Algorithm20().solve([accountCode]);
    return solved === null ? null : [bankCode, ...solved];
  }
}
register("DE")(new AlgorithmC0());

/** Method 22, then method 00, then method 04. */
class AlgorithmC2 extends FallbackVariants {
  override readonly name = "C2";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm22, Algorithm00, Algorithm04];
}
register("DE")(new AlgorithmC2());

/** Method 58 for account codes starting with 9, method 00 for all others. */
class AlgorithmC3 extends SelectedVariant {
  override readonly name = "C3";

  override getVariant(accountCode: string): WeightedModulus {
    if (validateAccountCode(accountCode).startsWith("9")) {
      return new Algorithm58();
    }
    return new Algorithm00();
  }
}
register("DE")(new AlgorithmC3());

class AlgorithmC5Variant4 extends AcceptedRanges {
  override readonly name = "C5.Variant4";
  override readonly ranges: readonly AccountCodeRange[] = [
    [30_000_000, 60_000_000],
    [7_000_000_000, 7_100_000_000],
    [8_500_000_000, 8_600_000_000],
  ];
}

/**
 * The length and leading digits of the account code pick the variant.
 *
 * - 6-digit account codes with 1 to 8 at position 5, and 9-digit ones with 1 to 8 at
 *   position 2: method 75.
 * - 10-digit account codes starting with 1, 4, 5, 6 or 9: method 29.
 * - 10-digit account codes starting with 3: method 00.
 * - 8-digit account codes with 3, 4 or 5 at position 3, and 10-digit ones starting with 70
 *   or 85: method 09.
 *
 * All other account codes are invalid.
 */
class AlgorithmC5 extends SelectedVariant {
  override readonly name = "C5";

  override getVariant(accountCode: string): Algorithm | null {
    const number = Number(validateAccountCode(accountCode));
    if ((number >= 100_000 && number < 900_000) || (number >= 100_000_000 && number < 900_000_000)) {
      return new Algorithm75();
    }
    if ("14569".includes(accountCode[0])) {
      return new Algorithm29();
    }
    if (accountCode.startsWith("3")) {
      return new Algorithm00();
    }
    const variant4 = new AlgorithmC5Variant4();
    if (variant4.contains(accountCode)) {
      return variant4;
    }
    return null;
  }
}
register("DE")(new AlgorithmC5());

/** Method 63, then method 06. */
class AlgorithmC7 extends FallbackVariants {
  override readonly name = "C7";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm63, Algorithm06];
}
register("DE")(new AlgorithmC7());

/** Method 00, then method 04, then method 07. */
class AlgorithmC8 extends FallbackVariants {
  override readonly name = "C8";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm04, Algorithm07];
}
register("DE")(new AlgorithmC8());

/** Method 00, then method 07. */
class AlgorithmC9 extends FallbackVariants {
  override readonly name = "C9";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm07];
}
register("DE")(new AlgorithmC9());

/** Method 09 for account codes starting with 57, method 20 for all others. */
class AlgorithmD0 extends SelectedVariant {
  override readonly name = "D0";

  override getVariant(accountCode: string): Algorithm {
    if (validateAccountCode(accountCode).startsWith("57")) {
      return new Algorithm09();
    }
    return new Algorithm20();
  }
}
register("DE")(new AlgorithmD0());

/** Method 95, then method 00, then method 68. */
class AlgorithmD2 extends FallbackVariants {
  override readonly name = "D2";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm95, Algorithm00, Algorithm68];
}
register("DE")(new AlgorithmD2());

/** Method 07, then method 03, then method 00. */
class AlgorithmD6 extends FallbackVariants {
  override readonly name = "D6";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm07, Algorithm03, Algorithm00];
}
register("DE")(new AlgorithmD6());

/** Method 00, but the check digit is the last digit of the sum instead of its complement. */
class AlgorithmD7 extends Algorithm00 {
  override readonly name = "D7";
  override readonly minuend = null;
}
register("DE")(new AlgorithmD7());

class AlgorithmD8Variant2 extends AcceptedRanges {
  override readonly name = "D8.Variant2";
  override readonly ranges: readonly AccountCodeRange[] = [[10_000_000, 100_000_000]];
}

/**
 * Method 00 from account code 1000000000, method 09 from 0010000000 to 0099999999.
 *
 * Account codes in neither range are invalid.
 */
class AlgorithmD8 extends SelectedVariant {
  override readonly name = "D8";

  override getVariant(accountCode: string): Algorithm | null {
    if (Number(validateAccountCode(accountCode)) >= 1_000_000_000) {
      return new Algorithm00();
    }
    const variant2 = new AlgorithmD8Variant2();
    if (variant2.contains(accountCode)) {
      return variant2;
    }
    return null;
  }
}
register("DE")(new AlgorithmD8());

/** Method 00 with 7 added to the sum. */
class AlgorithmE0 extends Algorithm00 {
  override readonly name = "E0";

  override computeWeightedSum(digits: string): number {
    return super.computeWeightedSum(digits) + 7;
  }
}
register("DE")(new AlgorithmE0());

/** Method 00, then method 21. */
class AlgorithmE3 extends FallbackVariants {
  override readonly name = "E3";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm00, Algorithm21];
}
register("DE")(new AlgorithmE3());

/** Method 02, then method 00. */
class AlgorithmE4 extends FallbackVariants {
  override readonly name = "E4";
  override readonly variants: readonly AlgorithmClass[] = [Algorithm02, Algorithm00];
}
register("DE")(new AlgorithmE4());
