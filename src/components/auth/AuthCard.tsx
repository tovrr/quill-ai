import type { ReactNode } from "react";
import Link from "next/link";
import { QuillLogo } from "@/components/ui/QuillLogo";

/** The frame of the pages around a forgotten password, in the style of /login. */
export function AuthCard({ title, back, children }: { title: string; back: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-quill-bg flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-quill-surface border border-quill-border flex items-center justify-center mb-4">
            <QuillLogo size={28} />
          </div>
          <h1 className="font-[family-name:var(--font-sora)] text-center text-2xl font-semibold tracking-[-0.025em]">{title}</h1>
        </div>
        <div className="bg-quill-surface-2 border border-quill-border rounded-2xl p-6">{children}</div>
        <div className="flex justify-center mt-2">
          <Link href="/login" className="py-3 text-xs text-quill-muted hover:text-quill-text transition-colors">
            {back}
          </Link>
        </div>
      </div>
    </main>
  );
}
