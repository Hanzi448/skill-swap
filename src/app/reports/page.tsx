import { MyReports } from "@/features/moderation/my-reports";

export const metadata = { title: "Your reports" };
export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  const params = await searchParams;
  return <MyReports appealId={typeof params.appeal === "string" ? params.appeal : undefined} />;
}
