import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

// Reachable only with a session from the recovery link (the proxy sends
// signed-out visitors to /sign-in).
export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
