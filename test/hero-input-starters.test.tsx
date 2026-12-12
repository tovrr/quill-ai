// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { HeroInput, STARTER_PROMPTS } from "@/components/HeroInput";

afterEach(() => {
  cleanup();
});

describe("HeroInput starter prompts", () => {
  it.each(STARTER_PROMPTS)("a click on '$label' fills the input and focuses it", ({ label, prompt }) => {
    render(<HeroInput />);
    const input = screen.getByLabelText("Describe your task") as HTMLTextAreaElement;
    expect(input.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(input.value).toBe(prompt);
    expect(document.activeElement).toBe(input);
  });
});
