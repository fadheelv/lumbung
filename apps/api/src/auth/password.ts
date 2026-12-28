import { randomInt } from "node:crypto";
import * as bcrypt from "bcryptjs";

export const hashPassword = (password: string) => bcrypt.hash(password, 10);

/** Without 0/o, 1/l/i: this gets read out loud or copied from a scrap of paper. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Three groups of four, about 59 bits. */
export function temporaryPassword(): string {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${group()}-${group()}-${group()}`;
}
