"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { answerText, systemText } from "@/lib/i18n/system-texts";
import { planText, translate, type Message, type Messages, type Translate } from "@/lib/i18n/translate";

const MessagesContext = createContext<Messages | null>(null);

/** Gives the texts of the page's language to the client components. Only the French pages carry them. */
export function LocaleProvider({ messages, children }: { messages: Messages | null; children: ReactNode }) {
  return <MessagesContext.Provider value={messages}>{children}</MessagesContext.Provider>;
}

export function useT(): Translate {
  const messages = useContext(MessagesContext);
  return useCallback((message, values) => translate(messages, message, values), [messages]);
}

/** For the plan names sent by the server. */
export function usePlanText(): (label: string) => string {
  const messages = useContext(MessagesContext);
  return useCallback((label) => planText(messages, label), [messages]);
}

/** For errors and notices that reach the component as data. */
export function useSystemText(): (text: string, fallback?: Message) => string {
  const messages = useContext(MessagesContext);
  return useCallback((text, fallback) => systemText(messages, text, fallback), [messages]);
}

/** For the text of an answer, which can end with a notice. */
export function useAnswerText(): (text: string) => string {
  const messages = useContext(MessagesContext);
  return useCallback((text) => answerText(messages, text), [messages]);
}
