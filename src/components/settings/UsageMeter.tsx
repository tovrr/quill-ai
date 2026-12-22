/** A labelled usage bar. `alert` turns it amber. */
export function UsageMeter({
  label,
  value,
  percent,
  hint,
  alert = false,
}: {
  label: string;
  value: string;
  percent: number;
  hint: string;
  alert?: boolean;
}) {
  const width = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div className="px-5 py-4">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-quill-muted">{value}</span>
      </div>
      <div
        className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-quill-border"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={width}
        aria-valuetext={value}
      >
        <div className={`h-full rounded-full ${alert ? "bg-quill-yellow" : "bg-quill-text"}`} style={{ width: `${width}%` }} />
      </div>
      <p className="mt-2.5 text-[13px] text-quill-muted">{hint}</p>
    </div>
  );
}
