import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from "@nestjs/common";
import { Rupiah } from "@lumbung/shared";
import { z } from "zod";
import { CurrentUser, Roles, type AuthUser } from "../common/auth-user";
import { ZodPipe } from "../common/zod.pipe";
import { CatalogService } from "./catalog.service";

const ProductFields = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(20),
  // The column is int32; without a ceiling a typo with extra zeros is a 500 instead of a clear refusal.
  salePrice: Rupiah.nonnegative().max(1_000_000_000),
  lowStockAt: z.number().int().min(0).max(100_000).optional(),
  active: z.boolean().optional(),
});
const ProductPatch = ProductFields.partial().strict().refine((p) => Object.keys(p).length > 0, "Tidak ada yang diubah");
const MemberBody = z.object({ memberNo: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(80) }).strict();
const MemberPatch = MemberBody.extend({ active: z.boolean() }).partial().strict().refine((p) => Object.keys(p).length > 0, "Tidak ada yang diubah");

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("products")
  listProducts(@CurrentUser() user: AuthUser) {
    return this.catalog.listProducts(user);
  }

  @Roles("BENDAHARA")
  @Post("products")
  createProduct(@CurrentUser() user: AuthUser, @Body(new ZodPipe(ProductFields.strict())) body: z.infer<typeof ProductFields>) {
    return this.catalog.createProduct(user, body);
  }

  @Roles("BENDAHARA")
  @Patch("products/:id")
  updateProduct(
    @CurrentUser() user: AuthUser,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(ProductPatch)) body: z.infer<typeof ProductPatch>,
  ) {
    return this.catalog.updateProduct(user, id, body);
  }

  @Get("members")
  listMembers(@CurrentUser() user: AuthUser) {
    return this.catalog.listMembers(user);
  }

  @Roles("BENDAHARA")
  @Post("members")
  createMember(@CurrentUser() user: AuthUser, @Body(new ZodPipe(MemberBody)) body: z.infer<typeof MemberBody>) {
    return this.catalog.createMember(user, body);
  }

  @Roles("BENDAHARA")
  @Patch("members/:id")
  updateMember(
    @CurrentUser() user: AuthUser,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(MemberPatch)) body: z.infer<typeof MemberPatch>,
  ) {
    return this.catalog.updateMember(user, id, body);
  }
}
