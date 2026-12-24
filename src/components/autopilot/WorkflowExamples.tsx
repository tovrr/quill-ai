import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { WORKFLOW_EXAMPLES, type WorkflowExample } from "@/lib/autopilot/examples";

/** The examples of the empty Autopilot page. Nothing is created: the page fills its form. */
export function WorkflowExamples({ onPick }: { onPick: (example: WorkflowExample) => void }) {
  const t = useT();
  return (
    <section aria-labelledby="autopilot-examples" className="mt-6 w-full max-w-2xl text-left">
      <h2 id="autopilot-examples" className="mb-3 text-sm font-semibold text-quill-text">
        {t("Start from an example")}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {WORKFLOW_EXAMPLES.map((example) => (
          <li key={example.name} className="flex">
            <Button
              type="button"
              variant="outline"
              onClick={() => onPick(example)}
              className="h-auto min-h-11 w-full flex-col items-start justify-start gap-1 whitespace-normal rounded-xl border-quill-border bg-quill-surface p-4 text-left hover:border-quill-border-2 hover:bg-quill-surface-2"
            >
              <span className="text-sm font-medium text-quill-text">{t(example.name)}</span>
              <span className="text-xs font-normal text-quill-muted">{t(example.description)}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
