import { beforeEach, expect, it, vi } from "vitest";
import { DELETE_CONFIRMATION } from "@/lib/account/deletion-messages";

const { deleteAccount, language } = vi.hoisted(() => ({ deleteAccount: vi.fn(async () => null), language: { locale: "en" } }));
// There is no DOM in the tests: the form is called as a function, with the confirmation already typed.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [initial === "" ? DELETE_CONFIRMATION : initial, vi.fn()],
}));
vi.mock("@/components/LocaleProvider", () => ({ useLocale: () => language.locale, useT: () => (text: string) => text }));
vi.mock("@/lib/account/delete-account", () => ({ deleteAccount }));
vi.mock("@/lib/auth/sign-out", () => ({ signOutToLogin: vi.fn() }));

import { DeleteAccount } from "@/components/settings/DeleteAccount";

beforeEach(() => deleteAccount.mockClear());

it.each(["en", "fr"])("the deletion form passes the language of the app: %s", (locale) => {
  language.locale = locale;
  DeleteAccount({ initiallyOpen: true }).props.onSubmit({ preventDefault: vi.fn() });
  expect(deleteAccount).toHaveBeenCalledExactlyOnceWith(locale);
});
