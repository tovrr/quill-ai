import type { UIMessage } from "ai";
import { parseBuilderArtifact, type BuilderArtifactType } from "@/lib/builder/artifacts";

export interface CreationVersion {
  /** The answer that holds it. */
  messageId: string;
  /** The whole answer, as the Canvas takes it. */
  text: string;
  /** The place of the answer in the chat. */
  at: number;
}

/** What the chat made, with its versions from the first to the latest. */
export interface ChatCreation {
  type: BuilderArtifactType;
  /** Empty when the creation has none. */
  title: string;
  versions: CreationVersion[];
}

/** Which version an answer holds. */
export interface VersionPlace {
  creation: ChatCreation;
  /** From 1. */
  number: number;
  isLatest: boolean;
}

type Head = Pick<ChatCreation, "type" | "title">;

/** An answer does not change once written, and a long one is slow to read. */
const heads = new WeakMap<UIMessage, Head | null>();

function headOf(message: UIMessage, text: string): Head | null {
  const known = heads.get(message);
  if (known !== undefined) return known;
  const artifact = parseBuilderArtifact(text);
  const head = artifact && { type: artifact.type, title: artifact.title?.trim() ?? "" };
  heads.set(message, head);
  return head;
}

/**
 * The creations of a chat, in the order of their first version. Two answers are versions of one
 * creation when their type and title are the same; without a title, each stays on its own.
 * `messages` leaves out the answer being written.
 */
export function chatCreations(messages: readonly UIMessage[], textOf: (message: UIMessage) => string): ChatCreation[] {
  const creations: ChatCreation[] = [];
  for (const [at, message] of messages.entries()) {
    if (message.role !== "assistant") continue;
    const text = textOf(message);
    const head = headOf(message, text);
    if (!head) continue;
    const version = { messageId: message.id, text, at };
    const same = head.title ? creations.find(({ type, title }) => type === head.type && title === head.title) : undefined;
    if (same) same.versions.push(version);
    else creations.push({ ...head, versions: [version] });
  }
  return creations;
}

/** The creation written last. */
export function lastCreation(creations: readonly ChatCreation[]): ChatCreation | undefined {
  const writtenAt = ({ versions }: ChatCreation) => versions[versions.length - 1].at;
  return creations.reduce<ChatCreation | undefined>((last, one) => (last && writtenAt(last) > writtenAt(one) ? last : one), undefined);
}

function findPlace(creations: readonly ChatCreation[], isIt: (version: CreationVersion) => boolean): VersionPlace | null {
  for (const creation of creations) {
    // The latest first: two versions can hold the same text.
    const index = creation.versions.findLastIndex(isIt);
    if (index >= 0) return { creation, number: index + 1, isLatest: index === creation.versions.length - 1 };
  }
  return null;
}

export function versionOfMessage(creations: readonly ChatCreation[], messageId: string): VersionPlace | null {
  return findPlace(creations, (version) => version.messageId === messageId);
}

export function versionOfText(creations: readonly ChatCreation[], text: string): VersionPlace | null {
  return findPlace(creations, (version) => version.text === text);
}
