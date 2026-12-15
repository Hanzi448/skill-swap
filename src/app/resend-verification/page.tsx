import { AuthScreen } from "@/features/auth/auth-screen";

export const metadata = { title: "Resend verification" };
export default function ResendVerificationPage() { return <AuthScreen mode="resend" />; }
