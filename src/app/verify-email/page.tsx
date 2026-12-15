import { AuthScreen } from "@/features/auth/auth-screen";

export const metadata = { title: "Verify email" };
export default function VerifyEmailPage() { return <AuthScreen mode="verify" />; }
