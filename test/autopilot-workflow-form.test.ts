import { describe, expect, it } from "vitest";
import { afterDelete, closeForm, openNewForm, startEdit, type WorkflowForm } from "@/lib/autopilot/workflow-form";

const fields = (name: string) => ({ name, prompt: `Write ${name}`, cronExpression: "0 8 * * *", timezone: "UTC" });
const first = { id: "wf-1", ...fields("first"), status: "active" };
const second = { id: "wf-2", ...fields("second"), status: "paused" };
const draft = fields("draft");
const writing: WorkflowForm<typeof first> = { open: true, fields: draft, editing: null };

describe("the form of the Autopilot page", () => {
  it("shows the workflow to edit, without its status", () => {
    expect(startEdit(writing, first)).toEqual({ open: true, fields: fields("first"), editing: { workflow: first, draft } });
  });

  it("puts the draft of a new workflow back after an edit", () => {
    const editing = { ...startEdit(writing, first), fields: fields("changed") };
    expect(closeForm(editing)).toEqual({ open: false, fields: draft, editing: null });
    expect(openNewForm(editing)).toEqual(writing);
  });

  it("keeps that draft from one edit to another", () => {
    const editing = startEdit({ ...startEdit(writing, first), fields: fields("changed") }, second);
    expect(editing.fields).toEqual(fields("second"));
    expect(closeForm(editing).fields).toEqual(draft);
  });

  it("keeps what is written when a new form is closed and opened again", () => {
    expect(openNewForm(closeForm(writing))).toEqual(writing);
  });

  it("closes when the edited workflow is deleted, and only then", () => {
    const editing = startEdit(writing, first);
    expect(afterDelete(editing, first.id)).toEqual({ open: false, fields: draft, editing: null });
    expect(afterDelete(editing, second.id)).toBe(editing);
    expect(afterDelete(writing, first.id)).toBe(writing);
  });
});
