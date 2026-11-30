"use client";

import React, { useEffect } from "react";
import { Home } from "lucide-react";
import { ErrorState } from "@/components/ui/states";

/**
 * Global Error Boundary (Section 2.7 of System Design)
 * Catches client runtime errors and prevents entire screen blanking.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Uncaught application error in route:", error);
  }, [error]);

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6 bg-slate-50">
      <div className="max-w-md w-full">
        <ErrorState
          title="Something went temporarily wrong"
          cause="An unexpected error interrupted this view. Your session and any saved drafts remain secure."
          code={error?.digest}
          onRetry={() => reset()}
          retryLabel="Try again"
          secondaryAction={{
            label: "Return Home",
            href: "/",
            icon: Home,
          }}
        />
      </div>
    </div>
  );
}
