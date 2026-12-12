import { goneLinkForRequest } from "@/core/content/goneLink";
import { GoneLinkPage } from "@/components/site/GoneLinkPage";
import SiteNotFound from "../not-found";

/**
 * Not-found UI of the catch-all page. Next renders it with EVERY page of this segment (shown only after `notFound()`), without props:
 * a missing entry of a content instance, or a /go link that leads nowhere, gets the "gone link" page; anything else, the site's usual 404.
 */
export default async function NotFound() {
  const view = await goneLinkForRequest();
  return view ? <GoneLinkPage view={view} /> : <SiteNotFound />;
}
