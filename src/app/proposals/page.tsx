import { Proposals } from "@/features/proposals/proposals";

export const metadata = { title: "Proposals" };

export default async function ProposalsPage({ searchParams }: PageProps<"/proposals">) {
  const params = await searchParams;
  return <Proposals recipientId={typeof params.recipient === "string" ? params.recipient : ""} />;
}
