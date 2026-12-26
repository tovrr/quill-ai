import { Suspense } from "react";
import { LoginForm } from "@/components/auth/LoginForm";
import { isGithubSignInEnabled } from "@/lib/auth/github-sign-in";

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm githubEnabled={isGithubSignInEnabled()} />
    </Suspense>
  );
}
