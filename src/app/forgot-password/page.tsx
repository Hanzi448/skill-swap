import { AuthScreen } from "@/features/auth/auth-screen";

export const metadata = { title: "Forgot password" };
export default function ForgotPasswordPage() { return <AuthScreen mode="forgot" />; }
