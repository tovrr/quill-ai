import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TemplateGallery } from "@/components/templates/TemplateGallery";
import { templateChatPath, templates } from "@/lib/builder/templates";

const page = vi.hoisted(() => ({ push: vi.fn(), view: "grid", templates: [] as unknown[] }));

// The gallery as it is once the list has arrived, without a browser.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    if (Array.isArray(initial)) return [page.templates, vi.fn()];
    if (initial === true) return [false, vi.fn()]; // loading
    return [initial === "grid" ? page.view : initial, vi.fn()];
  },
  useEffect: () => undefined,
  useCallback: (callback: unknown) => callback,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: page.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/LocaleProvider", async () => {
  const { translate } = await import("@/lib/i18n/translate");
  return { useT: () => (message: string, values?: Record<string, string | number>) => translate(null, message, values) };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

type Clickable = ReactElement<{ onClick?: () => void; children?: ReactNode }>;

/** The card or the row of a template: the clickable element that carries its id as key. */
function entry(node: ReactNode, id: string): Clickable | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    const element = child as Clickable;
    if (element.props.onClick && String(element.key).endsWith(id)) return element;
    const inside = entry(element.props.children, id);
    if (inside) return inside;
  }
}

beforeEach(() => {
  page.push.mockClear();
  page.templates = templates;
});

describe.each(["grid", "list"])("a click on a template in the %s", (view) => {
  it.each(templates.map((template) => [template.id, template] as const))("opens the chat with its request: %s", (id, template) => {
    page.view = view;
    const clicked = entry(TemplateGallery({}), id);
    expect(clicked).toBeDefined();
    clicked?.props.onClick?.();
    expect(page.push.mock.calls).toEqual([[templateChatPath(template)]]);
  });
});
