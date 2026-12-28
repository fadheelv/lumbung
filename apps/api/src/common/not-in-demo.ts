import { CanActivate, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { ENV, type Env } from "./env";

/** In the public demo everybody shares three accounts, so nobody may lock the next visitor out. */
@Injectable()
export class NotInDemo implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(): boolean {
    if (this.env.DEMO_MODE) throw new ForbiddenException("Di versi demo, akun dan kata sandi tidak bisa diubah.");
    return true;
  }
}
