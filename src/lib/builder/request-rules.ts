/** Added to every builder call, so that no pass (draft, critic, rewrite, retry) drifts from the request. */
export const REQUEST_FIDELITY_RULES = [
  "Follow the user request:",
  "- Include every element the request names, with its real behaviour: a counter counts, a form checks its fields, a tab switches. In a page, put that logic in inline <script> code.",
  "- When the request says what the artifact contains, build exactly that, even for a landing page: no extra menu, features, pricing, testimonials or footer. A short request gets a short page.",
  "- Only when the request leaves the content open, choose the sections yourself.",
  "- Every button and link does what its label says: it scrolls to a section, opens a form, changes the data or shows a message.",
  "- Messages and questions appear inside the page: the preview does not open the browser's own alert, confirm and prompt boxes.",
  "- In the code, a text with an apostrophe goes in double quotes.",
  "- When the request changes an existing artifact, keep the parts it does not mention.",
].join("\n");

/** "Next.js", "nextjs14", "next-js". Not "Next JS": "my next JS game" is written the same, so the model decides. */
export const namesNextJs = (text: string) => /next[.-]?js/i.test(text);

/** The project answers of the model that could not be read had objects where the text of a file goes. */
export const PROJECT_FILES_RULE =
  "In payload.files, every key is a file path and every value is one JSON string with the full text of that file. package.json and tsconfig.json too: write their text as an escaped string, never as an object, and never wrap a file in an object.";

/** For a request that names Tailwind: the preview and the saved file get the CSS of the classes (page-tailwind.ts). */
export const TAILWIND_PAGE_RULES = [
  "Tailwind in a type=page artifact:",
  "- Put Tailwind utility classes on the elements and load <script src=\"https://cdn.tailwindcss.com\"></script> in the head. Nirlo adds the CSS of the classes itself, so this one CDN is allowed.",
  "- Never write or copy the CSS of Tailwind classes by hand. Use a <style> block only for what Tailwind lacks, such as keyframes.",
];

export const PAGE_QUALITY_RULES = [
  "Page quality requirements:",
  "- Return a complete, polished page (not a skeleton).",
  "- Build as a single one-page prototype by default.",
  "- If the page has navigation, keep it on the same page using hash anchors to its own sections.",
  "- Do not use internal route links like /about or /contact in prototype buttons/nav.",
  "- If an external link is necessary, use target='_blank' and rel='noopener noreferrer'.",
  "- Mobile-first responsive layout, then desktop enhancement.",
  "- If the page has a header/nav or a footer, make it fully responsive from the first render (no desktop-only assumptions).",
  "- Ensure tap targets are mobile-friendly and actions remain usable at 320px width.",
  "- Include clear visual hierarchy, meaningful typography scale, and strong spacing rhythm.",
  "- Use at least one intentional motion effect (subtle reveal, hover, or transition) without over-animating.",
  "- For a landing page whose content is left open, use practical sections: hero, social proof, features, CTA.",
  "- Give each section the page has a stable id and a matching data-quill-section attribute (e.g. id='hero' data-quill-section='hero') for targeted edits.",
  "- Preserve existing section ids/data-quill-section markers across refinements unless explicitly asked to restructure.",
  "- Light text needs a dark background colour set on the same element or on its section: a decorative image, an SVG or a gradient of light tones behind it is not enough.",
  "- Ensure accessible contrast, semantic HTML landmarks, and visible focus styles.",
  "- Avoid placeholder copy like lorem ipsum unless explicitly requested.",
];
