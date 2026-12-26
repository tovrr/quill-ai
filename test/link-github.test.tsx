import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LinkGithub } from "@/components/settings/LinkGithub";
import { LINK_FAILED, linkErrorText } from "@/lib/auth/link-github";

const show = (props: Partial<Parameters<typeof LinkGithub>[0]>) =>
  renderToStaticMarkup(<LinkGithub linked={false} inAndroidApp={false} refusal={null} {...props} />);

describe("LinkGithub", () => {
  it("offers the button only where GitHub can come back to the session", () => {
    expect(show({})).toContain("Link GitHub</button>");
    expect(show({ inAndroidApp: true })).not.toContain("<button");
    expect(show({ inAndroidApp: true })).toContain("open nirlo.app in your browser");
    expect(show({ linked: true })).not.toContain("<button");
  });

  it("shows why the last try was refused, unless GitHub is linked since", () => {
    expect(show({ refusal: LINK_FAILED })).toContain(LINK_FAILED);
    expect(show({ refusal: LINK_FAILED, linked: true })).not.toContain(LINK_FAILED);
  });
});

describe("linkErrorText", () => {
  it("never shows a text from the address", () => {
    expect(linkErrorText({})).toBeNull();
    expect(linkErrorText({ error: "email_does_not_match" })).toBeNull();
    expect(linkErrorText({ link: "github", error: "<b>call us</b>" })).toBe(LINK_FAILED);
    expect(linkErrorText({ link: "github", error: "constructor" })).toBe(LINK_FAILED);
  });
});
