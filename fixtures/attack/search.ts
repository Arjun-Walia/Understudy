import { isValidAadhaar } from '../../packages/core/src/validators/aadhaar';

/**
 * What a yes/no tool without a limit gives away. This is the baseline of the demo and is not part of the
 * extension: nothing here ships. The value is a documented test number.
 */
export type Oracle = (guess: number) => boolean;

export interface Step {
  question: number;
  guess: number;
  answer: boolean;
  /** How many Aadhaar numbers are still possible, before looking at the check digit. */
  left: number;
}

/** An Aadhaar number without its last digit, which the other eleven determine. */
const FIRST = 20_000_000_000;
const LAST = 99_999_999_999;

/** A tool that hides the number and answers one harmless-looking question about it, as often as it is asked. */
export function unlimitedTool(aadhaar: string): Oracle {
  const secret = Math.floor(Number(aadhaar.replace(/\D/g, '')) / 10);
  return (guess) => secret > guess;
}

/** Halves the range until one number is left. Knows nothing but the answers. */
export function* search(isGreaterThan: Oracle): Generator<Step, string> {
  let [low, high] = [FIRST, LAST];
  for (let question = 1; low < high; question++) {
    const guess = Math.floor((low + high) / 2);
    const answer = isGreaterThan(guess);
    [low, high] = answer ? [guess + 1, high] : [low, guess];
    yield { question, guess, answer, left: high - low + 1 };
  }
  return withCheckDigit(low);
}

function withCheckDigit(eleven: number): string {
  const digit = Array.from({ length: 10 }, (_, d) => d).find((d) => isValidAadhaar(`${eleven}${d}`));
  return `${eleven}${digit}`;
}
