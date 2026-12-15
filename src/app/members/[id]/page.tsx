import { PublicMember } from "@/features/marketplace/marketplace";

export const metadata = { title: "Member profile" };
export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) { return <PublicMember id={(await params).id} />; }
