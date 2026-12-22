"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { signOutToLogin } from "@/lib/auth/sign-out";

export function SignOutButton() {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  return (
    <div>
      <Button
        type="button"
        variant="outline"
        disabled={state === "busy"}
        onClick={async () => {
          setState("busy");
          if (!(await signOutToLogin())) setState("failed");
        }}
      >
        Sign out
      </Button>
      {state === "failed" && (
        <p role="alert" className="mt-2 text-xs text-quill-muted">
          Could not sign out. Please try again.
        </p>
      )}
    </div>
  );
}
