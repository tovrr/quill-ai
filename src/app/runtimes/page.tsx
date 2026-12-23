"use client";
import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

interface Runtime {
  id: string;
  name: string;
  provider: string;
  status: string;
  last_seen_at: string;
  metadata?: Record<string, any>;
}

export default function RuntimesPage() {
  const [runtimes, setRuntimes] = useState<Runtime[]>([]);
  const [selected, setSelected] = useState<Runtime | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/runtimes")
      .then((res) => res.json())
      .then((data) => {
        setRuntimes(data);
        setLoading(false);
      });
  }, []);

  return (
    <div className="min-h-screen bg-quill-bg px-4 py-6 text-quill-text sm:px-6">
      <div className="mx-auto flex max-w-5xl flex-col gap-8 md:flex-row">
        <div className="min-w-0 md:w-80 md:shrink-0">
          <h1 className="text-lg font-semibold">Runtimes</h1>
          {loading ? (
            <p className="mt-3 text-sm text-quill-muted">Loading...</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {runtimes.map((rt) => (
                <li key={rt.id}>
                  <Button
                    type="button"
                    variant="outline"
                    aria-pressed={selected?.id === rt.id}
                    onClick={() => setSelected(rt)}
                    className={`h-auto min-h-11 w-full flex-wrap justify-start gap-0 whitespace-normal rounded-lg border bg-quill-surface px-3 py-2 text-left text-sm wrap-anywhere ${
                      selected?.id === rt.id ? "border-quill-accent font-semibold" : "border-quill-border"
                    }`}
                  >
                    {rt.name}
                    <span className={`ml-1 ${rt.status === "online" ? "text-quill-green" : "text-quill-muted"}`}>●</span>
                    <span className="ml-2 text-xs text-quill-muted">{rt.last_seen_at}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Details</h2>
          {selected ? (
            <pre className="mt-3 overflow-x-auto rounded-lg border border-quill-border bg-quill-surface p-4 text-xs">
              {JSON.stringify(selected, null, 2)}
            </pre>
          ) : (
            <p className="mt-3 text-sm text-quill-muted">Select a runtime to view details.</p>
          )}
        </div>
      </div>
    </div>
  );
}
