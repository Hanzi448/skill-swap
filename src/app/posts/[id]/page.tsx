import { PublicPost } from "@/features/marketplace/marketplace";

export const metadata = { title: "Post details" };
export default async function PostPage({ params }: { params: Promise<{ id: string }> }) { return <PublicPost id={(await params).id} />; }
