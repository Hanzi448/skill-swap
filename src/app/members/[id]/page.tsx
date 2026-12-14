import { PublicMember } from "@/features/marketplace/marketplace";
export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) { return <PublicMember id={(await params).id} />; }
