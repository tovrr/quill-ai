"use client";

import { Fragment } from "react";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import { useT } from "@/components/LocaleProvider";
import { ARTIFACT_KIND_LABELS } from "@/components/agent/RealMessageBubble";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { lastCreation, type ChatCreation, type VersionPlace } from "@/lib/builder/creation-versions";

/** The creations of the chat and their versions, the latest first. Nothing when there is no choice. */
export function CanvasVersionMenu({
  creations,
  open,
  onOpen,
}: {
  creations: readonly ChatCreation[];
  open: VersionPlace;
  onOpen: (text: string) => void;
}) {
  const t = useT();
  if (creations.length < 2 && open.creation.versions.length < 2) return null;
  const { number, creation } = open;
  const total = creation.versions.length;
  const label = t("Version {n} of {total}", { n: number, total });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t("Versions and creations: {current}", { current: label })}
          className="h-8 shrink-0 gap-1 whitespace-nowrap rounded-lg px-2 text-[11px]"
        >
          <span className="hidden 2xl:inline">{label}</span>
          <span className="2xl:hidden">{`${number}/${total}`}</span>
          <ChevronDownIcon className="h-3 w-3" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto">
        <DropdownMenuLabel className="text-xs font-normal text-quill-muted">{t("Creations in this chat")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={creation.versions[number - 1].messageId}
          onValueChange={(id) => {
            const version = creations.flatMap(({ versions }) => versions).find(({ messageId }) => messageId === id);
            if (version) onOpen(version.text);
          }}
        >
          {creations.map(({ type, title, versions }, index) => (
            <Fragment key={versions[0].messageId}>
              {index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="truncate">{title || t(ARTIFACT_KIND_LABELS[type])}</DropdownMenuLabel>
              {versions
                .map(({ messageId }, at) => (
                  <DropdownMenuRadioItem key={messageId} value={messageId} className="max-md:min-h-11">
                    {t("Version {n}", { n: at + 1 })}
                    {at === versions.length - 1 && versions.length > 1 && (
                      <span className="ml-auto pl-3 text-xs text-quill-muted">{t("Latest")}</span>
                    )}
                  </DropdownMenuRadioItem>
                ))
                .reverse()}
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Says what a change is about when the last creation of the chat is not on screen. With another
 * creation open, the builder gets both its title and the whole chat: only the user can settle it.
 */
export function OldVersionNotice({
  creations,
  open,
  onOpen,
}: {
  creations: readonly ChatCreation[];
  open: VersionPlace;
  onOpen: (text: string) => void;
}) {
  const t = useT();
  const last = lastCreation(creations);
  const isLastCreation = last === open.creation;
  if (!last || (isLastCreation && open.isLatest)) return null;
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-quill-border bg-quill-honey-soft px-4 py-2 text-xs text-quill-honey-text"
    >
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere">
        {isLastCreation
          ? t("This is an older version. The changes you ask for start from version {n}.", { n: last.versions.length })
          : t("The latest creation in this chat is “{title}”. In your message, say which one to change.", {
              title: last.title || t(ARTIFACT_KIND_LABELS[last.type]),
            })}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onOpen(last.versions[last.versions.length - 1].text)}
        className="shrink-0 rounded-lg max-md:min-h-11"
      >
        {isLastCreation ? t("Back to the latest version") : t("Open the latest creation")}
      </Button>
    </div>
  );
}
