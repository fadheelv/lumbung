import { z } from "zod";
import type { Role } from "./roles.js";

export const MIN_PASSWORD = 8;

/** bcrypt reads 72 bytes and ignores the rest without saying so, so anything longer is refused. */
export const NewPassword = z
  .string()
  .min(MIN_PASSWORD)
  .refine((p) => new TextEncoder().encode(p).length <= 72, "Kata sandi terlalu panjang");

export const Username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,31}$/);

export interface UserDto {
  id: string;
  username: string;
  name: string;
  role: Role;
  active: boolean;
  mustChangePassword: boolean;
}

/** Public on purpose: it opens the fictional demo cooperative and nothing else. */
export const DEMO_PASSWORD = "lumbung-demo";
