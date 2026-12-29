import { editableFields, type WorkflowFields } from "@/lib/autopilot/edit-workflow";

type EditableWorkflow = { id: string } & WorkflowFields;

/** The form of the Autopilot page. While it edits a workflow, `draft` keeps the new one being written. */
export type WorkflowForm<T extends EditableWorkflow> = {
  open: boolean;
  fields: WorkflowFields;
  editing: { workflow: T; draft: WorkflowFields } | null;
};

export function startEdit<T extends EditableWorkflow>(state: WorkflowForm<T>, workflow: T): WorkflowForm<T> {
  // From one edit to another, the draft stays the one of the new workflow.
  const draft = state.editing?.draft ?? state.fields;
  return { open: true, fields: editableFields(workflow), editing: { workflow, draft } };
}

export function openNewForm<T extends EditableWorkflow>(state: WorkflowForm<T>): WorkflowForm<T> {
  return { open: true, fields: state.editing?.draft ?? state.fields, editing: null };
}

export function closeForm<T extends EditableWorkflow>(state: WorkflowForm<T>): WorkflowForm<T> {
  return { ...openNewForm(state), open: false };
}

/** A deleted workflow can no longer be edited; a form open for anything else stays as it is. */
export function afterDelete<T extends EditableWorkflow>(state: WorkflowForm<T>, id: string): WorkflowForm<T> {
  return state.editing?.workflow.id === id ? closeForm(state) : state;
}
