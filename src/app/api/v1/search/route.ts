import { db } from "@/lib/server/db";
import { createMemberDiscoveryHandler } from "@/lib/server/marketplace/discovery";
import { marketplaceRoute } from "@/lib/server/marketplace/route";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const [members, posts] = await Promise.all([createMemberDiscoveryHandler(db)(request), marketplaceRoute("posts")(request)]);
  if (!members.ok) return members;
  if (!posts.ok) return posts;
  const memberResults = await members.json(), postResults = await posts.json();
  return Response.json({ data: { members: memberResults.data, posts: postResults.data }, meta: { members: memberResults.meta, posts: postResults.meta } }, { headers: { "Cache-Control": "no-store" } });
}
