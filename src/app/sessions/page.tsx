import { Sessions } from "@/features/sessions/sessions";

export const metadata = { title: "Sessions" };

export default async function SessionsPage({ searchParams }: PageProps<"/sessions">) {
  const params = await searchParams;
  return <Sessions proposalId={typeof params.proposal === "string" ? params.proposal : ""} sessionId={typeof params.session === "string" ? params.session : ""} />;
}
