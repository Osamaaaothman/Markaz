import { Controller, Get, Query } from "@nestjs/common";
import { GlobalSearchService, type SearchHit } from "@erp/core";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { AuthenticatedOnly } from "../identity/authenticated-only.decorator.js";

// Open to every signed-in user: the service returns only the record kinds the user may read.
@Controller("v1")
export class SearchController {
  constructor(private readonly service: GlobalSearchService) {}

  @Get("search")
  @AuthenticatedOnly()
  search(@CurrentUser() actor: CurrentUserPayload, @Query("q") q?: string): Promise<SearchHit[]> {
    return this.service.search(actor.companyId, actor.id, typeof q === "string" ? q : "");
  }
}
