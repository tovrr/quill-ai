"use client";

import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { formatSearchesLeft, WEB_SEARCH_OFFER_TEXT, type WebSearchQuota } from "@/lib/chat/web-search-offer";

type WebSearchOfferCardProps = {
  question: string;
  quota: WebSearchQuota | null;
  onSearch: () => void;
  onSkip: () => void;
};

/** Asks a free account before a research message uses one of its daily web searches. */
export function WebSearchOfferCard({ question, quota, onSearch, onSkip }: WebSearchOfferCardProps) {
  const left = formatSearchesLeft(quota);
  return (
    <div
      role="group"
      aria-label={WEB_SEARCH_OFFER_TEXT.title}
      className="mx-auto w-full max-w-[52rem] rounded-2xl border border-quill-border bg-quill-surface px-4 py-3"
    >
      <div className="flex items-start gap-3">
        <GlobeAltIcon className="mt-0.5 h-5 w-5 shrink-0 text-quill-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-quill-text">{WEB_SEARCH_OFFER_TEXT.title}</p>
          {left && <p className="text-xs text-quill-muted">{left}</p>}
          <p className="mt-1 line-clamp-2 break-words text-xs text-quill-muted">“{question}”</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="sm" className="min-h-11 pointer-fine:min-h-8" onClick={onSearch}>
              {WEB_SEARCH_OFFER_TEXT.search}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="min-h-11 pointer-fine:min-h-8"
              onClick={onSkip}
            >
              {WEB_SEARCH_OFFER_TEXT.skip}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
