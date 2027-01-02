"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftIcon, ComputerDesktopIcon, DevicePhoneMobileIcon } from "@heroicons/react/24/outline";
import { PreviewFrame } from "@/components/agent/PreviewFrame";
import { useLocale, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { onPageRestored } from "@/lib/auth/social-sign-in";
import type { Message } from "@/lib/i18n/translate";
import {
  DAY_NAMES,
  OPEN_DAYS,
  THEMES,
  THEME_TEXT_LIMITS,
  THEME_TRADES,
  defaultThemeValues,
  typedThemeText,
  type OpenDays,
  type Theme,
  type ThemeTrade,
  type ThemeValues,
} from "@/lib/themes/catalog";
import { openTheme, openThemeAsGuest, type ThemeOpening } from "@/lib/themes/open";
import { renderTheme } from "@/lib/themes/render";
import { cn } from "@/lib/utils";

const TRADE_LABELS: Record<ThemeTrade, Message> = { repair: "Repair shop", restaurant: "Restaurant" };

/** Follows `value` once it has stopped changing: a preview starts a whole page again. */
function useSettled<T>(value: T, delay = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** The page at the width of a real screen, made smaller to fit its box. On a phone, `trueSize` shows it as the phone does. */
function ScaledPage({ html, title, width, trueSize, className }: { html: string; title: string; width: number; trueSize?: boolean; className?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = !box || (trueSize && box.width < 500) ? 1 : Math.min(1, box.width / width);
  return (
    <div ref={boxRef} className={cn("relative overflow-hidden", className)}>
      {box && box.width > 0 && (
        <div className="absolute left-0 top-0 origin-top-left" style={{ width: box.width / scale, height: box.height / scale, transform: `scale(${scale})` }}>
          <PreviewFrame key={html} html={html} title={title} className="h-full w-full border-0 bg-white" />
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children(id)}
    </div>
  );
}

/** The gallery of the trade themes, or the trial of `theme`. What is typed is kept from one to the other. */
export function TradeThemes({ theme }: { theme?: Theme }) {
  const [values, setValues] = useState<Omit<ThemeValues, "color">>(() => defaultThemeValues(THEMES[0]));
  const change = (changes: Partial<ThemeValues>) => setValues((before) => ({ ...before, ...changes }));
  return theme ? <ThemeTrial key={theme.id} theme={theme} values={values} onChange={change} /> : <ThemeGallery name={values.name} onName={(name) => change({ name })} />;
}

function ThemeGallery({ name, onName }: { name: string; onName: (name: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [trade, setTrade] = useState<ThemeTrade | "all">("all");
  const shownName = useSettled(name.trim());
  const pages = useMemo(
    () => THEMES.map((theme) => ({ theme, html: renderTheme(theme, { ...defaultThemeValues(theme), name: shownName || theme.exampleName }, locale) })),
    [shownName, locale],
  );

  return (
    <section className="mb-14 space-y-6" aria-label={t("Themes by trade")}>
      <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <h2 className="max-w-xl text-balance text-2xl font-bold md:text-3xl">{t("Choose a theme, Nirlo fits it to your business")}</h2>
        <div className="w-full md:w-80">
          <Field label={t("Name of your business")}>
            {(id) => <Input id={id} value={name} maxLength={THEME_TEXT_LIMITS.name} autoComplete="organization" placeholder={t("Write it, the themes change")} onChange={(event) => onName(event.target.value)} />}
          </Field>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["all", ...THEME_TRADES] as const).map((value) => (
          <Button key={value} className="pointer-coarse:h-11" variant={trade === value ? "default" : "outline"} aria-pressed={trade === value} onClick={() => setTrade(value)}>
            {value === "all" ? t("All") : t(TRADE_LABELS[value])}
          </Button>
        ))}
      </div>
      <div className="grid gap-x-6 gap-y-8 md:grid-cols-2">
        {pages.filter(({ theme }) => trade === "all" || theme.trade === trade).map(({ theme, html }) => (
          <article key={theme.id} className="relative">
            <div inert>
              <ScaledPage html={html} title={t("Preview of the {name} theme", { name: theme.name })} width={1200} className="aspect-4/3 rounded-2xl border border-quill-border bg-quill-surface" />
            </div>
            <div className="mt-3 flex items-center justify-between gap-4">
              <div>
                <h3 className="font-semibold">{theme.name}</h3>
                <p className="text-sm text-quill-muted">{t(TRADE_LABELS[theme.trade])}, {t(theme.style).toLowerCase()}</p>
              </div>
              {/* The button covers the whole card. */}
              <Button className="after:absolute after:inset-0 pointer-coarse:h-11" onClick={() => router.push(`${pathname}?theme=${theme.id}`)}>
                {t("Try {name}", { name: theme.name })}
              </Button>
            </div>
          </article>
        ))}
      </div>
      <hr className="border-quill-border" />
    </section>
  );
}

function ThemeTrial({ theme, values: typed, onChange }: { theme: Theme; values: Omit<ThemeValues, "color">; onChange: (changes: Partial<ThemeValues>) => void }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [color, setColor] = useState(theme.colors[0]);
  const [isPhone, setIsPhone] = useState(false);
  const [state, setState] = useState<"ready" | "opening" | "replace">("ready");
  const [problem, setProblem] = useState<Message | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const values = useMemo(() => ({
    ...typed,
    name: typedThemeText(typed.name),
    city: typedThemeText(typed.city),
    address: typedThemeText(typed.address),
    phone: typedThemeText(typed.phone),
    color,
  }), [typed, color]);
  const shown = useSettled(values);
  const html = useMemo(() => renderTheme(theme, { ...shown, name: shown.name || theme.exampleName }, locale), [theme, shown, locale]);

  useEffect(() => onPageRestored(window, () => setState("ready")), []);

  const show = (opening: ThemeOpening) => {
    // A whole new page: /agent reads the conversation of its address once, before a router.push has changed it.
    if (typeof opening === "object") return window.location.assign(opening.address);
    setState(opening === "replace" ? "replace" : "ready");
    if (opening === "limit") setProblem("You opened many themes today. Try again tomorrow.");
    if (opening === "busy") setProblem("This theme could not be opened right now. Try again in a minute.");
    if (opening === "failed") setProblem("This theme could not be opened. Please try again.");
  };
  const openAsGuest = () => show(openThemeAsGuest(theme, values, locale));

  const open = async () => {
    if (!values.name) {
      setProblem("Write the name of your business first.");
      nameRef.current?.focus();
      return;
    }
    setProblem(null);
    setState("opening");
    show(await openTheme(theme, values, locale));
  };

  const daysLabel = (days: OpenDays) => {
    const names = days.split("-").map((day) => DAY_NAMES[locale][Number(day)]);
    const [first, last] = locale === "fr" ? names.map((name) => name.toLowerCase()) : names;
    return days === "0-6" ? t("Every day|opening") : t("{first} to {last}", { first, last });
  };
  const text = (field: "city" | "address" | "phone", label: Message, autoComplete: string, type = "text") => (
    <Field label={t(label)}>
      {(id) => <Input id={id} type={type} value={typed[field]} maxLength={THEME_TEXT_LIMITS[field]} autoComplete={autoComplete} onChange={(event) => onChange({ [field]: event.target.value })} />}
    </Field>
  );
  const time = (field: "opens" | "closes", label: Message) => (
    <Field label={t(label)}>
      {/* An hour being typed is empty: the page keeps the last whole one. */}
      {(id) => <Input id={id} type="time" value={typed[field]} required onChange={(event) => event.target.value && onChange({ [field]: event.target.value })} />}
    </Field>
  );

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" className="pointer-coarse:h-11" onClick={() => router.push(pathname)}>
          <ArrowLeftIcon className="h-4 w-4" />
          {t("All themes")}
        </Button>
        <h2 className="text-xl font-bold">{theme.name}</h2>
        <span className="text-sm text-quill-muted">{t(TRADE_LABELS[theme.trade])}</span>
        <div className="ml-auto hidden gap-2 md:flex">
          <Button variant={isPhone ? "outline" : "default"} size="icon" aria-pressed={!isPhone} aria-label={t("Computer view")} title={t("Computer view")} onClick={() => setIsPhone(false)}>
            <ComputerDesktopIcon className="h-5 w-5" />
          </Button>
          <Button variant={isPhone ? "default" : "outline"} size="icon" aria-pressed={isPhone} aria-label={t("Phone view")} title={t("Phone view")} onClick={() => setIsPhone(true)}>
            <DevicePhoneMobileIcon className="h-5 w-5" />
          </Button>
        </div>
      </div>
      <div className="grid items-start gap-6 md:grid-cols-[280px_minmax(0,1fr)]">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void open();
          }}
        >
          <Field label={t("Name of your business")}>
            {(id) => <Input id={id} ref={nameRef} value={typed.name} maxLength={THEME_TEXT_LIMITS.name} autoComplete="organization" placeholder={theme.exampleName} onChange={(event) => onChange({ name: event.target.value })} />}
          </Field>
          {text("city", "Town", "address-level2")}
          {text("address", "Address", "street-address")}
          {text("phone", "Phone number", "tel", "tel")}
          <Field label={t("Opening days")}>
            {(id) => (
              <Select value={typed.days} onValueChange={(days: OpenDays) => onChange({ days })}>
                <SelectTrigger id={id}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OPEN_DAYS.map((days) => <SelectItem key={days} value={days}>{daysLabel(days)}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {time("opens", "Opens at")}
            {time("closes", "Closes at")}
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t("Colour")}</legend>
            <div className="flex flex-wrap items-center gap-2">
              {theme.colors.map((value, at) => (
                <Button
                  key={value}
                  type="button"
                  size="icon"
                  aria-label={`${t("Colour")} ${at + 1}`}
                  aria-pressed={color === value}
                  onClick={() => setColor(value)}
                  className={cn("h-9 w-9 rounded-full border-2 border-quill-bg pointer-coarse:h-11 pointer-coarse:w-11", color === value && "ring-2 ring-quill-text")}
                  style={{ backgroundColor: value }}
                />
              ))}
              <Input type="color" aria-label={t("Another colour")} title={t("Another colour")} value={color} onChange={(event) => setColor(event.target.value)} className="h-9 w-12 cursor-pointer p-1 pointer-coarse:h-11" />
            </div>
          </fieldset>
          {state === "replace" ? (
            <div role="alert" className="space-y-3 rounded-xl border border-quill-border p-3 text-sm">
              <p>{t("Without an account, this site replaces your current conversation.")}</p>
              <div className="flex gap-2">
                <Button type="button" className="pointer-coarse:h-11" onClick={openAsGuest}>{t("Replace it")}</Button>
                <Button type="button" className="pointer-coarse:h-11" variant="outline" onClick={() => setState("ready")}>{t("Cancel")}</Button>
              </div>
            </div>
          ) : (
            <Button type="submit" size="lg" className="w-full" disabled={state === "opening"}>
              {state === "opening" ? t("Opening your site...") : t("Use this theme")}
            </Button>
          )}
          {problem && <p role="alert" className="text-sm text-quill-red">{t(problem)}</p>}
          <div className="space-y-2 text-xs text-quill-muted">
            <p>{t("Your site opens in the chat. You then ask for any change in a sentence.")}</p>
            <p>{t("Nirlo makes up no price and no review: what is missing is marked on the page.")}</p>
            <p>{t("The photos are examples. Put your own before you go online.")}</p>
          </div>
        </form>
        <ScaledPage
          html={html}
          title={t("Preview of the {name} theme", { name: theme.name })}
          width={isPhone ? 390 : 1200}
          trueSize
          className={cn("h-[75dvh] w-full rounded-2xl border border-quill-border bg-white md:sticky md:top-20 md:h-[calc(100dvh-7rem)]", isPhone && "mx-auto max-w-[392px]")}
        />
      </div>
    </section>
  );
}
