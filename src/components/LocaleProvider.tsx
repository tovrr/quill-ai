"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useAndroidApp } from "@/components/AndroidApp";
import { withoutUpgrade } from "@/lib/mobile-app";
import { answerText, runText, sharedMediaText, systemText } from "@/lib/i18n/system-texts";
import { dateLocale, planText, translate, type Locale, type Message, type Messages, type Translate } from "@/lib/i18n/translate";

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
  const inAndroidApp = useAndroidApp();
  return useCallback((text, fallback) => systemText(messages, inAndroidApp ? withoutUpgrade(text) : text, fallback), [messages, inAndroidApp]);
}

/** For the text of an answer, which can end with a notice. */
export function useAnswerText(): (text: string) => string {
  const messages = useContext(MessagesContext);
  const inAndroidApp = useAndroidApp();
  return useCallback((text) => answerText(messages, inAndroidApp ? withoutUpgrade(text) : text), [messages, inAndroidApp]);
}

/** For the result of an Autopilot run, which can start or end with a notice. */
export function useRunText(): (text: string) => string {
  const messages = useContext(MessagesContext);
  const inAndroidApp = useAndroidApp();
  return useCallback((text) => runText(messages, inAndroidApp ? withoutUpgrade(text) : text), [messages, inAndroidApp]);
}

/** The language of the app. Only the French pages carry messages. */
export function useLocale(): Locale {
  return useContext(MessagesContext) ? "fr" : "en";
}

/** For dates. */
export function useDateLocale(): string | undefined {
  return dateLocale(useLocale());
}

/** For the text of a message on the public page of a shared chat. */
export function useSharedMediaText(): (text: string) => string {
  const messages = useContext(MessagesContext);
  return useCallback((text) => sharedMediaText(messages, text), [messages]);
}
